// src/app/student-login/page.tsx
'use client';

import React, { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  GraduationCap,
  Hash,
  Building2,
  KeyRound,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  ShieldCheck,
} from 'lucide-react';
import { getActiveTenantId, setActiveTenantId } from '@/lib/tenant';

interface StudentLoginResponse {
  success?: boolean;
  error?: string;
  tenantId?: string;
  examId?: string;
  student?: {
    id?: string;
    rollNo?: string;
    name?: string;
  };
}

function StudentLoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const queryExamId = (searchParams.get('examId') || '').trim();
  const queryTenant = (searchParams.get('tenant') || '').trim();

  const [tenantId, setTenantId] = useState<string>('default-coaching');
  const [examId, setExamId] = useState<string>(queryExamId);
  const [rollNo, setRollNo] = useState<string>('');
  const [passcodeOrDob, setPasscodeOrDob] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  useEffect(() => {
    const initialTenant = queryTenant || getActiveTenantId();
    setTenantId(initialTenant);
    if (queryExamId) {
      setExamId(queryExamId);
    }
  }, [queryExamId, queryTenant]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);

    const cleanTenantId = tenantId.trim();
    const cleanExamId = examId.trim();
    const cleanRollNo = rollNo.trim();
    const cleanSecret = passcodeOrDob.trim();

    if (!cleanRollNo) {
      setNotice({ type: 'error', message: 'Roll Number is required to sign in.' });
      return;
    }

    setSubmitting(true);

    try {
      const res = await fetch('/api/auth/student-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          tenantId: cleanTenantId || undefined,
          examId: cleanExamId || undefined,
          rollNo: cleanRollNo,
          passcode: cleanSecret || undefined,
        }),
      });

      const data: StudentLoginResponse = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        throw new Error(data?.error || 'Invalid roll number or exam credentials.');
      }

      const resolvedTenantId = String(data.tenantId || cleanTenantId || '').trim();
      if (resolvedTenantId) {
        setActiveTenantId(resolvedTenantId);
      }

      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(
          'examvia_student_session',
          JSON.stringify({
            tenantId: resolvedTenantId,
            examId: data.examId || cleanExamId || null,
            rollNo: data.student?.rollNo || cleanRollNo,
            name: data.student?.name || '',
            loggedInAt: new Date().toISOString(),
          })
        );
      }

      setNotice({
        type: 'success',
        message: 'Verified. Redirecting to your assessment portal...',
      });

      const targetExamId = data.examId || cleanExamId;
      const nextUrl = targetExamId
        ? `/exams/${encodeURIComponent(targetExamId)}/take${
            resolvedTenantId ? `?tenant=${encodeURIComponent(resolvedTenantId)}` : ''
          }`
        : '/dashboard';

      router.refresh();
      router.replace(nextUrl);
    } catch (err: any) {
      setNotice({
        type: 'error',
        message: err?.message || 'Unable to sign in as student.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-slate-100/60 to-indigo-50/40 flex items-center justify-center px-4 py-10 font-sans">
      <div className="w-full max-w-md space-y-6">
        {/* Card */}
        <div className="bg-white/95 backdrop-blur-md rounded-3xl shadow-xl shadow-slate-200/60 border border-slate-200/80 p-6 sm:p-8 space-y-6">
          <div className="space-y-2 text-center">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest bg-indigo-50 text-indigo-700 border border-indigo-200">
              <Sparkles size={11} /> Examvia Candidate Portal
            </div>
            <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 text-white flex items-center justify-center shadow-md">
              <GraduationCap size={28} />
            </div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              Student Login
            </h1>
            <p className="text-xs text-slate-500 font-medium">
              Sign in with your Roll Number to access your online CBT exam or results.
            </p>
          </div>

          {notice && (
            <div
              className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center gap-2 ${
                notice.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border-rose-200'
              }`}
            >
              {notice.type === 'success' ? (
                <CheckCircle2 size={16} className="shrink-0" />
              ) : (
                <AlertCircle size={16} className="shrink-0" />
              )}
              <span>{notice.message}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            <div>
              <label
                htmlFor="student-roll"
                className="block font-black uppercase tracking-wider text-slate-700 mb-1.5"
              >
                Roll Number
              </label>
              <div className="relative">
                <Hash
                  size={15}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                />
                <input
                  id="student-roll"
                  type="text"
                  required
                  autoComplete="username"
                  value={rollNo}
                  onChange={(e) => setRollNo(e.target.value)}
                  placeholder="e.g. 202601"
                  disabled={submitting}
                  className="w-full pl-10 pr-4 py-3 bg-slate-50 focus:bg-white border border-slate-300/80 focus:border-indigo-500 rounded-2xl font-mono font-bold text-slate-900 outline-none transition-colors"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="student-exam-id"
                className="block font-black uppercase tracking-wider text-slate-700 mb-1.5"
              >
                Exam ID <span className="text-slate-400 font-semibold">(Optional if from link)</span>
              </label>
              <div className="relative">
                <KeyRound
                  size={15}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                />
                <input
                  id="student-exam-id"
                  type="text"
                  value={examId}
                  onChange={(e) => setExamId(e.target.value)}
                  placeholder="e.g. EXAM-3530"
                  disabled={submitting}
                  className="w-full pl-10 pr-4 py-3 bg-slate-50 focus:bg-white border border-slate-300/80 focus:border-indigo-500 rounded-2xl font-mono font-bold text-slate-900 outline-none transition-colors"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="student-tenant"
                className="block font-black uppercase tracking-wider text-slate-700 mb-1.5"
              >
                Institute / Tenant Code
              </label>
              <div className="relative">
                <Building2
                  size={15}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                />
                <input
                  id="student-tenant"
                  type="text"
                  value={tenantId}
                  onChange={(e) => setTenantId(e.target.value)}
                  placeholder="e.g. lib-madhubani"
                  disabled={submitting}
                  className="w-full pl-10 pr-4 py-3 bg-slate-50 focus:bg-white border border-slate-300/80 focus:border-indigo-500 rounded-2xl font-mono font-bold text-slate-900 outline-none transition-colors"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="student-passcode"
                className="block font-black uppercase tracking-wider text-slate-700 mb-1.5"
              >
                Passcode / DOB <span className="text-slate-400 font-semibold">(If required)</span>
              </label>
              <input
                id="student-passcode"
                type="password"
                autoComplete="current-password"
                value={passcodeOrDob}
                onChange={(e) => setPasscodeOrDob(e.target.value)}
                placeholder="DDMMYYYY or exam PIN"
                disabled={submitting}
                className="w-full px-4 py-3 bg-slate-50 focus:bg-white border border-slate-300/80 focus:border-indigo-500 rounded-2xl font-bold text-slate-900 outline-none transition-colors"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 disabled:opacity-60 text-white font-black uppercase tracking-wider text-xs shadow-lg shadow-indigo-500/20 transition-all cursor-pointer"
            >
              <span>{submitting ? 'Signing In...' : 'Enter Exam Portal'}</span>
              <ArrowRight size={15} />
            </button>
          </form>

          <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1 font-medium">
              <ShieldCheck size={13} className="text-emerald-600" /> Tenant-isolated candidate session
            </span>
            <Link
              href="/login"
              className="font-black text-indigo-600 hover:text-indigo-800 uppercase tracking-wider"
            >
              Coordinator / Admin Login
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function StudentLoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-slate-50 text-xs font-bold text-slate-500">
          Loading student login...
        </div>
      }
    >
      <StudentLoginForm />
    </Suspense>
  );
}
