// src/app/dashboard/profile/page.tsx
'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Building2,
  Upload,
  Save,
  Trash2,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  ShieldCheck,
  Image as ImageIcon,
} from 'lucide-react';
import { getTenantOrgProfile, saveTenantOrgProfile, type OrgProfileRecord } from '@/lib/db';
import { getActiveTenantId, TENANT_STORAGE_KEY } from '@/lib/tenant';
import { examviaSyncEngine } from '@/lib/syncEngine';
import LogOutButton from '@/components/LogOutButton';

interface TenantProfileData {
  tenantId: string;
  organizerName: string;
  address: string;
  footerText: string;
  logoUrl: string;
  logoDataUri: string;
  objectKey: string;
  role: string;
  updatedAt?: string;
}

const MAX_LOGO_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const DEFAULT_FOOTER = 'Powered By Examvia Platform by LYSS Technology, Madhubani.';
const DEFAULT_ORGANIZER = "Let's Inspire Bihar Madhubani Chapter";

async function fileToPdfSafePngDataUri(file: File, maxDim = 320): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Canvas 2D context unavailable.');
  }

  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/png');
}

export default function InstituteProfilePage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [tenantId, setTenantId] = useState<string>('default-coaching');
  const [role, setRole] = useState<string>('admin');
  const [organizerName, setOrganizerName] = useState<string>(DEFAULT_ORGANIZER);
  const [address, setAddress] = useState<string>('Lakho Binda Campus, Santu Nagar, Madhubani, Bihar');
  const [footerText, setFooterText] = useState<string>(DEFAULT_FOOTER);
  const [logoUrl, setLogoUrl] = useState<string>('');
  const [logoDataUri, setLogoDataUri] = useState<string>('');
  const [objectKey, setObjectKey] = useState<string>('');
  const [pendingLogoFile, setPendingLogoFile] = useState<File | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  const canEditBranding = ['admin', 'owner'].includes(role.toLowerCase());

  useEffect(() => {
    let active = true;

    async function loadProfile() {
      const resolvedTenantId = getActiveTenantId();
      setTenantId(resolvedTenantId);

      // 1. Hydrate from localStorage for instant first-paint fallback
      if (typeof window !== 'undefined') {
        try {
          const cached = window.localStorage.getItem('examvia_org_profile');
          if (cached) {
            const parsed = JSON.parse(cached);
            if (active && (!parsed.tenantId || parsed.tenantId === resolvedTenantId)) {
              setOrganizerName(parsed.organizerName || DEFAULT_ORGANIZER);
              setAddress(parsed.address || '');
              setFooterText(parsed.footerText || DEFAULT_FOOTER);
              setLogoUrl(parsed.logoUrl || '');
              setLogoDataUri(parsed.logoDataUri || '');
              setObjectKey(parsed.objectKey || '');
            }
          }
        } catch {}
      }

      // 2. Hydrate from tenant-scoped Dexie orgProfile table
      try {
        const localProfile: OrgProfileRecord | undefined =
          await getTenantOrgProfile(resolvedTenantId);
        if (active && localProfile) {
          setOrganizerName(localProfile.organizerName || DEFAULT_ORGANIZER);
          setAddress(localProfile.address || '');
          setFooterText(localProfile.footerText || DEFAULT_FOOTER);
          setLogoUrl(localProfile.logoUrl || '');
          setLogoDataUri(localProfile.logoDataUri || '');
          setObjectKey(localProfile.objectKey || '');
          if (localProfile.role) setRole(localProfile.role);
        }
      } catch {}

      // 3. Reconcile with server tenant profile (authoritative JWT tenantId)
      try {
        const res = await fetch('/api/tenant/profile', {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
        });
        if (res.ok) {
          const data = await res.json();
          const profile: TenantProfileData | undefined = data?.profile;
          if (active && profile) {
            const serverTenantId = profile.tenantId || resolvedTenantId;
            setTenantId(serverTenantId);
            window.localStorage.setItem(TENANT_STORAGE_KEY, serverTenantId);
            setRole(profile.role || 'admin');
            setOrganizerName(profile.organizerName || '');
            setAddress(profile.address || '');
            setFooterText(profile.footerText || DEFAULT_FOOTER);
            setLogoUrl(profile.logoUrl || '');
            setLogoDataUri(profile.logoDataUri || '');
            setObjectKey(profile.objectKey || '');

            await saveTenantOrgProfile({
              tenantId: serverTenantId,
              organizerName: profile.organizerName || DEFAULT_ORGANIZER,
              address: profile.address || '',
              footerText: profile.footerText || DEFAULT_FOOTER,
              logoUrl: profile.logoUrl || '',
              logoDataUri: profile.logoDataUri || '',
              objectKey: profile.objectKey || '',
              role: profile.role || 'admin',
              updatedAt: profile.updatedAt || new Date().toISOString(),
              syncStatus: 'synced',
            });
          }
        }
      } catch {
        // Offline fallback keeps Dexie/localStorage values
      } finally {
        if (active) setLoading(false);
      }
    }

    loadProfile();
    return () => {
      active = false;
    };
  }, []);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setNotice(null);

    if (!ALLOWED_MIME.has(file.type)) {
      setNotice({ type: 'error', message: 'Unsupported logo format. Use PNG, JPG, or WEBP.' });
      return;
    }
    if (file.size > MAX_LOGO_SIZE_BYTES) {
      setNotice({ type: 'error', message: 'Logo file must be 2 MB or smaller.' });
      return;
    }

    try {
      const pdfSafePng = await fileToPdfSafePngDataUri(file);
      setPendingLogoFile(file);
      setLogoDataUri(pdfSafePng);
    } catch (err: any) {
      setNotice({ type: 'error', message: err?.message || 'Failed to process logo preview.' });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveLogo = () => {
    setPendingLogoFile(null);
    setLogoUrl('');
    setLogoDataUri('');
    setObjectKey('');
  };

   const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditBranding) {
      setNotice({
        type: 'error',
        message: 'Only coaching owners or admins can update institute branding.',
      });
      return;
    }

    const cleanName = organizerName.trim();
    if (!cleanName) {
      setNotice({ type: 'error', message: 'Coaching / Institute Name is required.' });
      return;
    }

    setSaving(true);
    setNotice(null);

    try {
      let nextLogoUrl = logoUrl;
      let nextObjectKey = objectKey;

      if (pendingLogoFile) {
        const contentType =
          pendingLogoFile.type === 'image/jpg' ? 'image/jpeg' : pendingLogoFile.type;

        const presignRes = await fetch('/api/tenant/logo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ contentType }),
        });

        const presignData = await presignRes.json();
        if (!presignRes.ok || !presignData?.uploadUrl) {
          throw new Error(presignData?.error || 'Failed to request R2 upload URL for logo.');
        }

        const putRes = await fetch(presignData.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': contentType },
          body: pendingLogoFile,
        });
        if (!putRes.ok) {
          throw new Error('Failed to upload logo binary to Cloudflare R2.');
        }

        nextLogoUrl = presignData.fileUrl || nextLogoUrl;
        nextObjectKey = presignData.objectKey || nextObjectKey;
      }

      const nowIso = new Date().toISOString();

      // 1. Persist offline-first to Dexie orgProfile as pending for syncEngine
      const savedLocal = await saveTenantOrgProfile({
        tenantId,
        organizerName: cleanName,
        address: address.trim(),
        footerText: footerText.trim(),
        logoUrl: nextLogoUrl,
        logoDataUri,
        objectKey: nextObjectKey,
        role,
        updatedAt: nowIso,
        syncStatus: 'pending',
      });

      if (typeof window !== 'undefined') {
        window.localStorage.setItem('examvia_org_profile', JSON.stringify(savedLocal));
      }

      // 2. Sync via examviaSyncEngine when online; keep pending locally if offline
      let syncMessage =
        'Institute profile saved locally to IndexedDB and queued for background sync.';

      if (typeof navigator === 'undefined' || navigator.onLine) {
        const syncRes = await examviaSyncEngine.syncPendingData({
          tenantId,
          pullAfterPush: false,
        });

        if (syncRes.success) {
          syncMessage =
            'Institute profile and branding saved locally and synced to cloud.';
        } else {
          // Optional fallback if /api/tenant/profile is still active in your deployment
          const fallbackRes = await fetch('/api/tenant/profile', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(savedLocal),
          }).catch(() => null);

          if (fallbackRes?.ok) {
            await saveTenantOrgProfile({
              ...savedLocal,
              syncStatus: 'synced',
            });
            syncMessage =
              'Institute profile and branding saved locally and synced to cloud.';
          } else {
            syncMessage =
              'Saved locally to IndexedDB; cloud sync will retry automatically when online.';
          }
        }
      }

      setLogoUrl(nextLogoUrl);
      setObjectKey(nextObjectKey);
      setPendingLogoFile(null);
      setNotice({
        type: 'success',
        message: syncMessage,
      });
    } catch (err: any) {
      setNotice({
        type: 'error',
        message: err?.message || 'Unable to save institute profile.',
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600 text-sm font-bold gap-2">
        <RefreshCw size={18} className="animate-spin text-indigo-600" />
        <span>Loading institute profile...</span>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-slate-100/50 to-indigo-50/20 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 font-sans">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Header */}
        <div className="bg-white/95 backdrop-blur-md p-5 sm:p-6 rounded-3xl shadow-xl shadow-slate-200/50 border border-slate-200/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-indigo-600 hover:text-indigo-800"
            >
              <ArrowLeft size={13} /> Back to Dashboard
            </Link>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2.5">
              <Building2 size={24} className="text-indigo-600" />
              Institute Profile &amp; Branding
            </h1>
            <p className="text-xs text-slate-500 font-mono">
              Tenant ID: <strong className="text-slate-800">{tenantId}</strong> • Role:{' '}
              <strong className="uppercase text-slate-800">{role}</strong>
            </p>
          </div>
          <LogOutButton />
        </div>

        {notice && (
          <div
            className={`p-4 rounded-2xl border text-xs font-bold flex items-center gap-2.5 ${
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

        {!canEditBranding && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-center gap-2">
            <ShieldCheck size={16} className="shrink-0 text-amber-700" />
            <span>
              Read-only view: Only coaching owners or admins can modify institute name and logo.
            </span>
          </div>
        )}

        <form
          onSubmit={handleSaveProfile}
          className="bg-white/95 backdrop-blur-md p-6 sm:p-8 rounded-3xl shadow-xl shadow-slate-200/40 border border-slate-200/80 space-y-6"
        >
          {/* Logo Upload + Live OMR Header Preview */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center bg-slate-50 p-5 rounded-2xl border border-slate-200">
            <div className="md:col-span-5 space-y-3">
              <span className="block text-[11px] font-black uppercase tracking-wider text-slate-700">
                Coaching / Institute Logo
              </span>
              <div className="flex items-center gap-3">
                <div className="w-24 h-16 rounded-xl border border-slate-300 bg-white flex items-center justify-center overflow-hidden shrink-0">
                  {logoDataUri || logoUrl ? (
                    <img
                      src={logoDataUri || logoUrl}
                      alt="Institute logo preview"
                      className="w-full h-full object-contain p-1"
                    />
                  ) : (
                    <ImageIcon size={22} className="text-slate-400" />
                  )}
                </div>

                <div className="flex flex-col gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleFileChange}
                    disabled={!canEditBranding || saving}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={!canEditBranding || saving}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-black uppercase tracking-wider cursor-pointer"
                  >
                    <Upload size={13} /> Upload Logo
                  </button>
                  {(logoDataUri || logoUrl) && (
                    <button
                      type="button"
                      onClick={handleRemoveLogo}
                      disabled={!canEditBranding || saving}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer"
                    >
                      <Trash2 size={12} /> Remove
                    </button>
                  )}
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                PNG, JPG, or WEBP (max 2 MB). Normalized to PDF-safe PNG for offline printing.
              </p>
            </div>

            {/* Simulated OMR Sheet Header Preview */}
            <div className="md:col-span-7">
              <span className="block text-[10px] font-black uppercase tracking-widest text-slate-400 mb-2">
                OMR &amp; Question Paper Header Preview
              </span>
              <div className="bg-white border-2 border-slate-900 rounded-xl p-3 flex items-center gap-3 shadow-xs">
                <div className="w-20 h-14 border border-slate-900 bg-slate-50 flex items-center justify-center shrink-0">
                  {logoDataUri || logoUrl ? (
                    <img
                      src={logoDataUri || logoUrl}
                      alt="Header logo"
                      className="w-full h-full object-contain p-0.5"
                    />
                  ) : (
                    <span className="text-[10px] font-black text-slate-500">EXAMVIA</span>
                  )}
                </div>
                <div className="flex-1 text-center min-w-0">
                  <p className="text-xs sm:text-sm font-black uppercase text-slate-900 truncate">
                    {organizerName || 'YOUR COACHING INSTITUTE'}
                  </p>
                  <p className="text-[11px] font-bold text-slate-500 truncate">
                    {address || 'Madhubani, Bihar'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label
                htmlFor="organizerName"
                className="block text-xs font-black uppercase tracking-wider text-slate-700 mb-1.5"
              >
                Institute / Coaching Name
              </label>
              <input
                id="organizerName"
                type="text"
                required
                disabled={!canEditBranding || saving}
                value={organizerName}
                onChange={(e) => setOrganizerName(e.target.value)}
                placeholder="e.g. Let's Inspire Bihar Madhubani Chapter"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-300 rounded-2xl text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:opacity-60"
              />
            </div>

            <div>
              <label
                htmlFor="address"
                className="block text-xs font-black uppercase tracking-wider text-slate-700 mb-1.5"
              >
                Center Address
              </label>
              <input
                id="address"
                type="text"
                disabled={!canEditBranding || saving}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street, Town/City, District, State"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-300 rounded-2xl text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:opacity-60"
              />
            </div>

            <div>
              <label
                htmlFor="footerText"
                className="block text-xs font-black uppercase tracking-wider text-slate-700 mb-1.5"
              >
                PDF Footer / Attribution Line
              </label>
              <input
                id="footerText"
                type="text"
                disabled={!canEditBranding || saving}
                value={footerText}
                onChange={(e) => setFooterText(e.target.value)}
                placeholder="Powered By Examvia Platform by LYSS Technology, Madhubani."
                className="w-full px-4 py-3 bg-slate-50 border border-slate-300 rounded-2xl text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:opacity-60"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
            <Link
              href="/dashboard"
              className="px-5 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black uppercase tracking-wider"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={!canEditBranding || saving}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-black uppercase tracking-wider shadow-md cursor-pointer"
            >
              <Save size={15} />
              {saving ? 'Saving Profile...' : 'Save Institute Profile'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
