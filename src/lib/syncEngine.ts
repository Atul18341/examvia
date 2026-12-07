import { db, LocalExam, StudentRecord, type AnswerKeysBySet, type BookletSetCode } from './db';

const BOOKLET_SETS: BookletSetCode[] = ['A', 'B', 'C', 'D'];

function normalizeAnswerKeysBySet(
  raw?: AnswerKeysBySet | null
): AnswerKeysBySet | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const normalized: AnswerKeysBySet = {};
  for (const setCode of BOOKLET_SETS) {
    const setMap = raw[setCode];
    if (setMap && Object.keys(setMap).length > 0) {
      normalized[setCode] = { ...setMap };
    }
  }
  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

const convertBlobToBase64 = (blob: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(reader.result as string);
    reader.readAsDataURL(blob);
  });
};

let isSyncMutexLocked = false;

const PUSH_BATCH_SIZE = 10;
const PUSH_TIMEOUT_MS = 45000;
const PULL_TIMEOUT_MS = 20000;

export interface SyncResult {
  success: boolean;
  counts?: {
    total: number;
    pushed?: number;
    pulled?: number;
  };
  error?: string;
}

export class ExamviaSyncEngine {
  private isSyncing = false;
  private onlineListenerAttached = false;

  public init() {
    if (typeof window === 'undefined' || this.onlineListenerAttached) return;

    window.addEventListener('online', () => {
      console.log('Network restored. Triggering Examvia background push & pull sync...');
      this.syncPendingData();
    });

    this.onlineListenerAttached = true;

    if (navigator.onLine) {
      this.syncPendingData();
    }
  }

