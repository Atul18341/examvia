// src/app/api/sync/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { Pool, PoolClient } from 'pg';
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('FATAL: JWT_SECRET environment variable is missing in production.');
}
const effectiveSecret = JWT_SECRET || 'your-super-secure-jwt-secret-key';

const globalForPg = global as unknown as { syncPgPool?: Pool };
const pool =
  globalForPg.syncPgPool ||
  new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: true },
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPg.syncPgPool = pool;
}

interface AuthJwtPayload {
  userId?: string;
  id?: string;
  email: string;
  role: string;
  tenantId?: string;
  tenant_id?: string;
}

interface VerifiedTenantSession {
  userId: string;
  email: string;
  role: string;
  tenantId: string;
}

function verifyCoordinatorRequest(request: NextRequest): VerifiedTenantSession | null {
  const cookieToken = request.cookies.get('examvia_token')?.value;
  const authHeader = request.headers.get('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
  const token = cookieToken || bearerToken;

  if (!token) return null;

  try {
    const decoded = jwt.verify(token, effectiveSecret) as AuthJwtPayload;
    const resolvedUserId = decoded.userId || decoded.id;
    const resolvedTenantId = String(decoded.tenantId || decoded.tenant_id || '').trim();

    if (
      !resolvedUserId ||
      !resolvedTenantId ||
      !['coordinator', 'admin', 'owner', 'teacher'].includes(decoded.role)
    ) {
      return null;
    }

    return {
      userId: String(resolvedUserId),
      email: decoded.email,
      role: decoded.role,
      tenantId: resolvedTenantId,
    };
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const authUser = verifyCoordinatorRequest(request);
  if (!authUser) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: Valid coordinator tenant session required.' },
      { status: 401 }
    );
  }

  let client: PoolClient | null = null;
  try {
    const { searchParams } = new URL(request.url);
    const examId = searchParams.get('examId');

    client = await pool.connect();

    const tenantResult = await client.query(
      `SELECT id, name, address, footer_text, logo_url, logo_data_uri, logo_object_key, updated_at
       FROM tenants
       WHERE id = $1
       LIMIT 1`,
      [authUser.tenantId]
    );

    const tenantRow = tenantResult.rows[0];
    const orgProfile = tenantRow
      ? {
          id: tenantRow.id,
          tenantId: tenantRow.id,
          organizerName: tenantRow.name ?? '',
          address: tenantRow.address ?? '',
          footerText:
            tenantRow.footer_text ??
            'Powered By Examvia Platform by LYSS Technology, Madhubani.',
          logoUrl: tenantRow.logo_url ?? '',
          logoDataUri: tenantRow.logo_data_uri ?? '',
          objectKey: tenantRow.logo_object_key ?? '',
          role: authUser.role,
          updatedAt: tenantRow.updated_at ?? new Date().toISOString(),
          syncStatus: 'synced' as const,
        }
      : null;

    const examsResult = examId
      ? await client.query(
          'SELECT * FROM exams WHERE id = $1 AND tenant_id = $2',
          [examId, authUser.tenantId]
        )
      : await client.query(
          'SELECT * FROM exams WHERE tenant_id = $1 ORDER BY created_at DESC',
          [authUser.tenantId]
        );

    const studentsResult = examId
      ? await client.query(
          `SELECT sr.*
           FROM student_records sr
           INNER JOIN exams e ON sr.exam_id = e.id
           WHERE sr.exam_id = $1 AND e.tenant_id = $2`,
          [examId, authUser.tenantId]
        )
      : await client.query(
          `SELECT sr.*
           FROM student_records sr
           INNER JOIN exams e ON sr.exam_id = e.id
           WHERE e.tenant_id = $1`,
          [authUser.tenantId]
        );

    const exams = examsResult.rows.map((row) => ({
      id: row.id,
      tenantId: row.tenant_id ?? authUser.tenantId,
      examTitle: row.exam_title,
      examMode: row.exam_mode,
      durationMinutes: row.duration_minutes,
      totalQuestions: row.total_questions,
      passingMarks: row.passing_marks,
      enableNegativeMarking: row.enable_negative_marking,
      negativeMarkValue: Number(row.negative_mark_value ?? 0),
      enableSets: row.enable_sets,
      enableSectionalCutoff: row.enable_sectional_cutoff ?? false,
      instructions: row.instructions ?? undefined,
      subjects: row.subjects ?? [],
      questionPaper: row.question_paper ?? [],
      answerKey: row.answer_key ?? {},
      createdAt: row.created_at ?? new Date().toISOString(),
      updatedAt: row.updated_at ?? row.created_at ?? new Date().toISOString(),
      syncStatus: 'synced' as const,
    }));

    const studentRecords = studentsResult.rows.map((row) => {
      const normalizedAttendance: 'present' | 'absent' =
        row.attendance === 'present' || row.checked_in ? 'present' : 'absent';

      return {
        id: row.id,
        tenantId: row.tenant_id ?? authUser.tenantId,
        examId: row.exam_id,
        name: row.name,
        rollNo: row.roll_no,
        attendance: normalizedAttendance,
        checkedIn: Boolean(row.checked_in ?? normalizedAttendance === 'present'),
        checkInTime: row.check_in_time ?? undefined,
        bookletSet: row.booklet_set ?? undefined,
        submittedAt: row.submitted_at ?? undefined,
        omrScanned: Boolean(row.omr_scanned),
        omrImageUrl: row.omr_image_url ?? undefined,
        marksScored: row.marks_scored ?? undefined,
        maxMarks: row.max_marks ?? undefined,
        passed: row.passed ?? undefined,
        updatedAt: row.updated_at ?? undefined,
        syncStatus: 'synced' as const,
      };
    });

    return NextResponse.json({
      success: true,
      tenantId: authUser.tenantId,
      orgProfile,
      exams,
      studentRecords,
    });
  } catch (error: any) {
    console.error('PostgreSQL Examvia pull failed:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch remote records.' },
      { status: 500 }
    );
  } finally {
    if (client) client.release();
  }
}

