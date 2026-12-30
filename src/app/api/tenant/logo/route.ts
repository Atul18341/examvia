// src/app/api/tenant/logo/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import jwt from 'jsonwebtoken';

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

interface AuthJwtPayload {
  userId?: string;
  id?: string | number;
  role?: string;
  tenantId?: string;
  tenant_id?: string;
}

function verifyBrandingSession(
  req: NextRequest
): { userId: string; tenantId: string; role: string } | null {
  const cookieToken = req.cookies.get('examvia_token')?.value;
  const authHeader = req.headers.get('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
  const token = cookieToken || bearerToken;
  if (!token) return null;

  try {
    const decoded = jwt.verify(token, effectiveSecret) as AuthJwtPayload;
    const userId = String(decoded.userId ?? decoded.id ?? '').trim();
    const tenantId = String(decoded.tenantId ?? decoded.tenant_id ?? '').trim();
    const role = String(decoded.role ?? '').trim();

    if (!userId || !tenantId || !['admin', 'owner'].includes(role.toLowerCase())) {
      return null;
    }

    return { userId, tenantId, role };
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
  const session = verifyBrandingSession(req);
  if (!session) {
    return NextResponse.json(
      { error: 'Forbidden: Only coaching owners or admins can upload a logo.' },
      { status: 403 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const rawContentType = String(body?.contentType ?? 'image/png').toLowerCase().trim();
    const ext = ALLOWED_TYPES[rawContentType];

    if (!ext) {
      return NextResponse.json(
        { error: 'Unsupported contentType. Allowed: image/jpeg, image/png, image/webp.' },
        { status: 400 }
      );
    }

    const bucket = (process.env.R2_BUCKET_NAME || 'examvia').trim();
    const publicBaseUrl = process.env.R2_PUBLIC_BASE_URL;
    if (!publicBaseUrl) {
      return NextResponse.json(
        { error: 'R2_PUBLIC_BASE_URL is not configured.' },
        { status: 500 }
      );
    }

    const normalizedContentType = rawContentType === 'image/jpg' ? 'image/jpeg' : rawContentType;
    const safeTenantId = sanitizeSegment(session.tenantId);
    const objectKey = `tenants/${safeTenantId}/branding/logo-${Date.now()}.${ext}`;

    const r2Client = getR2Client();
    const uploadUrl = await getSignedUrl(
      r2Client,
      new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey,
        ContentType: normalizedContentType,
      }),
      { expiresIn: 120 }
    );

    return NextResponse.json({
      success: true,
      tenantId: session.tenantId,
      uploadUrl,
      fileUrl: `${publicBaseUrl.replace(/\/+$/, '')}/${objectKey}`,
      objectKey,
      bucket,
    });
  } catch (err: any) {
    console.error('Failed to generate R2 logo presigned URL:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to generate logo upload URL.' },
      { status: 500 }
    );
  }
}