  private async postPushChunk(payload: {
    exams: unknown[];
    studentRecords: unknown[];
  }): Promise<{ success: boolean; count: number; error?: string }> {
    const controller = new AbortController();
    let timedOut = false;

    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort(new DOMException('Sync push request timed out', 'AbortError'));
    }, PUSH_TIMEOUT_MS);

    try {
      const response = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        let serverErrorMsg = 'Server rejected Examvia batch synchronization payload.';
        try {
          const errData = await response.json();
          if (errData.error) serverErrorMsg = `Sync Error: ${errData.error}`;
        } catch {}
        throw new Error(serverErrorMsg);
      }

      const result = await response.json();
      if (!result.success) {
        return {
          success: false,
          count: 0,
          error: result.error || 'Unknown push synchronization failure.',
        };
      }

      const totalItems = payload.exams.length + payload.studentRecords.length;
      return {
        success: true,
        count: result.counts?.total ?? totalItems,
      };
    } catch (err: any) {
      if (timedOut || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        return {
          success: false,
          count: 0,
          error: 'Sync Timeout: Sync push request timed out.',
        };
      }
      return {
        success: false,
        count: 0,
        error: err?.message || 'Network link error during sync.',
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  public async pullRemoteData(examId?: string): Promise<{
    success: boolean;
    pulledCount: number;
    error?: string;
  }> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { success: false, pulledCount: 0, error: 'Device is offline.' };
    }

    const controller = new AbortController();
    let timedOut = false;

    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort(new DOMException('Sync pull request timed out', 'AbortError'));
    }, PULL_TIMEOUT_MS);

    try {
      if (!db.isOpen()) await db.open();

      const url = examId
        ? `/api/sync?examId=${encodeURIComponent(examId)}`
        : '/api/sync';

      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      if (!response.ok) {
        let serverErrorMsg = 'Server rejected Examvia pull request.';
        try {
          const errData = await response.json();
          if (errData.error) serverErrorMsg = `Pull Error: ${errData.error}`;
        } catch {}
        throw new Error(serverErrorMsg);
      }

      const data = await response.json();
      if (!data.success) {
        return {
          success: false,
          pulledCount: 0,
          error: data.error || 'Unknown pull failure.',
        };
      }

      const remoteExams: LocalExam[] = Array.isArray(data.exams) ? data.exams : [];
      const remoteStudents: StudentRecord[] = Array.isArray(data.studentRecords)
        ? data.studentRecords
        : [];

      let pulledCount = 0;

      await db.transaction('rw', [db.exams, db.studentRecords], async () => {
        const localExams = await db.exams.toArray();
        const localExamMap = new Map(localExams.map((e) => [e.id, e]));

        const examsToUpsert: LocalExam[] = [];
        for (const remoteExam of remoteExams) {
          if (!remoteExam.id) continue;
          const existingLocal = localExamMap.get(remoteExam.id);

          if (existingLocal && existingLocal.syncStatus !== 'synced') {
            continue;
          }

          const mergedAnswerKeysBySet =
            normalizeAnswerKeysBySet(remoteExam.answerKeysBySet) ??
            normalizeAnswerKeysBySet(existingLocal?.answerKeysBySet);

          const mergedAnswerKey =
            remoteExam.answerKey && Object.keys(remoteExam.answerKey).length > 0
              ? remoteExam.answerKey
              : mergedAnswerKeysBySet?.A ?? existingLocal?.answerKey ?? {};

          examsToUpsert.push({
            ...existingLocal,
            ...remoteExam,
            questionPaper:
              remoteExam.questionPaper && remoteExam.questionPaper.length > 0
                ? remoteExam.questionPaper
                : existingLocal?.questionPaper ?? [],
            answerKey: mergedAnswerKey,
            answerKeysBySet: mergedAnswerKeysBySet,
            syncStatus: 'synced',
          });
        }

        if (examsToUpsert.length > 0) {
          await db.exams.bulkPut(examsToUpsert);
          pulledCount += examsToUpsert.length;
        }

        const localStudents = await db.studentRecords.toArray();
        const localStudentById = new Map(localStudents.map((s) => [s.id, s]));
        const localStudentByRoll = new Map(
          localStudents.map((s) => [`${s.examId}::${String(s.rollNo).trim()}`, s])
        );

        const studentsToUpsert: StudentRecord[] = [];
        for (const remoteStudent of remoteStudents) {
          if (!remoteStudent.id) continue;
          const rollKey = `${remoteStudent.examId}::${String(remoteStudent.rollNo).trim()}`;
          const existingLocal =
            localStudentById.get(remoteStudent.id) || localStudentByRoll.get(rollKey);

          if (existingLocal && existingLocal.syncStatus !== 'synced') {
            continue;
          }

          studentsToUpsert.push({
            ...existingLocal,
            ...remoteStudent,
            id: existingLocal?.id || remoteStudent.id,
            omrScanned: Boolean(remoteStudent.omrScanned || existingLocal?.omrScanned),
            marksScored: remoteStudent.marksScored ?? existingLocal?.marksScored,
            maxMarks: remoteStudent.maxMarks ?? existingLocal?.maxMarks,
            passed: remoteStudent.passed ?? existingLocal?.passed,
            bookletSet: remoteStudent.bookletSet ?? existingLocal?.bookletSet,
            omrImageUrl: remoteStudent.omrImageUrl ?? existingLocal?.omrImageUrl,
            omrBlob: existingLocal?.omrBlob,
            syncStatus: 'synced',
          });
        }

        if (studentsToUpsert.length > 0) {
          await db.studentRecords.bulkPut(studentsToUpsert);
          pulledCount += studentsToUpsert.length;
        }
      });

      return { success: true, pulledCount };
    } catch (err: any) {
      console.error('Examvia pull failed:', err);
      if (timedOut || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        return { success: false, pulledCount: 0, error: 'Pull Timeout: Network too slow.' };
      }
      return {
        success: false,
        pulledCount: 0,
        error: err?.message || 'Network error during pull.',
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  public async syncPendingData(options?: {
    pullAfterPush?: boolean;
    examId?: string;
  }): Promise<SyncResult> {
    const pullAfterPush = options?.pullAfterPush ?? true;

    if (
      this.isSyncing ||
      isSyncMutexLocked ||
      (typeof navigator !== 'undefined' && !navigator.onLine)
    ) {
      return { success: false, error: 'Sync already in progress or device is offline.' };
    }

    this.isSyncing = true;
    isSyncMutexLocked = true;

    try {
      if (!db.isOpen()) await db.open();

      const allExams = await db.exams.toArray();
      const pendingExams = allExams.filter((e) => e.syncStatus !== 'synced');

      const allStudents = await db.studentRecords.toArray();
      const pendingStudents = allStudents.filter((s) => s.syncStatus !== 'synced');

      const totalPendingCount = pendingExams.length + pendingStudents.length;
      let pushedCount = 0;

      if (totalPendingCount > 0) {
        const sanitizedExams = pendingExams.map((exam) => {
          const normalizedSets = normalizeAnswerKeysBySet(exam.answerKeysBySet);
          return {
            ...exam,
            answerKeysBySet: normalizedSets,
            examSet: exam.enableSets ? 'A,B,C,D' : null,
            clientTimestamp: exam.createdAt || Date.now(),
          };
        });

        // Push exams first
        if (sanitizedExams.length > 0) {
          const examPush = await this.postPushChunk({
            exams: sanitizedExams,
            studentRecords: [],
          });
          if (!examPush.success) {
            return { success: false, error: examPush.error };
          }
          await db.transaction('rw', [db.exams], async () => {
            for (const exam of pendingExams) {
              if (!exam.id) continue;
              const current = await db.exams.get(exam.id);
              if (current && JSON.stringify(current) === JSON.stringify(exam)) {
                await db.exams.update(exam.id, { syncStatus: 'synced' });
              }
            }
          });
          pushedCount += examPush.count;
        }

        // Push student records in smaller chunks so base64 OMR images don't exceed timeout
        for (let i = 0; i < pendingStudents.length; i += PUSH_BATCH_SIZE) {
          const batchStudents = pendingStudents.slice(i, i + PUSH_BATCH_SIZE);
          const batchSnapshots = new Map<string, string>(
            batchStudents.map((s) => [s.id!, JSON.stringify({ ...s, omrBlob: undefined })])
          );

          const sanitizedBatch = await Promise.all(
            batchStudents.map(async (student) => {
              let omrImageBase64: string | null = null;
              if (student.omrBlob instanceof Blob) {
                try {
                  omrImageBase64 = await convertBlobToBase64(student.omrBlob);
                } catch (e) {
                  console.error(`Failed to convert OMR blob for student: ${student.id}`, e);
                }
              }

              const { omrBlob, ...serializableStudent } = student;
              return {
                ...serializableStudent,
                omrImageUrl: omrImageBase64 || student.omrImageUrl || null,
                clientTimestamp: Date.now(),
              };
            })
          );

          const chunkRes = await this.postPushChunk({
            exams: [],
            studentRecords: sanitizedBatch,
          });

          if (!chunkRes.success) {
            return {
              success: false,
              counts: { total: pushedCount, pushed: pushedCount, pulled: 0 },
              error: chunkRes.error,
            };
          }

          await db.transaction('rw', [db.studentRecords], async () => {
            for (const [id, snapshot] of batchSnapshots.entries()) {
              const current = await db.studentRecords.get(id);
              if (
                current &&
                JSON.stringify({ ...current, omrBlob: undefined }) === snapshot
              ) {
                await db.studentRecords.update(id, { syncStatus: 'synced' });
              }
            }
          });

          pushedCount += chunkRes.count;
        }
      }

      let pulledCount = 0;
      if (pullAfterPush) {
        const pullResult = await this.pullRemoteData(options?.examId);
        if (!pullResult.success) {
          return {
            success: false,
            counts: { total: pushedCount, pushed: pushedCount, pulled: 0 },
            error: pullResult.error,
          };
        }
        pulledCount = pullResult.pulledCount;
      }

      return {
        success: true,
        counts: {
          total: pushedCount + pulledCount,
          pushed: pushedCount,
          pulled: pulledCount,
        },
      };
    } catch (err: any) {
      console.error('Examvia bulk sync flush failed:', err);
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        return { success: false, error: 'Sync Timeout: Network connection too slow.' };
      }
      return { success: false, error: err?.message || 'Network link error during sync.' };
    } finally {
      this.isSyncing = false;
      isSyncMutexLocked = false;
    }
  }
}

export const examviaSyncEngine = new ExamviaSyncEngine();