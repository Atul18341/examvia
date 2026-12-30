// app/omr-scanner/page.tsx
'use client';

import React, { useMemo } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import OMRScanner from '@/components/OMRScanner';
import { getActiveTenantId } from '@/lib/tenant';

export default function OMRScannerPage() {
  const params = useParams();
  const searchParams = useSearchParams();

  const examId =
    (params?.id as string) ||
    searchParams.get('examId') ||
    '';

  const tenantId = useMemo(() => getActiveTenantId(), []);

  return (
    <main style={pageStyles.main}>
      <OMRScanner examId={examId} tenantId={tenantId} />
    </main>
  );
}

const pageStyles: Record<string, React.CSSProperties> = {
  main: {
    minHeight: '100vh',
    backgroundColor: '#f8fafc',
    paddingTop: '16px',
    paddingBottom: '40px',
  },
};
