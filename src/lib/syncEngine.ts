// lib/syncEngine.ts
import { db, LocalExam, StudentRecord, type AnswerKeysBySet, type BookletSetCode } from './db';
import { getActiveTenantId } from './tenant';

const BOOKLET_SETS: BookletSetCode[] = ['A', 'B', 'C', 'D'];
const ORG_PROFILE_STORAGE_KEY = 'examvia_org_profile';

export interface SyncOrgProfile {
  id: string;
  tenantId: string;
  organizerName: string;
  address?: string;
  footerText?: string;
  logoUrl?: string;
  logoDataUri?: string;
  objectKey?: string;
  role?: string;
  updatedAt?: string;
  syncStatus?: 'pending' | 'synced';
}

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

async function compressOmrBlobIfNeeded(
  blob: Blob,
  options?: {
    minBytesToCompress?: number;
    maxWidth?: number;
    quality?: number;
    grayscale?: boolean;
  }
): Promise<Blob> {
  const minBytesToCompress = options?.minBytesToCompress ?? 180 * 1024;
  if (blob.size <= minBytesToCompress || typeof document === 'undefined') {
    return blob;
  }

  const maxWidth = options?.maxWidth ?? 900;
  const quality = options?.quality ?? 0.62;
  const grayscale = options?.grayscale ?? true;

  const bitmap = await createImageBitmap(blob);
  try {
    const scale = bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
    const targetW = Math.max(1, Math.round(bitmap.width * scale));
    const targetH = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext('2d');
    if (!ctx) return blob;

    if (grayscale) {
      ctx.filter = 'grayscale(100%) contrast(108%)';
    }
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    const compressed = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality);
    });

    return compressed && compressed.size < blob.size ? compressed : blob;
  } finally {
    bitmap.close();
  }
}

let isSyncMutexLocked = false;

