// src/app/api/auth/student-login/route.ts
import { NextRequest, NextResponse } from 'next/server';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('FATAL: JWT_SECRET environment variable is missing in production.');
}
const effectiveSecret = JWT_SECRET || 'your-super-secure-jwt-secret-key';

const globalForPg = global as unknown as { studentAuthPgPool?: Pool };
const pool = process.env.DATABASE_URL
  ? globalForPg.studentAuthPgPool ||
    new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: true },
    })
  : null;

if (process.env.NODE_ENV !== 'production' && pool) {
  globalForPg.studentAuthPgPool = pool;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rollNo = String(body?.rollNo ?? '').trim();
    const examId = String(body?.examId ?? '').trim();
    const requestedTenantId = String(body?.tenantId ?? '').trim();

    if (!rollNo) {
      return NextResponse.json(
        { success: false, error: 'Roll number is required.' },
        { status: 400 }
      );
    }

    let studentRow: {
      id: string;
      name: string;
      roll_no: string;
      exam_id: string;
      tenant_id: string;
    } | null = null;

    if (pool) {
      const query = examId
        ? `SELECT sr.id, sr.name, sr.roll_no, sr.exam_id, e.tenant_id
           FROM student_records sr
           INNER JOIN exams e ON sr.exam_id = e.id
           WHERE sr.roll_no = $1 AND sr.exam_id = $2
           ${requestedTenantId ? 'AND e.tenant_id = $3' : ''}
           LIMIT 1`
        : `SELECT sr.id, sr.name, sr.roll_no, sr.exam_id, e.tenant_id
           FROM student_records sr
           INNER JOIN exams e ON sr.exam_id = e.id
           WHERE sr.roll_no = $1
           ${requestedTenantId ? 'AND e.tenant_id = $2' : ''}
           ORDER BY sr.created_at DESC NULLS LAST
           LIMIT 1`;

      const params = examId
        ? requestedTenantId
          ? [rollNo, examId, requestedTenantId]
          : [rollNo, examId]
        : requestedTenantId
        ? [rollNo, requestedTenantId]
        : [rollNo];

      const result = await pool.query(query, params);
      studentRow = result.rows[0] ?? null;

      if (!studentRow) {
        return NextResponse.json(
          { success: false, error: 'No student roster record found for these details.' },
          { status: 401 }
        );
      }
    }

    const resolvedTenantId = studentRow?.tenant_id || requestedTenantId || 'default-coaching';
    const resolvedExamId = studentRow?.exam_id || examId || undefined;

    const token = jwt.sign(
      {
        userId: studentRow?.id || `student-${rollNo}`,
        role: 'student',
        tenantId: resolvedTenantId,
        examId: resolvedExamId,
        rollNo,
      },
      effectiveSecret,
      { expiresIn: '6h' }
    );

    const response = NextResponse.json({
      success: true,
      tenantId: resolvedTenantId,
      examId: resolvedExamId,
      student: {
        id: studentRow?.id || `student-${rollNo}`,
        rollNo,
        name: studentRow?.name || rollNo,
      },
    });

    response.cookies.set('examvia_student_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 6,
    });

    return response;
  } catch (err: any) {
    console.error('Student login failed:', err);
    return NextResponse.json(
      { success: false, error: 'Unable to complete student sign-in.' },
      { status: 500 }
    );
  }
}
