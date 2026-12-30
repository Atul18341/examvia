// src/components/LogoutButton.tsx
'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { LogOut, RefreshCw } from 'lucide-react';
import {
  TENANT_STORAGE_KEY,
  clearTenantLocalCache,
} from '@/lib/tenant';

interface LogoutButtonProps {
  /** Optional: clear local IndexedDB records on logout (recommended on shared exam center PCs) */
  clearLocalDb?: boolean;
  className?: string;
}

export default function LogoutButton({
  clearLocalDb = false,
  className = '',
}: LogoutButtonProps) {
  const router = useRouter();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleLogout = async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);

    let shouldClearLocalTenantState = clearLocalDb;
    const activeTenantId =
      typeof window !== 'undefined'
        ? window.localStorage.getItem(TENANT_STORAGE_KEY)?.trim() || ''
        : '';

    try {
      // 1. Call server logout endpoint to expire the HttpOnly 'examvia_token' cookie
      const res = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.clearLocalTenantState) {
          shouldClearLocalTenantState = true;
        }
      }

      // 2. Clear tenant-scoped local IndexedDB cache when requested or flagged by logout
      if (shouldClearLocalTenantState) {
        await clearTenantLocalCache(activeTenantId || undefined);
        const { db } = await import('@/lib/db');
        if (clearLocalDb) {
          await Promise.all([
            db.exams.clear(),
            db.studentRecords.clear(),
            db.scans.clear(),
          ]);
        }
      }
    } catch (error) {
      console.error('Logout request failed:', error);
    } finally {
      // 3. Remove active tenant key from localStorage so next login starts clean
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem(TENANT_STORAGE_KEY);
      }

      // 4. Refresh Next.js router cache so middleware sees cookie removal, then redirect to /login
      router.refresh();
      router.replace('/login');
    }
  };

  return (
    <button
      type="button"
      onClick={handleLogout}
      disabled={isLoggingOut}
      title="Sign out of Examvia"
      className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200/80 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-black uppercase tracking-wider transition-all shadow-2xs cursor-pointer shrink-0 disabled:opacity-60 disabled:cursor-not-allowed ${className}`}
    >
      {isLoggingOut ? (
        <>
          <RefreshCw size={13} className="animate-spin" />
          <span>Signing Out</span>
        </>
      ) : (
        <>
          <LogOut size={13} />
          <span>Logout</span>
        </>
      )}
    </button>
  );
}