const PUSH_BATCH_SIZE = 20;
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

  /**
   * Call immediately after successful login/signup (once `setActiveTenantId(tenantId)` is set)
   * to hydrate the tenant's institute profile, exams, and student records from PostgreSQL.
   */
  public async syncOnLogin(tenantId?: string): Promise<SyncResult> {
    if (typeof window === 'undefined') {
      return { success: false, error: 'Window unavailable.' };
    }
    const activeTenantId = getActiveTenantId(tenantId);
    this.init();
    return this.syncPendingData({
      tenantId: activeTenantId,
      pullAfterPush: true,
    });
  }

  private getOrgProfileTable(): any | null {
    const dbAny = db as unknown as Record<string, any>;
    return dbAny?.orgProfile || null;
  }

  private async readLocalPendingOrgProfile(
    activeTenantId: string
  ): Promise<SyncOrgProfile | null> {
    const table = this.getOrgProfileTable();
    if (table?.get) {
      try {
        const row = await table.get(activeTenantId);
        if (row && row.syncStatus !== 'synced') {
          return { ...row, tenantId: activeTenantId };
        }
      } catch {}
    }

    if (typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem(ORG_PROFILE_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (
            parsed &&
            parsed.tenantId === activeTenantId &&
            parsed.syncStatus === 'pending' &&
            parsed.organizerName
          ) {
            return parsed as SyncOrgProfile;
          }
        }
      } catch {}
    }

    return null;
  }

  private async persistSyncedOrgProfile(profile: SyncOrgProfile) {
    const cleanProfile: SyncOrgProfile = {
      ...profile,
      id: profile.tenantId,
      syncStatus: 'synced',
    };

    const table = this.getOrgProfileTable();
    if (table?.put) {
      try {
        await table.put(cleanProfile);
      } catch {}
    }

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(ORG_PROFILE_STORAGE_KEY, JSON.stringify(cleanProfile));
      } catch {}
    }
  }

  private async uploadOmrBlobToR2(student: StudentRecord): Promise<string | null> {
    if (!(student.omrBlob instanceof Blob)) {
      return student.omrImageUrl || null;
    }

    if (
      student.omrImageUrl &&
      !student.omrImageUrl.startsWith('data:') &&
      !student.omrImageUrl.startsWith('blob:')
    ) {
      return student.omrImageUrl;
    }

    const beforeBytes = student.omrBlob.size;
    const uploadBlob = await compressOmrBlobIfNeeded(student.omrBlob, {
      minBytesToCompress: 180 * 1024,
      maxWidth: 700,
      quality: 0.48,
      grayscale: true,
    });
    const afterBytes = uploadBlob.size;

    console.log(
      `[OMR R2 Compress] student=${student.id} | before=${beforeBytes}B (${(beforeBytes / 1024).toFixed(1)}KB) -> after=${afterBytes}B (${(afterBytes / 1024).toFixed(1)}KB)`
    );

    const contentType = uploadBlob.type || 'image/jpeg';

    const presignRes = await fetch('/api/upload-omr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        examId: student.examId,
        studentId: student.id,
        contentType,
      }),
    });

    if (!presignRes.ok) {
      let msg = 'Failed to request R2 presigned upload URL.';
      try {
        const errBody = await presignRes.json();
        if (errBody.error) msg = errBody.error;
      } catch {}
      throw new Error(msg);
    }

    const { uploadUrl, fileUrl } = await presignRes.json();
    if (!uploadUrl || !fileUrl) {
      throw new Error('Invalid response from /api/upload-omr.');
    }

    const putRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: uploadBlob,
    });

    if (!putRes.ok) {
      throw new Error(`R2 direct upload failed with status ${putRes.status}.`);
    }

    if (student.id) {
      await db.studentRecords.update(student.id, {
        omrImageUrl: fileUrl,
        ...(uploadBlob.size < student.omrBlob.size ? { omrBlob: uploadBlob } : {}),
      });
    }

    return fileUrl;
  }

  private async postPushChunk(payload: {
    orgProfile?: SyncOrgProfile;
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
        credentials: 'include',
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

      const totalItems =
        (payload.orgProfile ? 1 : 0) + payload.exams.length + payload.studentRecords.length;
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

  public async pullRemoteData(
    examId?: string,
    tenantId?: string
  ): Promise<{
    success: boolean;
    pulledCount: number;
    error?: string;
  }> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { success: false, pulledCount: 0, error: 'Device is offline.' };
    }

    const activeTenantId = getActiveTenantId(tenantId);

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
        credentials: 'include',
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

      const serverTenantId = String(data.tenantId || activeTenantId).trim();
      const remoteProfile: SyncOrgProfile | null = data.orgProfile || null;
      const remoteExams: LocalExam[] = Array.isArray(data.exams) ? data.exams : [];
      const remoteStudents: StudentRecord[] = Array.isArray(data.studentRecords)
        ? data.studentRecords
        : [];

      let pulledCount = 0;

      // Hydrate institute profile unless a newer local pending edit exists
      if (remoteProfile) {
        const pendingLocalProfile = await this.readLocalPendingOrgProfile(serverTenantId);
        if (!pendingLocalProfile) {
          await this.persistSyncedOrgProfile({
            ...remoteProfile,
            tenantId: serverTenantId,
          });
          pulledCount += 1;
        }
      }

      await db.transaction('rw', [db.exams, db.studentRecords], async () => {
        const localExams = (await db.exams.toArray()).filter(
          (e) => (e as any).tenantId === serverTenantId
        );
        const localExamMap = new Map(localExams.map((e) => [e.id, e]));
        const tenantExamIds = new Set(localExams.map((e) => e.id));

        const examsToUpsert: LocalExam[] = [];
        for (const remoteExam of remoteExams) {
          if (!remoteExam.id) continue;
          const recordTenantId = String((remoteExam as any).tenantId || serverTenantId);
          if (recordTenantId !== serverTenantId) continue;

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
            tenantId: serverTenantId,
            questionPaper:
              remoteExam.questionPaper && remoteExam.questionPaper.length > 0
                ? remoteExam.questionPaper
                : existingLocal?.questionPaper ?? [],
            answerKey: mergedAnswerKey,
            answerKeysBySet: mergedAnswerKeysBySet,
            syncStatus: 'synced',
          } as LocalExam);

          tenantExamIds.add(remoteExam.id);
        }

        if (examsToUpsert.length > 0) {
          await db.exams.bulkPut(examsToUpsert);
          pulledCount += examsToUpsert.length;
        }

        const localStudents = (await db.studentRecords.toArray()).filter((s: any) =>
          s?.tenantId ? s.tenantId === serverTenantId : tenantExamIds.has(s.examId)
        );
        const localStudentById = new Map(localStudents.map((s) => [s.id, s]));
        const localStudentByRoll = new Map(
          localStudents.map((s) => [`${s.examId}::${String(s.rollNo).trim()}`, s])
        );

        const studentsToUpsert: StudentRecord[] = [];
        for (const remoteStudent of remoteStudents) {
          if (!remoteStudent.id) continue;
          const recordTenantId = String((remoteStudent as any).tenantId || serverTenantId);
          if (recordTenantId !== serverTenantId) continue;

          const rollKey = `${remoteStudent.examId}::${String(remoteStudent.rollNo).trim()}`;
          const existingLocal =
            localStudentById.get(remoteStudent.id) || localStudentByRoll.get(rollKey);

          if (existingLocal && existingLocal.syncStatus !== 'synced') {
            continue;
          }

          studentsToUpsert.push({
            ...existingLocal,
            ...remoteStudent,
            tenantId: serverTenantId,
            id: existingLocal?.id || remoteStudent.id,
            omrScanned: Boolean(remoteStudent.omrScanned || existingLocal?.omrScanned),
            marksScored: remoteStudent.marksScored ?? existingLocal?.marksScored,
            maxMarks: remoteStudent.maxMarks ?? existingLocal?.maxMarks,
            passed: remoteStudent.passed ?? existingLocal?.passed,
            bookletSet: remoteStudent.bookletSet ?? existingLocal?.bookletSet,
            omrImageUrl: remoteStudent.omrImageUrl ?? existingLocal?.omrImageUrl,
            omrBlob: existingLocal?.omrBlob,
            syncStatus: 'synced',
          } as StudentRecord);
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
    tenantId?: string;
  }): Promise<SyncResult> {
    const pullAfterPush = options?.pullAfterPush ?? true;
    const activeTenantId = getActiveTenantId(options?.tenantId);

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

      const pendingOrgProfile = await this.readLocalPendingOrgProfile(activeTenantId);

      const allExams = await db.exams.toArray();
      const tenantExams = allExams.filter(
        (e: any) => !e.tenantId || e.tenantId === activeTenantId
      );
      const tenantExamIds = new Set(tenantExams.map((e) => e.id));
      const pendingExams = tenantExams.filter((e) => e.syncStatus !== 'synced');

      const allStudents = await db.studentRecords.toArray();
      const tenantStudents = allStudents.filter((s: any) =>
        s?.tenantId ? s.tenantId === activeTenantId : tenantExamIds.has(s.examId)
      );
      const pendingStudents = tenantStudents.filter((s) => s.syncStatus !== 'synced');

      const totalPendingCount =
        (pendingOrgProfile ? 1 : 0) + pendingExams.length + pendingStudents.length;
      let pushedCount = 0;
      const uploadFailures: string[] = [];

      if (totalPendingCount > 0) {
        if (pendingOrgProfile) {
          const profilePush = await this.postPushChunk({
            orgProfile: { ...pendingOrgProfile, tenantId: activeTenantId },
            exams: [],
            studentRecords: [],
          });
          if (!profilePush.success) {
            return { success: false, error: profilePush.error };
          }
          await this.persistSyncedOrgProfile({
            ...pendingOrgProfile,
            tenantId: activeTenantId,
          });
          pushedCount += profilePush.count;
        }

        const sanitizedExams = pendingExams.map((exam) => {
          const normalizedSets = normalizeAnswerKeysBySet(exam.answerKeysBySet);
          return {
            ...exam,
            tenantId: activeTenantId,
            answerKeysBySet: normalizedSets,
            examSet: exam.enableSets ? 'A,B,C,D' : null,
            clientTimestamp: exam.createdAt || Date.now(),
          };
        });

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
              if (
                current &&
                (!(current as any).tenantId || (current as any).tenantId === activeTenantId) &&
                JSON.stringify(current) === JSON.stringify(exam)
              ) {
                await db.exams.update(exam.id, { syncStatus: 'synced' });
              }
            }
          });
          pushedCount += examPush.count;
        }

        for (let i = 0; i < pendingStudents.length; i += PUSH_BATCH_SIZE) {
          const batchStudents = pendingStudents.slice(i, i + PUSH_BATCH_SIZE);
          const batchSnapshots = new Map<string, string>(
            batchStudents.map((s) => [s.id!, JSON.stringify({ ...s, omrBlob: undefined })])
          );

          const uploadEligibleIds = new Set<string>();

          const sanitizedBatch = (
            await Promise.all(
              batchStudents.map(async (student) => {
                let resolvedImageUrl: string | null =
                  student.omrImageUrl && !student.omrImageUrl.startsWith('data:')
                    ? student.omrImageUrl
                    : null;

                if (student.omrBlob instanceof Blob) {
                  try {
                    resolvedImageUrl = await this.uploadOmrBlobToR2(student);
                  } catch (e: any) {
                    console.error(
                      `Failed to upload OMR blob to R2 for student: ${student.id}`,
                      e
                    );
                    if (student.id) {
                      uploadFailures.push(student.id);
                    }
                    return null;
                  }
                }

                if (student.id) {
                  uploadEligibleIds.add(student.id);
                }

                const { omrBlob, ...serializableStudent } = student;
                return {
                  ...serializableStudent,
                  tenantId: activeTenantId,
                  omrImageUrl: resolvedImageUrl,
                  clientTimestamp: Date.now(),
                };
              })
            )
          ).filter((item): item is NonNullable<typeof item> => item !== null);

          if (sanitizedBatch.length > 0) {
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
              for (const id of uploadEligibleIds) {
                const snapshot = batchSnapshots.get(id);
                if (!snapshot) continue;
                const current = await db.studentRecords.get(id);
                if (
                  current &&
                  (!(current as any).tenantId || (current as any).tenantId === activeTenantId) &&
                  JSON.stringify({ ...current, omrBlob: undefined }) === snapshot
                ) {
                  await db.studentRecords.update(id, { syncStatus: 'synced' });
                }
              }
            });

            pushedCount += chunkRes.count;
          }
        }
      }

      if (uploadFailures.length > 0) {
        return {
          success: false,
          counts: { total: pushedCount, pushed: pushedCount, pulled: 0 },
          error: `R2 upload failed for ${uploadFailures.length} record(s) (${uploadFailures.join(', ')}). Kept pending for retry.`,
        };
      }

      let pulledCount = 0;
      if (pullAfterPush) {
        const pullResult = await this.pullRemoteData(options?.examId, activeTenantId);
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
