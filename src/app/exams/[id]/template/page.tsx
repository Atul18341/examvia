// app/exams/[id]/template/page.tsx
import { cookies } from 'next/headers';
import jwt from 'jsonwebtoken';
import OMRTemplate from '@/components/OMRTemplate';

interface PageProps {
  params: Promise<{ id: string }>;
}

const JWT_SECRET = process.env.JWT_SECRET;
const effectiveSecret =
  JWT_SECRET ||
  (process.env.NODE_ENV !== 'production' ? 'your-super-secure-jwt-secret-key' : '');

function getServerTenantIdFromCookie(token?: string): string | undefined {
  if (!token || !effectiveSecret) return undefined;
  try {
    const decoded = jwt.verify(token, effectiveSecret) as {
      tenantId?: string;
      tenant_id?: string;
    };
    const resolved = String(decoded.tenantId ?? decoded.tenant_id ?? '').trim();
    return resolved || undefined;
  } catch {
    return undefined;
  }
}

export default async function TemplatePage({ params }: PageProps) {
  const { id } = await params;
  const cookieStore = await cookies();
  const sessionTenantId = getServerTenantIdFromCookie(
    cookieStore.get('examvia_token')?.value
  );

  return (
    <main>
      <OMRTemplate examId={id} tenantId={sessionTenantId} />
    </main>
  );
}
