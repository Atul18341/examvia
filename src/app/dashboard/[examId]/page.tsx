// src/app/dashboard/[examId]/page.tsx
'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  FileText,
  Trash2,
  ScanLine,
  X,
  Edit3,
  Save,
  Users,
  UserCheck,
  CheckCircle,
  Percent,
  Clock,
  BookOpen,
  Timer,
  Printer,
  CheckCircle2,
  XCircle,
  Eye,
  Award,
  CloudSync,
  AlertCircle,
  RefreshCw,
  Download,
  Upload,
  Search,
  ArrowUpDown,
  Share2,
  Copy,
  Check,
  Laptop,
  Play,
} from 'lucide-react';
import { db, getTenantExam, LocalExam, StudentRecord as DbStudentRecord } from '@/lib/db';
import { getActiveTenantId } from '@/lib/tenant';
import { examviaSyncEngine } from '@/lib/syncEngine';
import LogOutButton from '@/components/LogOutButton';

interface DashboardStudentRecord extends DbStudentRecord {
  tenantId?: string;
  checkedIn: boolean;
  checkInTime?: string;
  bookletSet?: 'A' | 'B' | 'C' | 'D';
}

interface EditingStudentDraft {
  id: string;
  rollNo: string;
  name: string;
  checkedIn: boolean;
  bookletSet: '' | 'A' | 'B' | 'C' | 'D';
  marksScoredInput: string;
}

type AttendanceFilter = 'all' | 'present_scanned' | 'present_unscanned' | 'absent';
type SortByMode = 'roll_asc' | 'marks_desc' | 'marks_asc';

function isOnlineExamMode(examMode?: string | null): boolean {
  return String(examMode ?? '').trim().toLowerCase() === 'online';
}

function buildOnlineExamUrl(
  examId: string,
  tenantId: string,
  options?: { adminPreview?: boolean; includeOrigin?: boolean }
): string {
  const path = `/exams/${encodeURIComponent(examId)}/take`;
  const params = new URLSearchParams();
  if (tenantId) params.set('tenant', tenantId);
  if (options?.adminPreview) {
    params.set('from', 'dashboard');
    params.set('preview', 'admin');
  }
  const query = params.toString();
  const fullPath = query ? `${path}?${query}` : path;

  if (options?.includeOrigin && typeof window !== 'undefined') {
    return `${window.location.origin}${fullPath}`;
  }
  return fullPath;
}

