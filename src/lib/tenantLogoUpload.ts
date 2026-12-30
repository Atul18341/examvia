// lib/tenantLogoUpload.ts
import { db } from '@/lib/db';
import { getActiveTenantId } from '@/lib/tenant';

const MAX_LOGO_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

async function fileToPdfSafeDataUri(file: File, maxDim = 320): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  // PNG preserves transparency for OMR headers and avoids WebP/SVG issues in @react-pdf/renderer
  return canvas.toDataURL('image/png');
}

export async function uploadCoachingLogo(
  file: File,
  options?: { tenantId?: string; examId?: string }
): Promise<{ logoUrl: string; logoDataUri: string; objectKey: string }> {
  if (!ALLOWED_MIME.has(file.type)) {
    throw new Error('Unsupported logo format. Use PNG, JPG, or WEBP.');
  }
  if (file.size > MAX_LOGO_SIZE_BYTES) {
    throw new Error('Logo must be 2 MB or smaller.');
  }

  const tenantId = getActiveTenantId(options?.tenantId);
  const logoDataUri = await fileToPdfSafeDataUri(file);

  // 1. Request tenant-namespaced presigned R2 URL (reuse your upload route pattern)
  const presignRes = await fetch('/api/upload-omr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({
      examId: options?.examId || 'branding',
      studentId: `logo-${tenantId}`,
      contentType: file.type === 'image/jpg' ? 'image/jpeg' : file.type,
      purpose: 'logo',
    }),
  });

  if (!presignRes.ok) {
    const err = await presignRes.json().catch(() => ({}));
    throw new Error(err?.error || 'Failed to get logo upload URL.');
  }

  const { uploadUrl, fileUrl, objectKey } = await presignRes.json();

  // 2. Upload raw file directly to R2
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': file.type === 'image/jpg' ? 'image/jpeg' : file.type },
    body: file,
  });
  if (!putRes.ok) {
    throw new Error('Direct R2 logo upload failed.');
  }

  // 3. Persist offline-ready copy in Dexie + localStorage fallback
  const dbAny = db as unknown as Record<string, any>;
  if (dbAny?.orgProfile?.put) {
    await dbAny.orgProfile.put({
      id: tenantId,
      tenantId,
      logoUrl: fileUrl,
      logoDataUri,
      objectKey,
      updatedAt: Date.now(),
    });
  }

  if (typeof window !== 'undefined') {
    const existing = JSON.parse(window.localStorage.getItem('examvia_org_profile') || '{}');
    window.localStorage.setItem(
      'examvia_org_profile',
      JSON.stringify({ ...existing, tenantId, logoUrl: fileUrl, logoDataUri })
    );
  }

  return { logoUrl: fileUrl, logoDataUri, objectKey };
}