export async function POST(request: NextRequest) {
  const authUser = verifyCoordinatorRequest(request);
  if (!authUser) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: Valid coordinator tenant session required.' },
      { status: 401 }
    );
  }

  let client: PoolClient | null = null;
  try {
    client = await pool.connect();
    const { orgProfile, exams, studentRecords } = await request.json();

    await client.query('BEGIN');

    let processedCount = 0;

    // 1. Optional tenant branding / institute profile upsert (admin/owner only)
    if (orgProfile && typeof orgProfile === 'object') {
      if (!['admin', 'owner'].includes(authUser.role.toLowerCase())) {
        throw new Error(
          'Forbidden: Only coaching owners or admins can update institute profile branding.'
        );
      }

      const organizerName = String(orgProfile.organizerName || '').trim();
      const address = String(orgProfile.address || '').trim();
      const footerText = String(orgProfile.footerText || '').trim();
      const logoUrl = String(orgProfile.logoUrl || '').trim();
      const objectKey = String(orgProfile.objectKey || '').trim();
      const rawLogoDataUri = String(orgProfile.logoDataUri || '').trim();
      const logoDataUri =
        rawLogoDataUri.startsWith('data:image/') && rawLogoDataUri.length < 400_000
          ? rawLogoDataUri
          : null;

      if (organizerName) {
        const profileRes = await client.query(
          `UPDATE tenants
           SET name = $2,
               address = $3,
               footer_text = $4,
               logo_url = COALESCE(NULLIF($5, ''), logo_url),
               logo_data_uri = COALESCE($6, logo_data_uri),
               logo_object_key = COALESCE(NULLIF($7, ''), logo_object_key),
               updated_at = NOW()
           WHERE id = $1`,
          [authUser.tenantId, organizerName, address, footerText, logoUrl, logoDataUri, objectKey]
        );
        processedCount += profileRes.rowCount ?? 1;
      }
    }

    if (Array.isArray(exams) && exams.length > 0) {
      const examIds = exams.map((e) => e.id).filter(Boolean);
      const foreignExamCheck = await client.query(
        'SELECT id FROM exams WHERE id = ANY($1::text[]) AND tenant_id <> $2 LIMIT 1',
        [examIds, authUser.tenantId]
      );
      if (foreignExamCheck.rows.length > 0) {
        throw new Error(
          `Forbidden: Exam ID "${foreignExamCheck.rows[0].id}" belongs to another coaching tenant.`
        );
      }

      const examQuery = `
        INSERT INTO exams (
          id, tenant_id, user_id, exam_title, exam_mode, duration_minutes, total_questions,
          passing_marks, enable_negative_marking, negative_mark_value, enable_sets,
          instructions, subjects, question_paper, answer_key
        )
        SELECT * FROM UNNEST(
          $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::int[], $7::int[],
          $8::int[], $9::boolean[], $10::numeric[], $11::boolean[],
          $12::text[], $13::jsonb[], $14::jsonb[], $15::jsonb[]
        )
        ON CONFLICT (id) DO UPDATE SET
          exam_title = EXCLUDED.exam_title,
          exam_mode = EXCLUDED.exam_mode,
          duration_minutes = EXCLUDED.duration_minutes,
          total_questions = EXCLUDED.total_questions,
          passing_marks = EXCLUDED.passing_marks,
          enable_negative_marking = EXCLUDED.enable_negative_marking,
          negative_mark_value = EXCLUDED.negative_mark_value,
          enable_sets = EXCLUDED.enable_sets,
          instructions = COALESCE(EXCLUDED.instructions, exams.instructions),
          subjects = CASE
            WHEN jsonb_array_length(EXCLUDED.subjects) > 0 THEN EXCLUDED.subjects
            ELSE exams.subjects
          END,
          question_paper = CASE
            WHEN jsonb_array_length(EXCLUDED.question_paper) > 0 THEN EXCLUDED.question_paper
            ELSE exams.question_paper
          END,
          answer_key = CASE
            WHEN EXCLUDED.answer_key <> '{}'::jsonb THEN EXCLUDED.answer_key
            ELSE exams.answer_key
          END
        WHERE exams.tenant_id = EXCLUDED.tenant_id;
      `;

      const res = await client.query(examQuery, [
        exams.map((e) => e.id),
        exams.map(() => authUser.tenantId),
        exams.map((e) => e.userId ?? authUser.userId),
        exams.map((e) => e.examTitle),
        exams.map((e) => e.examMode),
        exams.map((e) => e.durationMinutes),
        exams.map((e) => e.totalQuestions),
        exams.map((e) => e.passingMarks),
        exams.map((e) => Boolean(e.enableNegativeMarking)),
        exams.map((e) => Number(e.negativeMarkValue ?? 0)),
        exams.map((e) => Boolean(e.enableSets)),
        exams.map((e) => e.instructions ?? null),
        exams.map((e) => JSON.stringify(e.subjects || [])),
        exams.map((e) => JSON.stringify(Array.isArray(e.questionPaper) ? e.questionPaper : [])),
        exams.map((e) =>
          JSON.stringify(e.answerKey && typeof e.answerKey === 'object' ? e.answerKey : {})
        ),
      ]);

      processedCount += res.rowCount ?? exams.length;
    }

    if (Array.isArray(studentRecords) && studentRecords.length > 0) {
      const referencedExamIds = Array.from(
        new Set(studentRecords.map((s) => s.examId).filter(Boolean))
      );

      const ownedExamsRes = await client.query(
        'SELECT id FROM exams WHERE id = ANY($1::text[]) AND tenant_id = $2',
        [referencedExamIds, authUser.tenantId]
      );
      const ownedExamSet = new Set<string>(ownedExamsRes.rows.map((r) => r.id));

      const unownedExamId = referencedExamIds.find((id) => !ownedExamSet.has(id));
      if (unownedExamId) {
        throw new Error(
          `Forbidden: Cannot attach student record to exam "${unownedExamId}" outside your tenant.`
        );
      }

      const dedupedMap = new Map<string, any>();
      for (const student of studentRecords) {
        const cleanRoll = String(student.rollNo || '').trim();
        if (!student.examId || !cleanRoll) continue;
        dedupedMap.set(`${student.examId}::${cleanRoll}`, {
          ...student,
          cleanRoll,
          canonicalId: student.id || `${student.examId}-${cleanRoll}`,
        });
      }

      const batch = Array.from(dedupedMap.values());

      if (batch.length > 0) {
        const studentQuery = `
          INSERT INTO student_records (
            id, exam_id, name, roll_no, attendance, checked_in, check_in_time,
            booklet_set, submitted_at, omr_scanned, omr_image_url, marks_scored, max_marks, passed
          )
          SELECT * FROM UNNEST(
            $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::boolean[],
            $7::text[], $8::text[], $9::text[], $10::boolean[], $11::text[],
            $12::numeric[], $13::numeric[], $14::boolean[]
          )
          ON CONFLICT (exam_id, roll_no) DO UPDATE SET
            name = COALESCE(NULLIF(EXCLUDED.name, ''), student_records.name),
            attendance = CASE
              WHEN EXCLUDED.attendance = 'present' OR student_records.omr_scanned = true THEN 'present'
              ELSE EXCLUDED.attendance
            END,
            checked_in = (
              EXCLUDED.checked_in
              OR student_records.checked_in
              OR student_records.omr_scanned
            ),
            check_in_time = COALESCE(EXCLUDED.check_in_time, student_records.check_in_time),
            booklet_set = COALESCE(EXCLUDED.booklet_set, student_records.booklet_set),
            submitted_at = COALESCE(EXCLUDED.submitted_at, student_records.submitted_at),
            omr_scanned = (EXCLUDED.omr_scanned OR student_records.omr_scanned),
            omr_image_url = COALESCE(EXCLUDED.omr_image_url, student_records.omr_image_url),
            marks_scored = COALESCE(EXCLUDED.marks_scored, student_records.marks_scored),
            max_marks = COALESCE(EXCLUDED.max_marks, student_records.max_marks),
            passed = COALESCE(EXCLUDED.passed, student_records.passed);
        `;

        const res = await client.query(studentQuery, [
          batch.map((s) => s.canonicalId),
          batch.map((s) => s.examId),
          batch.map((s) => s.name ?? ''),
          batch.map((s) => s.cleanRoll),
          batch.map((s) =>
            s.attendance === 'present' || s.checkedIn ? 'present' : 'absent'
          ),
          batch.map((s) =>
            Boolean(s.attendance === 'present' || s.checkedIn)
          ),
          batch.map((s) => s.checkInTime ?? null),
          batch.map((s) => s.bookletSet ?? null),
          batch.map((s) => s.submittedAt ?? null),
          batch.map((s) => Boolean(s.omrScanned)),
          batch.map((s) => s.omrImageUrl ?? null),
          batch.map((s) =>
            s.marksScored !== undefined && s.marksScored !== null ? Number(s.marksScored) : null
          ),
          batch.map((s) =>
            s.maxMarks !== undefined && s.maxMarks !== null ? Number(s.maxMarks) : null
          ),
          batch.map((s) =>
            s.passed !== undefined && s.passed !== null ? Boolean(s.passed) : null
          ),
        ]);

        processedCount += res.rowCount ?? batch.length;
      }
    }

    await client.query('COMMIT');

    return NextResponse.json({
      success: true,
      tenantId: authUser.tenantId,
      counts: { total: processedCount },
    });
  } catch (error: any) {
    if (client) await client.query('ROLLBACK');
    console.error('PostgreSQL Examvia bulk sync transaction failed details:', {
      message: error.message,
      detail: error.detail,
      constraint: error.constraint,
    });
    const status = error.message?.startsWith('Forbidden:') ? 403 : 500;
    return NextResponse.json(
      { success: false, error: error.message || 'Database transaction rolled back.' },
      { status }
    );
  } finally {
    if (client) client.release();
  }
}
