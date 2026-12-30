// app/api/upload-omr/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';

const ALLOWED_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('FATAL: JWT_SECRET environment variable is missing in production.');
}
const effectiveSecret = JWT_SECRET || 'your-super-secure-jwt-secret-key';

const globalForPg = global as unknown as { uploadOmrPgPool?: Pool };
const pool = process.env.DATABASE_URL
  ? globalForPg.uploadOmrPgPool ||
    new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: true },
    })
  : null;

if (process.env.NODE_ENV !== 'production' && pool) {
  globalForPg.uploadOmrPgPool = pool;
}

interface AuthJwtPayload {
  userId?: string;
  id?: string | number;
  email?: string;
  role?: string;
  tenantId?: string;
  tenant_id?: string;
}

function verifyTenantRequest(
  req: NextRequest
): { userId: string; tenantId: string; role: string } | null {
  const cookieToken = req.cookies.get('examvia_token')?.value;
  const authHeader = req.headers.get('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
  const token = cookieToken || bearerToken;

  if (!token) return null;

  try {
    const decoded = jwt.verify(token, effectiveSecret) as AuthJwtPayload;
    const resolvedUserId = decoded.userId ?? decoded.id;
    const resolvedTenantId = String(decoded.tenantId ?? decoded.tenant_id ?? '').trim();

    if (
      !resolvedUserId ||
      !resolvedTenantId ||
      !['coordinator', 'admin', 'owner', 'teacher'].includes(String(decoded.role || ''))
    ) {
      return null;
    }

    return {
      userId: String(resolvedUserId),
      tenantId: resolvedTenantId,
      role: String(decoded.role),
    };
  } catch {
    return null;
  }
}

function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function getR2Client(): S3Client {
  const accountId = process.env.R2_ACCOUNT_ID;
  if (!accountId) {
    throw new Error('R2_ACCOUNT_ID is not configured.');
  }

  return new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
    },
  });
}

export async function POST(req: NextRequest) {
  const authUser = verifyTenantRequest(req);
  if (!authUser) {
    return NextResponse.json(
      { error: 'Unauthorized: Valid coaching tenant session required.' },
      { status: 401 }
    );
  }

  try {
    const body = await req.json();
    const examId = String(body?.examId ?? '').trim();
    const studentId = String(body?.studentId ?? '').trim();
    const rawContentType = String(body?.contentType ?? 'image/jpeg').toLowerCase().trim();

    if (!examId || !studentId) {
      return NextResponse.json(
        { error: 'examId and studentId are required.' },
        { status: 400 }
      );
    }

    const ext = ALLOWED_TYPES[rawContentType];
    if (!ext) {
      return NextResponse.json(
        { error: 'Unsupported contentType. Allowed: image/jpeg, image/png, image/webp.' },
        { status: 400 }
      );
    }

    // Verify exam belongs to the authenticated coaching tenant before issuing an upload URL
    if (pool) {
      const examCheck = await pool.query(
        'SELECT id FROM exams WHERE id = $1 AND tenant_id = $2 LIMIT 1',
        [examId, authUser.tenantId]
      );
      if (examCheck.rows.length === 0) {
        return NextResponse.json(
          { error: 'Forbidden: Exam does not belong to your coaching tenant.' },
          { status: 403 }
        );
      }
    }

    const normalizedContentType = rawContentType === 'image/jpg' ? 'image/jpeg' : rawContentType;
    const bucket = (process.env.R2_BUCKET_NAME || 'examvia').trim();
    const publicBaseUrl = process.env.R2_PUBLIC_BASE_URL;

    if (!publicBaseUrl) {
      return NextResponse.json(
        { error: 'R2_PUBLIC_BASE_URL is not configured.' },
        { status: 500 }
      );
    }

    const safeTenantId = sanitizeSegment(authUser.tenantId);
    const safeExamId = sanitizeSegment(examId);
    const safeStudentId = sanitizeSegment(studentId);
    const objectKey = `tenants/${safeTenantId}/scanned-omr/${safeExamId}/${safeStudentId}-${Date.now()}.${ext}`;

    const r2Client = getR2Client();
    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      ContentType: normalizedContentType,
    });

    const uploadUrl = await getSignedUrl(r2Client, command, { expiresIn: 120 });
    const fileUrl = `${publicBaseUrl.replace(/\/+$/, '')}/${objectKey}`;

    return NextResponse.json({
      success: true,
      tenantId: authUser.tenantId,
      uploadUrl,
      fileUrl,
      objectKey,
      bucket,
    });
  } catch (err: any) {
    console.error('Failed to generate R2 presigned URL:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to generate upload URL.' },
      { status: 500 }
    );
  }
}

