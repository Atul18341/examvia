// app/api/upload-omr/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const ALLOWED_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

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

    const normalizedContentType = rawContentType === 'image/jpg' ? 'image/jpeg' : rawContentType;
    const bucket = (process.env.R2_BUCKET_NAME || 'examvia').trim();
    const publicBaseUrl = process.env.R2_PUBLIC_BASE_URL;

    if (!publicBaseUrl) {
      return NextResponse.json(
        { error: 'R2_PUBLIC_BASE_URL is not configured.' },
        { status: 500 }
      );
    }

    const safeExamId = sanitizeSegment(examId);
    const safeStudentId = sanitizeSegment(studentId);
    const objectKey = `scanned-omr/${safeExamId}/${safeStudentId}-${Date.now()}.${ext}`;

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