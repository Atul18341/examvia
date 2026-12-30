// src/lib/tenant.ts
import { db } from '@/lib/db';

export const TENANT_STORAGE_KEY = 'examvia_active_tenant_id';

export interface TenantSession {
  tenantId: string;
  role?: 'owner' | 'teacher' | 'admin';
}

/**
 * Resolves the active coaching tenant ID on the client.
 * Replace this lookup with your real auth/session provider once wired.
 */
export function getActiveTenantId(fallback?: string | null): string {
  if (fallback && fallback.trim()) return fallback.trim();

  if (typeof window !== 'undefined') {
    const fromStorage = window.localStorage.getItem(TENANT_STORAGE_KEY);
    if (fromStorage && fromStorage.trim()) return fromStorage.trim();
  }

  return 'default-coaching';
}

export function setActiveTenantId(tenantId: string): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(TENANT_STORAGE_KEY, tenantId.trim());
}

/**
 * Server-side helper: ALWAYS derive tenantId from verified session/token,
 * never from an unauthenticated request body or URL query string.
 */
export async function requireServerTenantId(req: Request): Promise<string | null> {
  // Example: read from middleware-verified header or session cookie
  const headerTenant = req.headers.get('x-tenant-id')?.trim();
  if (headerTenant) return headerTenant;

  // If using cookies/JWT, decode & verify here and return session.tenantId
  return null;
}

/**
 * Clears tenant-scoped local caches when switching coaching accounts on a shared device.
 */
export async function clearTenantLocalCache(tenantId?: string): Promise<void> {
  if (!tenantId) {
    await db.exams.clear();
    return;
  }
  await db.exams.where('tenantId').equals(tenantId).delete();
}