function compareRollNoAsc(a: string, b: string): number {
  return a.trim().localeCompare(b.trim(), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

function escapeCsvCell(value: unknown): string {
  const str = value === undefined || value === null ? '' : String(value);
  return `"${str.replace(/"/g, '""')}"`;
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export default function ExamDashboardPage() {
  const params = useParams<{ examId: string }>();
  const router = useRouter();
  const examId = decodeURIComponent(params.examId || '');

  const [exam, setExam] = useState<LocalExam | null>(null);
  const [students, setStudents] = useState<DashboardStudentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [rosterSearchQuery, setRosterSearchQuery] = useState('');
  const [attendanceFilter, setAttendanceFilter] = useState<AttendanceFilter>('all');
  const [sortBy, setSortBy] = useState<SortByMode>('marks_desc');

  // Sync States
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  // Share Modal State
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Modals
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingExam, setEditingExam] = useState<LocalExam | null>(null);
  const [isViewOmrOpen, setIsViewOmrOpen] = useState(false);
  const [selectedStudentOmr, setSelectedStudentOmr] =
    useState<DashboardStudentRecord | null>(null);
  const [editingStudent, setEditingStudent] = useState<EditingStudentDraft | null>(null);
  const [deletingStudentId, setDeletingStudentId] = useState<string | null>(null);

  // CSV Upload Feedback
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);
  const [attendanceNotice, setAttendanceNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const loadExamData = useCallback(async () => {
    if (!examId) return;
    const activeTenantId = getActiveTenantId();
    const [foundExam, rawRecords] = await Promise.all([
      getTenantExam(activeTenantId, examId),
      db.studentRecords.where('examId').equals(examId).toArray(),
    ]);

    const tenantRecords = rawRecords.filter((item: any) =>
      item?.tenantId ? item.tenantId === activeTenantId : Boolean(foundExam)
    );

    setExam(foundExam || null);
    setStudents(
      tenantRecords
        .map((item) => {
          const extended = item as DashboardStudentRecord;
          const resolvedOmrUrl =
            item.omrImageUrl ||
            (item.omrBlob instanceof Blob ? URL.createObjectURL(item.omrBlob) : undefined);

          return {
            ...item,
            tenantId: extended.tenantId || (foundExam as any)?.tenantId || activeTenantId,
            checkedIn:
              extended.checkedIn !== undefined
                ? Boolean(extended.checkedIn)
                : Boolean(item.omrScanned || item.submittedAt),
            checkInTime: extended.checkInTime,
            bookletSet: extended.bookletSet,
            omrImageUrl: resolvedOmrUrl,
          };
        })
        .sort((a, b) => compareRollNoAsc(a.rollNo, b.rollNo))
    );
  }, [examId]);

  useEffect(() => {
    let isMounted = true;

    async function initWorkspace() {
      const activeTenantId = getActiveTenantId();
      try {
        await loadExamData();
      } catch (err) {
        console.error('Failed to load exam workspace:', err);
      } finally {
        if (isMounted) setLoading(false);
      }

      examviaSyncEngine.init();

      if (typeof navigator !== 'undefined' && navigator.onLine && examId) {
        try {
          if (isMounted) setIsSyncing(true);
          const result = await examviaSyncEngine.syncPendingData({
            examId,
            tenantId: activeTenantId,
          });
          if (!isMounted) return;
          if (result.success) {
            await loadExamData();
            setSyncError(null);
          } else if (result.error && !result.error.includes('already in progress')) {
            setSyncError(result.error);
          }
        } catch (err: any) {
          if (isMounted) setSyncError(err?.message || 'Sync failed.');
        } finally {
          if (isMounted) setIsSyncing(false);
        }
      }
    }

    initWorkspace();
    return () => {
      isMounted = false;
    };
  }, [examId, loadExamData]);

  const isOfflineMode = !isOnlineExamMode(exam?.examMode);
  const isOnlineMode = isOnlineExamMode(exam?.examMode);

  const activeTenantIdForExam = exam?.id
    ? getActiveTenantId((exam as any)?.tenantId)
    : getActiveTenantId();

  const activeShareUrl = exam?.id
    ? buildOnlineExamUrl(exam.id, activeTenantIdForExam, { includeOrigin: true })
    : '';

  const testExamHref = exam?.id
    ? buildOnlineExamUrl(exam.id, activeTenantIdForExam, { adminPreview: true })
    : '#';

  const whatsappShareUrl = exam
    ? `https://wa.me/?text=${encodeURIComponent(
        `Join the online exam "${exam.examTitle}" (${exam.id}) on Examvia:\n${activeShareUrl}`
      )}`
    : '#';

  const handleCopyShareLink = async () => {
    if (!activeShareUrl) return;
    try {
      await navigator.clipboard.writeText(activeShareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(false);
    }
  };

  const appearedCount = useMemo(
    () => students.filter((s) => s.checkedIn).length,
    [students]
  );
  const presentScannedCount = useMemo(
    () =>
      students.filter((s) => s.checkedIn && (!isOfflineMode || Boolean(s.omrScanned))).length,
    [students, isOfflineMode]
  );
  const presentUnscannedCount = useMemo(
    () =>
      students.filter((s) => s.checkedIn && isOfflineMode && !s.omrScanned).length,
    [students, isOfflineMode]
  );
  const absentCount = useMemo(
    () => students.filter((s) => !s.checkedIn).length,
    [students]
  );

  const filteredStudents = useMemo(() => {
    const q = rosterSearchQuery.trim().toLowerCase();
    const matched = students.filter((student) => {
      if (attendanceFilter === 'present_scanned') {
        if (!student.checkedIn) return false;
        if (isOfflineMode && !student.omrScanned) return false;
      }
      if (attendanceFilter === 'present_unscanned') {
        if (!student.checkedIn) return false;
        if (isOfflineMode && Boolean(student.omrScanned)) return false;
      }
      if (attendanceFilter === 'absent' && student.checkedIn) return false;

      if (!q) return true;
      return (
        String(student.rollNo || '').toLowerCase().includes(q) ||
        String(student.name || '').toLowerCase().includes(q)
      );
    });

    return [...matched].sort((a, b) => {
      if (sortBy === 'roll_asc') {
        return compareRollNoAsc(a.rollNo, b.rollNo);
      }

      const aHasMarks = typeof a.marksScored === 'number' && !Number.isNaN(a.marksScored);
      const bHasMarks = typeof b.marksScored === 'number' && !Number.isNaN(b.marksScored);

      if (aHasMarks && !bHasMarks) return -1;
      if (!aHasMarks && bHasMarks) return 1;
      if (!aHasMarks && !bHasMarks) return compareRollNoAsc(a.rollNo, b.rollNo);

      const diff =
        sortBy === 'marks_desc'
          ? (b.marksScored as number) - (a.marksScored as number)
          : (a.marksScored as number) - (b.marksScored as number);

      return diff !== 0 ? diff : compareRollNoAsc(a.rollNo, b.rollNo);
    });
  }, [students, rosterSearchQuery, attendanceFilter, isOfflineMode, sortBy]);

  const openEditStudentModal = (student: DashboardStudentRecord) => {
    setEditingStudent({
      id: student.id,
      rollNo: student.rollNo,
      name: student.name,
      checkedIn: Boolean(student.checkedIn),
      bookletSet: student.bookletSet || '',
      marksScoredInput:
        student.marksScored !== undefined && student.marksScored !== null
          ? String(student.marksScored)
          : '',
    });
  };

  const handleSaveEditedStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStudent) return;

    const existing = students.find((s) => s.id === editingStudent.id);
    if (!existing) return;

    const activeTenantId = getActiveTenantId((exam as any)?.tenantId || existing.tenantId);

    const cleanRollNo = editingStudent.rollNo.trim();
    const cleanName = editingStudent.name.trim();
    if (!cleanRollNo || !cleanName) {
      setAttendanceNotice({
        type: 'error',
        message: 'Roll No and Candidate Name are required.',
      });
      return;
    }

    const trimmedMarks = editingStudent.marksScoredInput.trim();
    let nextMarksScored: number | undefined = undefined;
    if (trimmedMarks !== '') {
      const parsedMarks = Number(trimmedMarks);
      if (Number.isNaN(parsedMarks)) {
        setAttendanceNotice({
          type: 'error',
          message: 'Marks Scored must be a valid number.',
        });
        return;
      }
      nextMarksScored = parsedMarks;
    }

    const computedMaxMarks = existing.maxMarks;

    const nextPassed =
      nextMarksScored !== undefined
        ? exam && typeof exam.passingMarks === 'number'
          ? nextMarksScored >= exam.passingMarks
          : existing.passed
        : undefined;

    const updatedRecord: DashboardStudentRecord = {
      ...existing,
      tenantId: activeTenantId,
      rollNo: cleanRollNo,
      name: cleanName,
      checkedIn: editingStudent.checkedIn,
      attendance: editingStudent.checkedIn ? 'present' : 'absent',
      bookletSet: editingStudent.bookletSet || undefined,
      marksScored: nextMarksScored,
      maxMarks: nextMarksScored !== undefined ? computedMaxMarks : existing.maxMarks,
      passed: nextPassed,
      syncStatus: 'pending',
    };

    try {
      await db.studentRecords.put(updatedRecord as DbStudentRecord);
      await loadExamData();
      if (selectedStudentOmr?.id === updatedRecord.id) {
        setSelectedStudentOmr(updatedRecord);
      }
      setEditingStudent(null);
      setAttendanceNotice({
        type: 'success',
        message: `Updated record for Roll ${updatedRecord.rollNo} (${updatedRecord.name}).`,
      });

      if (navigator.onLine) {
        handleScopedSync();
      }
    } catch (err) {
      console.error('Failed to update student record:', err);
      setAttendanceNotice({
        type: 'error',
        message: 'Failed to save student record changes.',
      });
    }
  };

  const handleDeleteStudentRecord = async (student: DashboardStudentRecord) => {
    if (!student.id) return;
    if (
      !confirm(
        `Delete record for Roll ${student.rollNo} (${student.name})? This cannot be undone.`
      )
    ) {
      return;
    }

    setDeletingStudentId(student.id);
    try {
      await db.studentRecords.delete(student.id);
      if (selectedStudentOmr?.id === student.id) {
        setIsViewOmrOpen(false);
        setSelectedStudentOmr(null);
      }
      if (editingStudent?.id === student.id) {
        setEditingStudent(null);
      }
      await loadExamData();
      setAttendanceNotice({
        type: 'success',
        message: `Deleted Roll ${student.rollNo} (${student.name}) from local roster.`,
      });
    } catch (err) {
      console.error('Failed to delete student record:', err);
      setAttendanceNotice({
        type: 'error',
        message: 'Failed to delete student record.',
      });
    } finally {
      setDeletingStudentId(null);
    }
  };

  const handleDownloadFilteredList = () => {
    if (filteredStudents.length === 0) return;

    const headers = isOfflineMode
      ? [
          'Rank / Order',
          'Roll No',
          'Candidate Name',
          'Attendance',
          'Booklet Set',
          'OMR Scan Status',
          'Marks Scored',
          'Max Marks',
          'Result Status',
        ]
      : [
          'Rank / Order',
          'Roll No',
          'Candidate Name',
          'Status',
          'Check-In Time',
          'Submitted At',
          'Marks Scored',
          'Max Marks',
          'Result Status',
        ];

    const rows = filteredStudents.map((student, idx) => {
      const resultStatus =
        student.passed === undefined ? 'Pending' : student.passed ? 'Passed' : 'Failed';
      const marksVal = student.marksScored !== undefined ? student.marksScored : '';
      const maxMarksVal = student.maxMarks !== undefined ? student.maxMarks : '';

      if (isOfflineMode) {
        return [
          escapeCsvCell(idx + 1),
          escapeCsvCell(student.rollNo),
          escapeCsvCell(student.name),
          escapeCsvCell(student.checkedIn ? 'Present' : 'Absent'),
          escapeCsvCell(student.bookletSet ? `Set ${student.bookletSet}` : ''),
          escapeCsvCell(student.omrScanned ? 'Scanned' : 'Pending'),
          escapeCsvCell(marksVal),
          escapeCsvCell(maxMarksVal),
          escapeCsvCell(resultStatus),
        ].join(',');
      }

      return [
        escapeCsvCell(idx + 1),
        escapeCsvCell(student.rollNo),
        escapeCsvCell(student.name),
        escapeCsvCell(student.checkedIn ? 'Active' : 'Inactive'),
        escapeCsvCell(student.checkInTime || ''),
        escapeCsvCell(student.submittedAt || ''),
        escapeCsvCell(marksVal),
        escapeCsvCell(maxMarksVal),
        escapeCsvCell(resultStatus),
      ].join(',');
    });

    const safeExamId = (examId || 'exam').replace(/[^a-zA-Z0-9_-]/g, '_');
    const filterTag =
      attendanceFilter === 'all'
        ? 'all'
        : attendanceFilter === 'present_scanned'
        ? 'present_scanned'
        : attendanceFilter === 'present_unscanned'
        ? 'present_unscanned'
        : 'absent';
    const sortTag =
      sortBy === 'marks_desc'
        ? 'marks_high_to_low'
        : sortBy === 'marks_asc'
        ? 'marks_low_to_high'
        : 'roll_asc';
    const searchTag = rosterSearchQuery.trim() ? '_searched' : '';

    const csvContent = '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Examvia_${safeExamId}_${filterTag}_${sortTag}${searchTag}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const pendingCount =
    (exam && exam.syncStatus !== 'synced' ? 1 : 0) +
    students.filter((s) => s.syncStatus !== 'synced').length;

  const handleScopedSync = useCallback(async () => {
    if (isSyncing || !examId) return;
    setIsSyncing(true);
    setSyncError(null);
    const activeTenantId = getActiveTenantId((exam as any)?.tenantId);

    try {
      const result = await examviaSyncEngine.syncPendingData({
        examId,
        tenantId: activeTenantId,
      });
      if (result.success) {
        await loadExamData();
      } else {
        setSyncError(result.error || 'Synchronization failed.');
      }
    } catch (err: any) {
      setSyncError(err?.message || 'Network error during sync.');
    } finally {
      setIsSyncing(false);
    }
  }, [isSyncing, examId, exam, loadExamData]);

  const handleDeleteExam = async () => {
    if (!exam?.id) return;
    if (confirm('Are you sure you want to delete this exam blueprint?')) {
      await db.exams.delete(exam.id);
      router.replace('/dashboard');
    }
  };

  const handleSaveEditedExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExam?.id) return;

    const activeTenantId = getActiveTenantId((editingExam as any).tenantId || (exam as any)?.tenantId);
    const examToSave = {
      ...editingExam,
      tenantId: activeTenantId,
      syncStatus: 'pending' as const,
    } as LocalExam;

    await db.exams.put(examToSave);
    setExam(examToSave);
    setIsEditModalOpen(false);
    setEditingExam(null);

    if (navigator.onLine) {
      handleScopedSync();
    }
  };

  const handleDownloadOmrSheet = () => {
    if (!selectedStudentOmr) return;

    const safeRoll = selectedStudentOmr.rollNo.replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeName = selectedStudentOmr.name.trim().replace(/[^a-zA-Z0-9_-]+/g, '_');

    if (selectedStudentOmr.omrBlob instanceof Blob) {
      const ext = selectedStudentOmr.omrBlob.type.includes('webp')
        ? 'webp'
        : selectedStudentOmr.omrBlob.type.includes('png')
        ? 'png'
        : 'jpg';
      const blobUrl = URL.createObjectURL(selectedStudentOmr.omrBlob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `OMR_${examId}_${safeRoll}_${safeName}.${ext}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
      return;
    }

    if (selectedStudentOmr.omrImageUrl) {
      const ext = selectedStudentOmr.omrImageUrl.startsWith('data:image/webp')
        ? 'webp'
        : selectedStudentOmr.omrImageUrl.startsWith('data:image/png')
        ? 'png'
        : 'jpg';
      const link = document.createElement('a');
      link.href = selectedStudentOmr.omrImageUrl;
      link.download = `OMR_${examId}_${safeRoll}_${safeName}.${ext}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  };

  const handleDownloadAttendanceTemplate = () => {
    const headers = isOnlineMode
      ? ['Roll No', 'Candidate Name', 'Checked In (Yes/No)', 'Check-In Time', 'Submitted At']
      : ['Roll No', 'Candidate Name', 'Attendance (Present/Absent)'];

    const rows =
      students.length > 0
        ? students.map((s) =>
            isOnlineMode
              ? [
                  s.rollNo,
                  `"${s.name.replace(/"/g, '""')}"`,
                  s.checkedIn ? 'Yes' : 'No',
                  s.checkInTime || '',
                  s.submittedAt || '',
                ]
              : [
                  s.rollNo,
                  `"${s.name.replace(/"/g, '""')}"`,
                  s.checkedIn ? 'Present' : 'Absent',
                ]
          )
        : isOnlineMode
        ? [
            ['202601', '"Aarav Kumar"', 'Yes', '09:15 AM', '10:12 AM'],
            ['202602', '"Priya Sharma"', 'No', '', ''],
          ]
        : [
            ['202601', '"Aarav Kumar"', 'Present'],
            ['202602', '"Priya Sharma"', 'Absent'],
          ];

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Examvia_Attendance_${examId}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleUploadAttendanceCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !examId) return;

    const activeTenantId = getActiveTenantId((exam as any)?.tenantId);

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const cleanedText = ((event.target?.result as string) || '').replace(/^\uFEFF/, '');
        const lines = cleanedText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.length > 0);

        if (lines.length < 2) {
          setAttendanceNotice({
            type: 'error',
            message: 'CSV file must contain a header row and at least one candidate row.',
          });
          return;
        }

        const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
        const findCol = (keywords: string[]) =>
          headers.findIndex((h) => keywords.some((kw) => h.includes(kw)));

        const rollIdx = findCol(['roll']);
        const nameIdx = findCol(['name', 'candidate', 'student']);
        const statusIdx = findCol(['attendance', 'checked', 'present', 'status']);
        const checkInTimeIdx = findCol(['check-in time', 'checkin time', 'time']);
        const submittedIdx = findCol(['submitted']);

        if (rollIdx === -1 || nameIdx === -1) {
          setAttendanceNotice({
            type: 'error',
            message: 'Invalid CSV columns. Required headers: "Roll No" and "Candidate Name".',
          });
          return;
        }

        let updatedCount = 0;
        let addedCount = 0;

        const byRoll = new Map<string, DashboardStudentRecord>();
        students.forEach((s) => byRoll.set(s.rollNo.trim(), { ...s }));

        const upsertedRecords: DashboardStudentRecord[] = [];

        for (let i = 1; i < lines.length; i++) {
          const cols = parseCsvLine(lines[i]);
          const rollNo = cols[rollIdx]?.trim();
          const name = cols[nameIdx]?.trim();
          if (!rollNo || !name) continue;

          const existing = byRoll.get(rollNo);
          const rawStatus = statusIdx !== -1 ? (cols[statusIdx] || '').toLowerCase() : '';
          const checkedIn =
            statusIdx !== -1
              ? ['yes', 'true', '1', 'present', 'checked in', 'active', 'p'].includes(rawStatus)
              : existing?.checkedIn ?? false;

          if (existing) updatedCount++;
          else addedCount++;

          const record: DashboardStudentRecord = {
            id: existing?.id || `${examId}-${rollNo}`,
            tenantId: existing?.tenantId || activeTenantId,
            examId,
            rollNo,
            name,
            checkedIn,
            checkInTime:
              isOnlineMode && checkInTimeIdx !== -1 && cols[checkInTimeIdx]
                ? cols[checkInTimeIdx]
                : existing?.checkInTime,
            submittedAt:
              isOnlineMode && submittedIdx !== -1 && cols[submittedIdx]
                ? cols[submittedIdx]
                : existing?.submittedAt,
            attendance: checkedIn ? 'present' : 'absent',
            bookletSet: existing?.bookletSet,
            omrScanned: existing?.omrScanned ?? false,
            omrImageUrl: existing?.omrImageUrl,
            omrBlob: existing?.omrBlob,
            marksScored: existing?.marksScored,
            maxMarks: existing?.maxMarks,
            passed: existing?.passed,
            syncStatus: 'pending',
          };

          upsertedRecords.push(record);
        }

        if (upsertedRecords.length > 0) {
          await db.studentRecords.bulkPut(upsertedRecords as DbStudentRecord[]);
          await loadExamData();
        }

        setAttendanceNotice({
          type: 'success',
          message: `Attendance CSV saved: ${updatedCount} updated, ${addedCount} added.`,
        });
      } catch (err) {
        console.error('CSV import error:', err);
        setAttendanceNotice({
          type: 'error',
          message: 'Failed to import CSV into local database.',
        });
      } finally {
        if (csvFileInputRef.current) csvFileInputRef.current.value = '';
      }
    };
    reader.readAsText(file);
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-500 font-bold text-sm gap-3">
        <RefreshCw size={20} className="animate-spin text-indigo-600" />
        <span>Loading exam workspace...</span>
      </div>
    );
  }

  if (!exam) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 p-6 text-center space-y-4">
        <h2 className="text-xl font-black text-slate-900">Exam Blueprint Not Found</h2>
        <p className="text-xs text-slate-500 max-w-md">
          No blueprint with ID <span className="font-mono font-bold">{examId}</span> exists for your active coaching workspace.
        </p>
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1.5 bg-slate-900 text-white px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider"
        >
          <ArrowLeft size={14} /> Back to Dashboard
        </Link>
      </div>
    );
  }

  const turnoutPct = students.length > 0 ? Math.round((appearedCount / students.length) * 100) : 0;
  const evaluatedStudents = students.filter((s) => s.passed !== undefined);
  const passedStudents = evaluatedStudents.filter((s) => s.passed).length;
  const passRatioPct =
    evaluatedStudents.length > 0
      ? `${((passedStudents / evaluatedStudents.length) * 100).toFixed(1)}%`
      : '—';

  const isFiltered = Boolean(rosterSearchQuery.trim()) || attendanceFilter !== 'all';

  const getSyncButtonStyle = () => {
    if (isSyncing) return 'bg-blue-50 text-blue-600 border-blue-200 cursor-not-allowed';
    if (syncError) return 'bg-rose-50 text-rose-600 border-rose-200 hover:bg-rose-100';
    if (pendingCount > 0)
      return 'bg-amber-50 text-amber-700 border-amber-200 animate-pulse hover:bg-amber-100';
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100';
  };

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 md:px-8 py-4 sm:py-6 md:py-8 space-y-6 sm:space-y-8 bg-gradient-to-br from-slate-50 via-slate-100/50 to-indigo-50/20 min-h-screen font-sans overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center bg-white/90 backdrop-blur-md p-4 sm:p-5 lg:p-6 rounded-3xl shadow-xl shadow-slate-200/50 border border-slate-200/80 gap-4">
        <div className="space-y-2">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-indigo-600 hover:text-indigo-800"
          >
            <ArrowLeft size={13} /> All Exams Registry
          </Link>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            {exam.examTitle}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded-lg border border-slate-200 text-[11px]">
              ID: {exam.id}
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-lg font-black uppercase tracking-wider text-[10px] ${
                isOfflineMode
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-blue-50 text-blue-700 border border-blue-200'
              }`}
            >
              Mode: {exam.examMode}
            </span>
            <span className="text-slate-600 font-medium flex items-center gap-1 bg-slate-50 px-2 py-0.5 rounded-lg border border-slate-200 text-[11px]">
              <Timer size={12} className="text-indigo-600" /> {exam.durationMinutes}m
            </span>
            <span className="text-slate-600 font-medium flex items-center gap-1 bg-slate-50 px-2 py-0.5 rounded-lg border border-slate-200 text-[11px]">
              <BookOpen size={12} className="text-indigo-600" /> {exam.totalQuestions} Qs
            </span>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-1.5 w-full lg:w-auto justify-start lg:justify-end">
          <button
            type="button"
            onClick={handleScopedSync}
            disabled={isSyncing}
            className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-[11px] font-black uppercase tracking-wider transition-all shadow-2xs cursor-pointer ${getSyncButtonStyle()}`}
          >
            {isSyncing ? (
              <>
                <RefreshCw size={13} className="animate-spin" />
                <span>Syncing</span>
              </>
            ) : syncError ? (
              <>
                <CloudSync size={13} />
                <span>Retry</span>
              </>
            ) : pendingCount > 0 ? (
              <>
                <AlertCircle size={13} />
                <span>Sync ({pendingCount})</span>
              </>
            ) : (
              <>
                <CheckCircle size={13} />
                <span>Synced</span>
              </>
            )}
          </button>

          {isOnlineMode && (
            <>
              <Link
                href={testExamHref}
                className="flex items-center justify-center gap-1 bg-violet-600 hover:bg-violet-700 text-white px-3 py-2 rounded-xl font-black uppercase tracking-wider shadow-2xs text-[11px]"
              >
                <Play size={11} /> Test Exam
              </Link>
              <button
                type="button"
                onClick={() => {
                  setCopiedLink(false);
                  setIsShareOpen(true);
                }}
                className="flex items-center justify-center gap-1 bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 rounded-xl font-black uppercase tracking-wider shadow-2xs text-[11px] cursor-pointer"
              >
                <Share2 size={11} /> Share Link
              </button>
            </>
          )}

          <Link
            href={`/exams/${exam.id}/question-paper`}
            className="flex items-center justify-center gap-1 bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-2 rounded-xl font-black uppercase tracking-wider shadow-2xs text-[11px]"
          >
            <BookOpen size={11} /> Question Paper
          </Link>

          {isOfflineMode && (
            <>
              <Link
                href={`/exams/${exam.id}/omr-scanner`}
                className="flex items-center justify-center gap-1 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white px-3 py-2 rounded-xl font-black uppercase tracking-wider shadow-2xs text-[11px]"
              >
                <ScanLine size={11} /> OMR Scanner
              </Link>
              <Link
                href={`/exams/${exam.id}/template`}
                className="flex items-center justify-center gap-1 bg-slate-900 hover:bg-slate-800 text-white px-3 py-2 rounded-xl font-black uppercase tracking-wider shadow-2xs text-[11px]"
              >
                <Printer size={11} /> Print OMR
              </Link>
            </>
          )}

          <button
            onClick={() => {
              setEditingExam({ ...exam });
              setIsEditModalOpen(true);
            }}
            className="flex items-center justify-center gap-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80 px-2.5 py-2 rounded-xl font-black uppercase tracking-wider cursor-pointer text-[11px]"
            title="Edit Exam"
          >
            <Edit3 size={13} />
          </button>

          <button
            onClick={handleDeleteExam}
            className="flex items-center justify-center gap-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 px-2.5 py-2 rounded-xl font-black uppercase tracking-wider cursor-pointer text-[11px]"
            title="Delete Exam"
          >
            <Trash2 size={13} />
          </button>

          <LogOutButton />
        </div>
      </div>

      {/* Exam-Specific Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
        <div className="bg-white/90 p-5 sm:p-6 rounded-3xl shadow-xl shadow-slate-200/40 border border-slate-200/80 flex items-center justify-between">
          <div className="space-y-1">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
              Students Registered
            </p>
            <h3 className="text-2xl sm:text-3xl font-black text-slate-900">{students.length}</h3>
            <span className="inline-block text-[11px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-lg border border-indigo-100">
              Exam roster
            </span>
          </div>
          <div className="w-12 h-12 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center">
            <Users size={24} />
          </div>
        </div>

        <div className="bg-white/90 p-5 sm:p-6 rounded-3xl shadow-xl shadow-slate-200/40 border border-slate-200/80 flex items-center justify-between">
          <div className="space-y-1">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
              {isOfflineMode ? 'Students Present' : 'Students Appeared'}
            </p>
            <h3 className="text-2xl sm:text-3xl font-black text-slate-900">{appearedCount}</h3>
            <span className="inline-block text-[11px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-100">
              {turnoutPct}% Turnout
            </span>
          </div>
          <div className="w-12 h-12 bg-emerald-50 text-emerald-600 rounded-2xl flex items-center justify-center">
            <UserCheck size={24} />
          </div>
        </div>

        <div className="bg-white/90 p-5 sm:p-6 rounded-3xl shadow-xl shadow-slate-200/40 border border-slate-200/80 flex items-center justify-between">
          <div className="space-y-1">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
              {isOfflineMode ? 'OMR Scanned' : 'Allotted Duration'}
            </p>
            <h3 className="text-2xl sm:text-3xl font-black text-slate-900">
              {isOfflineMode
                ? students.filter((s) => s.omrScanned).length
                : `${exam.durationMinutes || 0} mins`}
            </h3>
            <span className="inline-block text-[11px] font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-lg border border-blue-100">
              {isOfflineMode ? 'Evaluated sheets' : 'CBT window'}
            </span>
          </div>
          <div className="w-12 h-12 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center">
            {isOfflineMode ? <CheckCircle size={24} /> : <Clock size={24} />}
          </div>
        </div>

        <div className="bg-white/90 p-5 sm:p-6 rounded-3xl shadow-xl shadow-slate-200/40 border border-slate-200/80 flex items-center justify-between">
          <div className="space-y-1">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
              Passing Ratio
            </p>
            <h3 className="text-2xl sm:text-3xl font-black text-slate-900">{passRatioPct}</h3>
            <span className="inline-block text-[11px] font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-100">
              Cutoff: {exam.passingMarks} marks
            </span>
          </div>
          <div className="w-12 h-12 bg-amber-50 text-amber-600 rounded-2xl flex items-center justify-center">
            <Percent size={24} />
          </div>
        </div>
      </div>

      {/* Student Roster & Evaluation Matrix */}
      <div className="bg-white/90 backdrop-blur-md rounded-3xl shadow-xl shadow-slate-200/40 border border-slate-200/80 overflow-hidden">
        <div className="p-4 sm:p-6 md:p-8 border-b border-slate-100 space-y-4">
          <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
            <div>
              <h2 className="text-lg sm:text-xl font-black text-slate-900">
                Candidate Roster &amp; Evaluation Matrix
              </h2>
              <p className="text-xs font-medium text-slate-500 mt-1">
                Manage attendance, OMR scanning results, and evaluation status for {exam.examTitle}.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadFilteredList}
                disabled={filteredStudents.length === 0}
                className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white px-3.5 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <Download size={13} />
                <span>Download List ({filteredStudents.length})</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadAttendanceTemplate}
                className="flex items-center gap-1.5 bg-slate-50 hover:bg-slate-100 text-slate-800 px-3.5 py-2 rounded-xl border border-slate-200/80 text-[11px] font-black uppercase tracking-wider cursor-pointer"
              >
                <Download size={13} className="text-indigo-600" />
                <span>Attendance Template</span>
              </button>

              <label className="flex items-center gap-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3.5 py-2 rounded-xl border border-indigo-200/80 text-[11px] font-black uppercase tracking-wider cursor-pointer">
                <Upload size={13} />
                <span>Upload Attendance CSV</span>
                <input
                  ref={csvFileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleUploadAttendanceCsv}
                  className="hidden"
                />
              </label>

              <div className="flex items-center gap-2 bg-slate-100 px-3 py-2 rounded-xl border border-slate-200/80 text-[11px] font-mono font-bold text-slate-700">
                <FileText size={13} className="text-indigo-600" />{' '}
                {isFiltered
                  ? `${filteredStudents.length} / ${students.length} Roster`
                  : `${students.length} Roster`}
              </div>
            </div>
          </div>

          {/* Search Student by Name or Roll No + Attendance Filters + Sort Selector */}
          <div className="flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
              <div className="relative w-full sm:max-w-md">
                <Search
                  size={15}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                />
                <input
                  type="text"
                  value={rosterSearchQuery}
                  onChange={(e) => setRosterSearchQuery(e.target.value)}
                  placeholder="Search student by name or roll no..."
                  aria-label="Search student by name or roll no"
                  className="w-full pl-9 pr-9 py-2.5 bg-slate-50 focus:bg-white text-slate-900 placeholder:text-slate-400 border border-slate-200 focus:border-indigo-400 rounded-2xl text-xs font-bold outline-none transition-colors"
                />
                {rosterSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setRosterSearchQuery('')}
                    title="Clear search"
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <div className="inline-flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-2xl px-3 py-2 self-start sm:self-auto">
                <ArrowUpDown size={14} className="text-indigo-600 shrink-0" />
                <label
                  htmlFor="roster-sort-select"
                  className="text-[10px] font-black uppercase tracking-wider text-slate-500 whitespace-nowrap"
                >
                  Sort:
                </label>
                <select
                  id="roster-sort-select"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortByMode)}
                  className="bg-transparent text-xs font-bold text-slate-900 outline-none cursor-pointer"
                >
                  <option value="marks_desc">Marks Scored (High → Low)</option>
                  <option value="marks_asc">Marks Scored (Low → High)</option>
                  <option value="roll_asc">Roll No (Ascending)</option>
                </select>
              </div>
            </div>

            <div
              role="group"
              aria-label="Filter attendance and OMR scan status"
              className="flex flex-wrap items-center gap-1.5 bg-slate-100/90 p-1 rounded-2xl border border-slate-200/80 self-start xl:self-auto"
            >
              <button
                type="button"
                onClick={() => setAttendanceFilter('all')}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer ${
                  attendanceFilter === 'all'
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({students.length})
              </button>
              <button
                type="button"
                onClick={() => setAttendanceFilter('present_scanned')}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer ${
                  attendanceFilter === 'present_scanned'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-emerald-700 hover:bg-emerald-50'
                }`}
              >
                {isOfflineMode
                  ? `Present Scanned (${presentScannedCount})`
                  : `Active (${presentScannedCount})`}
              </button>
              {isOfflineMode && (
                <button
                  type="button"
                  onClick={() => setAttendanceFilter('present_unscanned')}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer ${
                    attendanceFilter === 'present_unscanned'
                      ? 'bg-amber-600 text-white shadow-2xs'
                      : 'text-amber-700 hover:bg-amber-50'
                  }`}
                >
                  Present Unscanned ({presentUnscannedCount})
                </button>
              )}
              <button
                type="button"
                onClick={() => setAttendanceFilter('absent')}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer ${
                  attendanceFilter === 'absent'
                    ? 'bg-rose-600 text-white shadow-2xs'
                    : 'text-rose-700 hover:bg-rose-50'
                }`}
              >
                {isOfflineMode ? `Absent (${absentCount})` : `Inactive (${absentCount})`}
              </button>
            </div>
          </div>
        </div>

        {attendanceNotice && (
          <div
            className={`px-4 sm:px-6 py-3 border-b flex items-center justify-between gap-3 text-xs font-bold ${
              attendanceNotice.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            <span>{attendanceNotice.message}</span>
            <button
              type="button"
              onClick={() => setAttendanceNotice(null)}
              className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {students.length === 0 ? (
          <div className="p-12 text-center text-slate-500 text-xs font-bold">
            No student records found for this exam. Upload an Attendance CSV to populate the roster.
          </div>
        ) : filteredStudents.length === 0 ? (
          <div className="p-12 text-center text-slate-500 text-xs font-bold space-y-2">
            <p>
              No{' '}
              {attendanceFilter === 'present_scanned'
                ? 'present scanned '
                : attendanceFilter === 'present_unscanned'
                ? 'present unscanned '
                : attendanceFilter === 'absent'
                ? 'absent '
                : ''}
              student found
              {rosterSearchQuery.trim() ? ` matching “${rosterSearchQuery.trim()}”` : ''}.
            </p>
            <button
              type="button"
              onClick={() => {
                setRosterSearchQuery('');
                setAttendanceFilter('all');
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-[11px] font-black uppercase tracking-wider cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto w-full">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/80 text-slate-400 uppercase font-black tracking-wider border-b border-slate-200 text-[10px]">
                  <th className="p-4 sm:p-5">
                    {sortBy === 'roll_asc' ? 'Roll No ↑' : 'Roll No'}
                  </th>
                  <th className="p-4 sm:p-5">Candidate Name</th>
                  <th className="p-4 sm:p-5">
                    {isOfflineMode ? 'Attendance' : 'Checked In & Time'}
                  </th>
                  <th className="p-4 sm:p-5">
                    {isOfflineMode ? 'Booklet / Scan' : 'Submitted At'}
                  </th>
                  <th className="p-4 sm:p-5">
                    {sortBy === 'marks_desc'
                      ? 'Marks Scored ↓'
                      : sortBy === 'marks_asc'
                      ? 'Marks Scored ↑'
                      : 'Marks Scored'}
                  </th>
                  <th className="p-4 sm:p-5">Status</th>
                  <th className="p-4 sm:p-5 text-right">OMR &amp; Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
                {filteredStudents.map((student) => (
                  <tr key={student.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="p-4 sm:p-5 font-mono font-black text-slate-900">
                      {student.rollNo}
                    </td>
                    <td className="p-4 sm:p-5 font-bold text-slate-900">{student.name}</td>
                    <td className="p-4 sm:p-5">
                      {student.checkedIn ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-xl font-black text-[10px]">
                          <CheckCircle2 size={13} />{' '}
                          {isOfflineMode
                            ? 'Present'
                            : `Active${student.checkInTime ? ` (${student.checkInTime})` : ''}`}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-rose-700 bg-rose-50 border border-rose-200 px-3 py-1 rounded-xl font-black text-[10px]">
                          <XCircle size={13} /> {isOfflineMode ? 'Absent' : 'Inactive'}
                        </span>
                      )}
                    </td>
                    <td className="p-4 sm:p-5 font-mono text-xs">
                      {isOfflineMode ? (
                        <div className="flex items-center gap-2">
                          {student.bookletSet && (
                            <span className="bg-indigo-50 text-indigo-700 border border-indigo-200 px-2 py-0.5 rounded-lg font-black text-[10px]">
                              Set {student.bookletSet}
                            </span>
                          )}
                          <span
                            className={`font-black text-[10px] ${
                              student.omrScanned ? 'text-emerald-600' : 'text-amber-600'
                            }`}
                          >
                            {student.omrScanned ? 'Scanned' : 'Pending'}
                          </span>
                        </div>
                      ) : (
                        student.submittedAt || '—'
                      )}
                    </td>
                    <td className="p-4 sm:p-5 font-mono font-black text-slate-900 text-sm">
                      {student.marksScored !== undefined
                        ? `${student.marksScored} / ${student.maxMarks}`
                        : '—'}
                    </td>
                    <td className="p-4 sm:p-5">
                      {student.passed !== undefined ? (
                        student.passed ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-xl font-black text-[10px]">
                            <Award size={13} /> Passed
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-rose-700 bg-rose-50 border border-rose-200 px-3 py-1 rounded-xl font-black text-[10px]">
                            Failed
                          </span>
                        )
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="p-4 sm:p-5 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {student.omrImageUrl ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedStudentOmr(student);
                              setIsViewOmrOpen(true);
                            }}
                            className="inline-flex items-center gap-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 px-3 py-1.5 rounded-xl font-black text-[11px] cursor-pointer"
                          >
                            <Eye size={13} /> View OMR
                          </button>
                        ) : (
                          <span className="text-slate-400 italic text-[11px] px-2">
                            No OMR
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => openEditStudentModal(student)}
                          title={`Edit ${student.name}`}
                          aria-label={`Edit ${student.name}`}
                          className="inline-flex items-center justify-center p-2 bg-slate-100 hover:bg-indigo-100 text-slate-700 hover:text-indigo-700 border border-slate-200 hover:border-indigo-200 rounded-xl transition-colors cursor-pointer"
                        >
                          <Edit3 size={13} />
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDeleteStudentRecord(student)}
                          disabled={deletingStudentId === student.id}
                          title={`Delete ${student.name}`}
                          aria-label={`Delete ${student.name}`}
                          className="inline-flex items-center justify-center p-2 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 border border-rose-200 rounded-xl transition-colors cursor-pointer disabled:cursor-not-allowed"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Share Exam Link Modal (Online CBT) */}
      {isShareOpen && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-lg">
                  <Laptop size={11} /> Online Exam Link
                </span>
                <h3 className="text-lg font-black text-slate-900 mt-1.5">{exam.examTitle}</h3>
                <p className="text-[11px] font-mono text-slate-400">{exam.id}</p>
              </div>
              <button
                type="button"
                onClick={() => setIsShareOpen(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Close share dialog"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="workspace-share-url"
                className="block text-[10px] font-black uppercase tracking-wider text-slate-500"
              >
                Candidate CBT URL
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="workspace-share-url"
                  type="text"
                  readOnly
                  value={activeShareUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono text-slate-800"
                />
                <button
                  type="button"
                  onClick={handleCopyShareLink}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black cursor-pointer shrink-0"
                >
                  {copiedLink ? <Check size={14} /> : <Copy size={14} />}
                  {copiedLink ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <a
                href={whatsappShareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black"
              >
                <Share2 size={13} /> Share on WhatsApp
              </a>
              <button
                type="button"
                onClick={() => setIsShareOpen(false)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Student Record Modal */}
      {editingStudent && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-md w-full overflow-hidden">
            <div className="flex justify-between items-center p-5 border-b border-slate-100 bg-slate-50">
              <h3 className="font-black text-slate-900 text-base">Edit Candidate Record</h3>
              <button
                type="button"
                onClick={() => setEditingStudent(null)}
                className="p-2 text-slate-400 hover:text-slate-700 bg-white border border-slate-200 rounded-2xl cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveEditedStudent} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-black text-slate-700 uppercase mb-1.5">
                    Roll No
                  </label>
                  <input
                    type="text"
                    value={editingStudent.rollNo}
                    onChange={(e) =>
                      setEditingStudent({ ...editingStudent, rollNo: e.target.value })
                    }
                    required
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-300/80 rounded-2xl font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-black text-slate-700 uppercase mb-1.5">
                    Marks Scored
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={editingStudent.marksScoredInput}
                    onChange={(e) =>
                      setEditingStudent({
                        ...editingStudent,
                        marksScoredInput: e.target.value,
                      })
                    }
                    placeholder="Optional"
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-300/80 rounded-2xl font-mono font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block font-black text-slate-700 uppercase mb-1.5">
                  Candidate Name
                </label>
                <input
                  type="text"
                  value={editingStudent.name}
                  onChange={(e) =>
                    setEditingStudent({ ...editingStudent, name: e.target.value })
                  }
                  required
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-300/80 rounded-2xl font-bold"
                />
              </div>

              <div className="grid grid-cols-2 gap-4 items-center">
                <div>
                  <label className="block font-black text-slate-700 uppercase mb-1.5">
                    {isOfflineMode ? 'Attendance' : 'Status'}
                  </label>
                  <select
                    value={editingStudent.checkedIn ? 'present' : 'absent'}
                    onChange={(e) =>
                      setEditingStudent({
                        ...editingStudent,
                        checkedIn: e.target.value === 'present',
                      })
                    }
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-300/80 rounded-2xl font-bold"
                  >
                    <option value="present">{isOfflineMode ? 'Present' : 'Active'}</option>
                    <option value="absent">{isOfflineMode ? 'Absent' : 'Inactive'}</option>
                  </select>
                </div>

                {isOfflineMode && (
                  <div>
                    <label className="block font-black text-slate-700 uppercase mb-1.5">
                      Booklet Set
                    </label>
                    <select
                      value={editingStudent.bookletSet}
                      onChange={(e) =>
                        setEditingStudent({
                          ...editingStudent,
                          bookletSet: e.target.value as '' | 'A' | 'B' | 'C' | 'D',
                        })
                      }
                      className="w-full px-4 py-3 bg-slate-50 border border-slate-300/80 rounded-2xl font-bold"
                    >
                      <option value="">None</option>
                      <option value="A">Set A</option>
                      <option value="B">Set B</option>
                      <option value="C">Set C</option>
                      <option value="D">Set D</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="pt-4 flex justify-end gap-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingStudent(null)}
                  className="px-5 py-3 bg-slate-100 text-slate-700 font-bold uppercase rounded-2xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex items-center gap-2 px-6 py-3 bg-indigo-600 text-white font-black uppercase rounded-2xl cursor-pointer"
                >
                  <Save size={15} /> Save Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View OMR Modal — Full Sheet View + Download */}
      {isViewOmrOpen && selectedStudentOmr && (
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-6">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden">
            <div className="flex justify-between items-center px-5 py-4 border-b border-slate-100 bg-slate-50 shrink-0">
              <div>
                <h3 className="font-black text-slate-900 text-base">OMR Sheet Preview</h3>
                <p className="text-xs text-slate-500">
                  {selectedStudentOmr.name} • Roll No:{' '}
                  <span className="font-mono font-bold text-slate-700">
                    {selectedStudentOmr.rollNo}
                  </span>
                  {selectedStudentOmr.bookletSet && (
                    <span className="ml-2 bg-indigo-50 text-indigo-700 border border-indigo-200 px-2 py-0.5 rounded-md font-black text-[10px]">
                      Set {selectedStudentOmr.bookletSet}
                    </span>
                  )}
                  {selectedStudentOmr.marksScored !== undefined && (
                    <span className="ml-2 font-mono font-bold text-emerald-700">
                      ({selectedStudentOmr.marksScored}/{selectedStudentOmr.maxMarks})
                    </span>
                  )}
                </p>
              </div>
              <button
                onClick={() => setIsViewOmrOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700 bg-white border border-slate-200 rounded-2xl cursor-pointer"
                title="Close Preview"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-auto bg-slate-100/80 p-3 sm:p-5 flex items-center justify-center">
              <img
                src={selectedStudentOmr.omrImageUrl}
                alt={`OMR Sheet Scan - ${selectedStudentOmr.name}`}
                className="max-w-full max-h-[72vh] w-auto h-auto object-contain rounded-xl border border-slate-300 shadow-md bg-white"
              />
            </div>

            <div className="px-5 py-4 border-t border-slate-100 bg-white flex justify-end shrink-0">
              <button
                type="button"
                onClick={handleDownloadOmrSheet}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl text-xs font-black uppercase tracking-wider shadow-sm cursor-pointer"
              >
                <Download size={15} /> Download OMR
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Exam Modal */}
      {isEditModalOpen && editingExam && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden">
            <div className="flex justify-between items-center p-5 border-b border-slate-100 bg-slate-50">
              <h3 className="font-black text-slate-900 text-base">Edit Exam Blueprint</h3>
              <button
                onClick={() => setIsEditModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700 bg-white border border-slate-200 rounded-2xl cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveEditedExam} className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-black text-slate-700 uppercase mb-1.5">
                  Exam Title
                </label>
                <input
                  type="text"
                  value={editingExam.examTitle}
                  onChange={(e) =>
                    setEditingExam({ ...editingExam, examTitle: e.target.value })
                  }
                  required
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-300/80 rounded-2xl font-bold"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-black text-slate-700 uppercase mb-1.5">
                    Duration (Minutes)
                  </label>
                  <input
                    type="number"
                    value={editingExam.durationMinutes}
                    onChange={(e) =>
                      setEditingExam({
                        ...editingExam,
                        durationMinutes: Number(e.target.value),
                      })
                    }
                    required
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-300/80 rounded-2xl font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-black text-slate-700 uppercase mb-1.5">
                    Total Questions
                  </label>
                  <input
                    type="number"
                    value={editingExam.totalQuestions}
                    onChange={(e) =>
                      setEditingExam({
                        ...editingExam,
                        totalQuestions: Number(e.target.value),
                      })
                    }
                    required
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-300/80 rounded-2xl font-mono font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-black text-slate-700 uppercase mb-1.5">
                    Passing Marks
                  </label>
                  <input
                    type="number"
                    value={editingExam.passingMarks}
                    onChange={(e) =>
                      setEditingExam({
                        ...editingExam,
                        passingMarks: Number(e.target.value),
                      })
                    }
                    required
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-300/80 rounded-2xl font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-black text-slate-700 uppercase mb-1.5">
                    Exam Mode
                  </label>
                  <select
                    value={editingExam.examMode}
                    onChange={(e) =>
                      setEditingExam({
                        ...editingExam,
                        examMode: e.target.value as 'offline' | 'online',
                      })
                    }
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-300/80 rounded-2xl font-bold"
                  >
                    <option value="offline">Offline (OMR)</option>
                    <option value="online">Online (CBT)</option>
                  </select>
                </div>
              </div>

              <div className="pt-4 flex justify-end gap-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="px-5 py-3 bg-slate-100 text-slate-700 font-bold uppercase rounded-2xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex items-center gap-2 px-6 py-3 bg-indigo-600 text-white font-black uppercase rounded-2xl cursor-pointer"
                >
                  <Save size={15} /> Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
