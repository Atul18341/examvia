// lib/db.ts
import Dexie, { Table } from 'dexie';

export type BookletSetCode = 'A' | 'B' | 'C' | 'D';
export type AnswerKeyMap = Record<number, string>;
export type AnswerKeysBySet = Partial<Record<BookletSetCode, AnswerKeyMap>>;

export interface QuestionItem {
  id: number;
  questionText: string;
  options: { A: string; B: string; C: string; D: string };
  correctAnswer: 'A' | 'B' | 'C' | 'D';
}

export interface LocalExam {
  id?: string;
  tenantId: string;
  examTitle: string;
  examMode: 'offline' | 'online';
  durationMinutes: number;
  passingMarks: number;
  enableNegativeMarking: boolean;
  negativeMarkValue: number;
  enableSets: boolean;
  enableSectionalCutoff: boolean;
  subjects: { name: string; questionsCount: number; cutoff: number }[];
  totalQuestions: number;
  questionPaper?: QuestionItem[];
  answerKey?: AnswerKeyMap;
  answerKeysBySet?: AnswerKeysBySet;
  instructions?: string;
  createdAt: string;
  syncStatus?: 'pending' | 'synced';
}

export interface StudentRecord {
  id: string;
  tenantId?: string;
  examId: string;
  name: string;
  rollNo: string;
  attendance?: 'present' | 'absent';
  checkedIn: boolean;
  checkInTime?: string;
  bookletSet?: BookletSetCode;
  submittedAt?: string;
  omrScanned: boolean;
  omrImageUrl?: string;
  omrBlob?: Blob;
  marksScored?: number;
  maxMarks?: number;
  passed?: boolean;
  syncStatus?: 'pending' | 'synced';
}

export interface PendingScan {
  id?: number;
  tenantId?: string;
  examId: string;
  studentRoll: string;
  answers: Record<string, string>;
  confidenceScore: number;
  timestamp: number;
  syncStatus?: 'pending' | 'synced';
  synced: boolean;
}

export interface ExamKey {
  examId: string;
  correctAnswers: Record<string, string>;
  answerKeysBySet?: AnswerKeysBySet;
  syncStatus?: 'pending' | 'synced';
}

export interface OrgProfileRecord {
  id: string; // Same as tenantId for 1:1 tenant isolation
  tenantId: string;
  organizerName: string;
  address: string;
  footerText: string;
  logoUrl: string;
  logoDataUri: string;
  objectKey: string;
  role?: string;
  updatedAt: string;
  syncStatus: 'pending' | 'synced';
}

export class ExamViaDatabase extends Dexie {
  scans!: Table<PendingScan, number>;
  keys!: Table<ExamKey, string>;
  exams!: Table<LocalExam, string>;
  studentRecords!: Table<StudentRecord, string>;
  orgProfile!: Table<OrgProfileRecord, string>;

  constructor() {
    super('ExamViaLocalDB');

    this.version(4).stores({
      scans: '++id, examId, studentRoll, syncStatus, synced',
      keys: 'examId, syncStatus',
      exams: 'id, tenantId, examTitle, examMode, createdAt, syncStatus',
      studentRecords: 'id, examId, rollNo, syncStatus',
    });

    this.version(5).stores({
      scans: '++id, tenantId, examId, studentRoll, syncStatus, synced',
      keys: 'examId, syncStatus',
      exams: 'id, tenantId, examTitle, examMode, createdAt, syncStatus',
      studentRecords: 'id, tenantId, examId, rollNo, syncStatus',
      orgProfile: 'id, tenantId, syncStatus',
    });
  }
}

export const db = new ExamViaDatabase();

/**
 * Safe single-exam read: prevents cross-tenant ID guessing in IndexedDB.
 */
export async function getTenantExam(
  tenantId: string,
  examId: string
): Promise<LocalExam | undefined> {
  const record = await db.exams.get(examId);
  if (!record || record.tenantId !== tenantId) {
    return undefined;
  }
  return record;
}

/**
 * Lists only exams belonging to the active coaching institute.
 */
export async function listTenantExams(tenantId: string): Promise<LocalExam[]> {
  return db.exams.where('tenantId').equals(tenantId).toArray();
}

/**
 * Safe single-tenant institute profile read.
 */
export async function getTenantOrgProfile(
  tenantId: string
): Promise<OrgProfileRecord | undefined> {
  const cleanTenantId = tenantId.trim();
  if (!cleanTenantId) return undefined;
  const record = await db.orgProfile.get(cleanTenantId);
  if (!record || record.tenantId !== cleanTenantId) {
    return undefined;
  }
  return record;
}

/**
 * Writes institute profile & offline PDF logo cache scoped by tenantId.
 */
export async function saveTenantOrgProfile(
  profile: Omit<OrgProfileRecord, 'id' | 'updatedAt' | 'syncStatus'> & {
    id?: string;
    updatedAt?: string;
    syncStatus?: 'pending' | 'synced';
  }
): Promise<OrgProfileRecord> {
  const cleanTenantId = profile.tenantId.trim();
  const record: OrgProfileRecord = {
    ...profile,
    id: cleanTenantId,
    tenantId: cleanTenantId,
    updatedAt: profile.updatedAt || new Date().toISOString(),
    syncStatus: profile.syncStatus ?? 'pending',
  };
  await db.orgProfile.put(record);
  return record;
}
