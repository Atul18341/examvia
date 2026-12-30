// src/lib/authClient.ts
import {
  TENANT_STORAGE_KEY,
  setActiveTenantId,
  clearTenantLocalCache,
} from '@/lib/tenant';

export interface LoginResponse {
  success: boolean;
  message?: string;
  expiresInSeconds?: number;
  tenantId?: string;
  user?: {
    id: string | number;
    email: string;
    name?: string;
    role: string;
    tenantId: string;
    assignedEventId: number;
    allAssignedEvents: number[];
  };
}

export async function loginCoachingOperator(
  email: string,
  password: string
): Promise<LoginResponse> {
  const previousTenantId =
    typeof window !== 'undefined'
      ? window.localStorage.getItem(TENANT_STORAGE_KEY)?.trim() || ''
      : '';

  const res = await fetch('/api/auth/login ', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email, password }),
  });

  const data: LoginResponse = await res.json().catch(() => ({
    success: false,
    message: 'Invalid server response during login.',
  }));

  if (!res.ok || !data.success || !data.tenantId) {
    throw new Error(data.message || 'Authentication failed.');
  }

  // Prevent cross-tenant Dexie leakage when switching coachings on a shared device
  if (previousTenantId && previousTenantId !== data.tenantId) {
    await clearTenantLocalCache(previousTenantId);
  }

  setActiveTenantId(data.tenantId);
  return data;
}
