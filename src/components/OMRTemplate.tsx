// components/OMRTemplate.tsx
'use client';

import React, { useState, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import {
  Document,
  Page,
  Text,
  View,
  StyleSheet,
  Font,
  Image,
  Svg,
  Circle,
  Line,
  Text as SvgText,
  pdf,
} from '@react-pdf/renderer';
import { getTenantExam, getTenantOrgProfile, LocalExam } from '@/lib/db';
import { getActiveTenantId } from '@/lib/tenant';
import QRCode from 'qrcode';
import type { WorkerRequest, WorkerResponse } from '@/workers/omrBatchWorker';

// Register both regular and bold static weights for Noto Sans Devanagari locally (offline-first)
Font.register({
  family: 'Noto Sans Devanagari',
  fonts: [
    { src: '/fonts/NotoSansDevanagari-Regular.ttf', fontWeight: 400 },
    { src: '/fonts/NotoSansDevanagari-Bold.ttf', fontWeight: 700 },
  ],
});

const PDFViewer = dynamic(
  () => import('@react-pdf/renderer').then((mod) => mod.PDFViewer),
  { ssr: false, loading: () => <div style={uiStyles.previewLoading}>Loading Live PDF Preview...</div> }
);

const DEFAULT_ORGANIZER_NAME = "Let's Inspire Bihar Madhubani Chapter";
const DEFAULT_FOOTER_TEXT = 'Powered By Examvia Platform by LYSS Technology, Madhubani.';
const OPTIONS = ['A', 'B', 'C', 'D'];
const BOOKLET_SERIES = ['A', 'B', 'C', 'D'];

interface ResolvedBranding {
  organizerName: string;
  footerText: string;
  logoSource: string;
}

const pdfStyles = StyleSheet.create({
  page: {
    padding: 10,
    fontSize: 7,
    fontFamily: 'Noto Sans Devanagari',
    backgroundColor: '#ffffff',
    flexDirection: 'column',
    justifyContent: 'space-between',
  },
  contentWrapper: { flexDirection: 'column' },

  cornerMarkerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
    marginTop: 2,
  },
  cornerBox: { width: 16, height: 16, backgroundColor: '#000000' },

  headerContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1.5,
    borderBottomColor: '#0f172a',
    paddingBottom: 3,
    marginBottom: 3,
  },

  logoBox: {
    borderWidth: 1,
    borderColor: '#0f172a',
    padding: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f8fafc',
    width: 80,
    height: 56,
  },
  logoPlaceholderText: { fontSize: 7, color: '#334155', textAlign: 'center', fontWeight: 700 },
  logoImage: { width: 72, height: 56, marginBottom: 1 },
  headerCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  organizerTitle: {
    fontSize: 16,
    fontWeight: 700,
    color: '#0f172a',
    marginBottom: 1,
    letterSpacing: 0.5,
    textAlign: 'center',
  },
  examTitle: { fontSize: 20, fontWeight: 700, color: '#334155', textAlign: 'center' },

  qrBadgeBox: {
    borderWidth: 1,
    borderColor: '#0f172a',
    padding: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f8fafc',
    width: 55,
  },
  qrImage: { width: 48, height: 48, marginBottom: 1 },
  secureCodeSubText: { fontSize: 6, color: '#475569', textAlign: 'center', marginTop: 1 },

  topSection: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3, gap: 4 },
  infoBox: {
    flex: 2.3,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 3,
    padding: 4,
    backgroundColor: '#f8fafc',
  },
  instructionBox: {
    flex: 2.1,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 3,
    padding: 4,
    backgroundColor: '#f8fafc',
  },
  seriesBox: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 3,
    padding: 4,
    backgroundColor: '#f8fafc',
    alignItems: 'center',
  },

  boxTitle: {
    fontSize: 10,
    fontWeight: 700,
    color: '#0f172a',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    paddingBottom: 1.5,
    marginBottom: 3,
  },
  infoRow: { flexDirection: 'row', marginBottom: 2, alignItems: 'center' },
  infoLabelContainer: { width: 70 },
  infoLabelEn: { fontSize: 8, fontWeight: 700, color: '#334155' },
  infoLabelHi: { fontSize: 8, fontWeight: 700, color: '#64748b' },
  infoValue: { fontSize: 8, fontWeight: 700, color: '#0f172a', flex: 1 },
  nameWriteLine: {
    flex: 1,
    height: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#94a3b8',
    backgroundColor: '#ffffff',
    borderRadius: 1,
  },

  serialBadgeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#e2e8f0',
    padding: 2.5,
    borderRadius: 2,
    marginBottom: 3,
    borderWidth: 0.5,
    borderColor: '#94a3b8',
    minHeight: 15,
  },
  serialBadgeLabel: { fontSize: 7, fontWeight: 700, color: '#1e293b' },
  serialBadgeValue: { fontSize: 8, fontWeight: 700, color: '#0f172a', letterSpacing: 0.5 },

  combContainer: { flexDirection: 'row', gap: 1.5, flex: 1 },
  combBox: {
    width: 16,
    height: 17,
    borderWidth: 1,
    borderColor: '#94a3b8',
    backgroundColor: '#ffffff',
    borderRadius: 1,
  },

  instructionItem: { marginBottom: 1.5 },
  instructionTextEn: { fontSize: 8, fontWeight: 700, color: '#334155', lineHeight: 1.1 },
  instructionTextHi: { fontSize: 8, color: '#64748b', lineHeight: 1.1 },

  legendContainer: { marginTop: 1, paddingTop: 1, borderTopWidth: 0.5, borderTopColor: '#cbd5e1' },
  legendRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 1 },
  legendItem: { flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 2 },

  miniBubbleCorrect: {
    width: 8,
    height: 8,
    borderRadius: 4.5,
    backgroundColor: '#0f172a',
    marginRight: 1,
  },
  miniBubbleWrong: {
    width: 8,
    height: 8,
    borderRadius: 4.5,
    borderWidth: 0.5,
    borderColor: '#ef4444',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 1,
  },
  miniBubbleWrongText: { fontSize: 5, color: '#ef4444', fontWeight: 700 },

  legendTextContainer: { flexDirection: 'column' },
  legendTextEn: { fontSize: 6, fontWeight: 700, color: '#334155' },
  legendTextHi: { fontSize: 6, color: '#64748b' },

  seriesBoxTitleContainer: {
    alignItems: 'center',
    marginBottom: 2,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    paddingBottom: 1.5,
    width: '100%',
  },
  seriesBubbleContainer: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    width: '100%',
    marginTop: 2,
  },
  seriesItem: { alignItems: 'center' },
  seriesCircle: {
    width: 13,
    height: 13,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#475569',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ffffff',
    marginBottom: 1,
  },
  seriesLetter: { fontSize: 6.5, fontWeight: 700, color: '#0f172a' },

  metaBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    color: '#ffffff',
    padding: 3,
    borderRadius: 2,
    marginBottom: 3,
    fontSize: 8,
    fontWeight: 700,
  },

  responseGridBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    height: 515,
    backgroundColor: '#fafafa',
    padding: 4,
    borderRadius: 3,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },

  signatureSection: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
    marginBottom: 2,
    paddingTop: 2,
    borderTopWidth: 0.5,
    borderTopColor: '#cbd5e1',
  },
  signatureBox: { width: 150, marginTop: 22, flexDirection: 'column' },
  signatureLine: { height: 10, borderBottomWidth: 1, borderBottomColor: '#0f172a', marginBottom: 1 },
  signatureLabelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  signatureLabelEn: { fontSize: 6, fontWeight: 700, color: '#1e293b' },
  signatureLabelHi: { fontSize: 5.5, color: '#64748b' },

  footer: {
    borderTopWidth: 0.5,
    borderTopColor: '#e2e8f0',
    paddingTop: 2,
    alignItems: 'center',
    fontSize: 7.5,
    color: '#64748b',
    marginTop: 1,
  },
});

function generateSerialNumber(
  organizerName: string,
  examTitle: string,
  sequenceNum: number = 1
): string {
  const orgInitials = organizerName
    .split(/\s+/)
    .map((word) => word.replace(/[^a-zA-Z]/g, '').charAt(0))
    .join('')
    .toUpperCase();

  const examInitials = examTitle
    .split(/\s+/)
    .map((word) => word.replace(/[^a-zA-Z]/g, '').charAt(0))
    .join('')
    .toUpperCase();

  const year = new Date().getFullYear();
  const seq = String(sequenceNum).padStart(4, '0');

  return `${orgInitials}${examInitials}${year}${seq}`;
}

async function resolveBrandingFromLocalDb(
  tenantId: string,
  examRecord: LocalExam | null
): Promise<ResolvedBranding> {
  const examAny = examRecord as unknown as Record<string, any> | null;

  let organizerName =
    String(examAny?.organizerName || examAny?.orgName || '').trim() || DEFAULT_ORGANIZER_NAME;
  let footerText = String(examAny?.footerText || '').trim() || DEFAULT_FOOTER_TEXT;
  let logoSource = String(
    examAny?.logoDataUri || examAny?.logoUrl || examAny?.orgLogoUrl || ''
  ).trim();

  // 1. Primary offline source: tenant-scoped Dexie orgProfile record
  try {
    const profile = await getTenantOrgProfile(tenantId);
    if (profile) {
      if (profile.organizerName?.trim()) organizerName = profile.organizerName.trim();
      if (profile.footerText?.trim()) footerText = profile.footerText.trim();
      const profileLogo = (profile.logoDataUri || profile.logoUrl || '').trim();
      if (profileLogo) logoSource = profileLogo;
    }
  } catch {
    // Fall through to localStorage cache if Dexie is unavailable
  }

  // 2. Fallback: localStorage cache scoped by tenantId
  if (!logoSource && typeof window !== 'undefined') {
    try {
      const savedProfile = window.localStorage.getItem('examvia_org_profile');
      if (savedProfile) {
        const parsed = JSON.parse(savedProfile);
        if (!parsed?.tenantId || parsed.tenantId === tenantId) {
          if (parsed?.organizerName?.trim()) organizerName = parsed.organizerName.trim();
          if (parsed?.footerText?.trim()) footerText = parsed.footerText.trim();
          const cachedLogo = (parsed?.logoDataUri || parsed?.logoUrl || parsed?.logo || '').trim();
          if (cachedLogo) logoSource = cachedLogo;
        }
      }
    } catch {
      // Ignore malformed localStorage payload
    }
  }

  return { organizerName, footerText, logoSource };
}

interface OMRMasterDocumentProps {
  exam: LocalExam;
  examId: string;
  qrDataUrl: string;
  organizerName?: string;
  footerText?: string;
  logoDataUri?: string;
  serialNumber?: string;
}

function OMRMasterDocument({
  exam,
  examId,
  qrDataUrl,
  organizerName = DEFAULT_ORGANIZER_NAME,
  footerText = DEFAULT_FOOTER_TEXT,
  logoDataUri,
  serialNumber,
}: OMRMasterDocumentProps) {
  const totalQuestions = exam.totalQuestions;

  const columnsCount = totalQuestions > 120 ? 5 : totalQuestions > 75 ? 4 : totalQuestions > 30 ? 3 : 2;
  const questionsPerColumn = Math.ceil(totalQuestions / columnsCount);

  const svgColHeight = 507;
  const svgColWidth = Math.floor((565 - columnsCount * 4) / columnsCount);
  const rowStep = svgColHeight / Math.max(1, questionsPerColumn);

  const maxRadiusByRow = (rowStep - 2.2) / 2;
  const maxRadiusByWidth = (svgColWidth - 28) / 10;
  const baseRadius = totalQuestions > 120 ? 4.8 : totalQuestions > 75 ? 5.5 : 6.5;
  const bubbleRadius = Math.max(3.2, Math.min(baseRadius, maxRadiusByRow, maxRadiusByWidth));

  const bubbleGap = Math.max(2.5, Math.min(4.5, (svgColWidth - 24 - bubbleRadius * 8) / 4));
  const labelX = 16;
  const firstBubbleX = labelX + 8 + bubbleRadius;

  const fontSizeNum = Math.min(7.5, Math.max(5.5, bubbleRadius * 1.15));
  const optFontSize = bubbleRadius * 0.9;

  return (
    <Document>
      <Page size="A4" wrap={false} style={pdfStyles.page}>
        <View style={pdfStyles.cornerMarkerRow}>
          <View style={pdfStyles.cornerBox} />
          <View style={pdfStyles.cornerBox} />
        </View>

        <View style={pdfStyles.contentWrapper}>
          <View style={pdfStyles.headerContainer}>
            <View style={pdfStyles.logoBox}>
              {logoDataUri ? (
                <Image src={logoDataUri} style={pdfStyles.logoImage} />
              ) : (
                <Text style={pdfStyles.logoPlaceholderText}>EXAMVIA</Text>
              )}
            </View>

            <View style={pdfStyles.headerCenter}>
              <Text style={pdfStyles.organizerTitle}>{organizerName.toUpperCase()}</Text>
              <Text style={pdfStyles.examTitle}>{exam.examTitle.toUpperCase()}</Text>
            </View>

            <View style={pdfStyles.qrBadgeBox}>
              {qrDataUrl && <Image src={qrDataUrl} style={pdfStyles.qrImage} />}
              <Text style={pdfStyles.secureCodeSubText}>{examId}</Text>
            </View>
          </View>

          <View style={pdfStyles.topSection}>
            <View style={pdfStyles.infoBox}>
              <View style={pdfStyles.serialBadgeRow}>
                <Text style={pdfStyles.serialBadgeLabel}>OMR SHEET S/N:</Text>
                {serialNumber ? (
                  <Text style={pdfStyles.serialBadgeValue}>{serialNumber}</Text>
                ) : (
                  <Text style={pdfStyles.serialBadgeValue}> </Text>
                )}
              </View>
              <Text style={pdfStyles.boxTitle}>CANDIDATE INFORMATION / परीक्षार्थी की जानकारी</Text>

              <View style={pdfStyles.infoRow}>
                <View style={pdfStyles.infoLabelContainer}>
                  <Text style={pdfStyles.infoLabelEn}>Candidate Name:</Text>
                  <Text style={pdfStyles.infoLabelHi}>परीक्षार्थी का नाम:</Text>
                </View>
                <View style={pdfStyles.nameWriteLine} />
              </View>

              <View style={pdfStyles.infoRow}>
                <View style={pdfStyles.infoLabelContainer}>
                  <Text style={pdfStyles.infoLabelEn}>Roll Number:</Text>
                  <Text style={pdfStyles.infoLabelHi}>रोल नंबर:</Text>
                </View>
                <View style={pdfStyles.combContainer}>
                  {Array.from({ length: 7 }).map((_, i) => (
                    <View key={`roll-${i}`} style={pdfStyles.combBox} />
                  ))}
                </View>
              </View>

              <View style={pdfStyles.infoRow}>
                <View style={pdfStyles.infoLabelContainer}>
                  <Text style={pdfStyles.infoLabelEn}>Center Code:</Text>
                  <Text style={pdfStyles.infoLabelHi}>केंद्र कोड:</Text>
                </View>
                <View style={pdfStyles.combContainer}>
                  {Array.from({ length: 4 }).map((_, i) => (
                    <View key={`center-${i}`} style={pdfStyles.combBox} />
                  ))}
                </View>
              </View>

              <View style={pdfStyles.infoRow}>
                <View style={pdfStyles.infoLabelContainer}>
                  <Text style={pdfStyles.infoLabelEn}>Allotted Time:</Text>
                  <Text style={pdfStyles.infoLabelHi}>निर्धारित समय:</Text>
                </View>
                <Text style={pdfStyles.infoValue}>{exam.durationMinutes} Minutes / मिनट</Text>
              </View>
            </View>

            <View style={pdfStyles.instructionBox}>
              <Text style={pdfStyles.boxTitle}>INSTRUCTIONS / निर्देश</Text>

              <View style={pdfStyles.instructionItem}>
                <Text style={pdfStyles.instructionTextEn}>• Use Black/Blue Ballpoint pen only.</Text>
                <Text style={pdfStyles.instructionTextHi}>• केवल काले/नीले बॉलपॉइंट पेन का उपयोग करें।</Text>
              </View>

              <View style={pdfStyles.instructionItem}>
                <Text style={pdfStyles.instructionTextEn}>• Do not fold or make stray marks.</Text>
                <Text style={pdfStyles.instructionTextHi}>• इसे मोड़ें नहीं या कोई अन्य निशान न लगाएं।</Text>
              </View>

              <View style={pdfStyles.legendContainer}>
                <View style={pdfStyles.legendRow}>
                  <View style={pdfStyles.legendItem}>
                    <View style={pdfStyles.miniBubbleCorrect} />
                    <View style={pdfStyles.legendTextContainer}>
                      <Text style={pdfStyles.legendTextEn}>Correct (पूर्ण)</Text>
                      <Text style={pdfStyles.legendTextHi}>सही तरीका</Text>
                    </View>
                  </View>
                  <View style={pdfStyles.legendItem}>
                    <View style={pdfStyles.miniBubbleWrong}>
                      <Text style={pdfStyles.miniBubbleWrongText}>◐</Text>
                    </View>
                    <View style={pdfStyles.legendTextContainer}>
                      <Text style={pdfStyles.legendTextEn}>Half (आधा)</Text>
                      <Text style={pdfStyles.legendTextHi}>गलत तरीका</Text>
                    </View>
                  </View>
                </View>

                <View style={pdfStyles.legendRow}>
                  <View style={pdfStyles.legendItem}>
                    <View style={pdfStyles.miniBubbleWrong}>
                      <Text style={pdfStyles.miniBubbleWrongText}>✕</Text>
                    </View>
                    <View style={pdfStyles.legendTextContainer}>
                      <Text style={pdfStyles.legendTextEn}>Cross (क्रॉस)</Text>
                      <Text style={pdfStyles.legendTextHi}>गलत तरीका</Text>
                    </View>
                  </View>
                  <View style={pdfStyles.legendItem}>
                    <View style={pdfStyles.miniBubbleWrong}>
                      <Text style={pdfStyles.miniBubbleWrongText}>✓</Text>
                    </View>
                    <View style={pdfStyles.legendTextContainer}>
                      <Text style={pdfStyles.legendTextEn}>Tick (टिक)</Text>
                      <Text style={pdfStyles.legendTextHi}>गलत तरीका</Text>
                    </View>
                  </View>
                </View>

                <View style={pdfStyles.legendRow}>
                  <View style={pdfStyles.legendItem}>
                    <View style={pdfStyles.miniBubbleWrong}>
                      <Text style={pdfStyles.miniBubbleWrongText}>⊙</Text>
                    </View>
                    <View style={pdfStyles.legendTextContainer}>
                      <Text style={pdfStyles.legendTextEn}>Dot (बिंदु)</Text>
                      <Text style={pdfStyles.legendTextHi}>गलत तरीका</Text>
                    </View>
                  </View>
                </View>
              </View>
            </View>

            <View style={pdfStyles.seriesBox}>
              <View style={pdfStyles.seriesBoxTitleContainer}>
                <Text style={pdfStyles.boxTitle}>BOOKLET</Text>
                <Text style={{ fontSize: 6, fontWeight: 700, color: '#64748b' }}>पुस्तिका</Text>
              </View>
              <View style={pdfStyles.seriesBubbleContainer}>
                {BOOKLET_SERIES.map((series) => (
                  <View key={series} style={pdfStyles.seriesItem}>
                    <View style={pdfStyles.seriesCircle}>
                      <Text style={pdfStyles.seriesLetter}>{series}</Text>
                    </View>
                  </View>
                ))}
              </View>
            </View>
          </View>

          <View style={pdfStyles.metaBar}>
            <Text style={{ color: '#ffffff', fontWeight: 700 }}>
              QUESTION RESPONSE AREA / प्रश्न उत्तर क्षेत्र
            </Text>
            <Text style={{ color: '#ffffff', fontWeight: 700 }}>SECURE CODE: {examId}</Text>
            <Text style={{ color: '#ffffff', fontWeight: 700 }}>TOTAL Qs: {totalQuestions}</Text>
          </View>

          <View style={pdfStyles.responseGridBox}>
            {Array.from({ length: columnsCount }).map((_, colIdx) => {
              const startQ = colIdx * questionsPerColumn + 1;
              const endQ = Math.min((colIdx + 1) * questionsPerColumn, totalQuestions);
              const rowCount = endQ - startQ + 1;

              return (
                <View key={colIdx} style={{ flex: 1, marginHorizontal: 2, height: '100%' }}>
                  <Svg
                    viewBox={`0 0 ${svgColWidth} ${svgColHeight}`}
                    style={{ width: '100%', height: '100%' }}
                  >
                    {Array.from({ length: rowCount }, (_, index) => {
                      const qNum = startQ + index;
                      const formattedQNum = qNum < 10 ? `0${qNum}` : `${qNum}`;
                      const isGroupBoundary = qNum % 5 === 0 && qNum !== totalQuestions;
                      const cy = index * rowStep + rowStep / 2;
                      const dividerY = (index + 1) * rowStep;

                      return (
                        <React.Fragment key={qNum}>
                          <SvgText
                            x={labelX}
                            y={cy + fontSizeNum * 0.35}
                            textAnchor="end"
                            fill="#1e293b"
                            style={{ fontSize: fontSizeNum, fontWeight: 700 }}
                          >
                            {formattedQNum}
                          </SvgText>

                          {OPTIONS.map((opt, optIdx) => {
                            const cx = firstBubbleX + optIdx * (bubbleRadius * 2 + bubbleGap);
                            return (
                              <React.Fragment key={opt}>
                                <Circle
                                  cx={cx}
                                  cy={cy}
                                  r={bubbleRadius}
                                  stroke="#475569"
                                  strokeWidth={0.9}
                                  fill="#ffffff"
                                />
                                <SvgText
                                  x={cx}
                                  y={cy + optFontSize * 0.35}
                                  textAnchor="middle"
                                  fill="#334155"
                                  style={{ fontSize: optFontSize, fontWeight: 700 }}
                                >
                                  {opt}
                                </SvgText>
                              </React.Fragment>
                            );
                          })}

                          {isGroupBoundary && (
                            <Line
                              x1={2}
                              y1={dividerY}
                              x2={svgColWidth - 2}
                              y2={dividerY}
                              stroke="#cbd5e1"
                              strokeWidth={0.6}
                            />
                          )}
                        </React.Fragment>
                      );
                    })}
                  </Svg>
                </View>
              );
            })}
          </View>
        </View>

        <View style={pdfStyles.cornerMarkerRow}>
          <View style={pdfStyles.cornerBox} />
          <View style={pdfStyles.cornerBox} />
        </View>

        <View style={pdfStyles.signatureSection}>
          <View style={pdfStyles.signatureBox}>
            <View style={pdfStyles.signatureLine} />
            <View style={pdfStyles.signatureLabelRow}>
              <Text style={pdfStyles.signatureLabelEn}>Candidate Signature</Text>
              <Text style={pdfStyles.signatureLabelHi}>परीक्षार्थी के हस्ताक्षर</Text>
            </View>
          </View>
          <View style={pdfStyles.signatureBox}>
            <View style={pdfStyles.signatureLine} />
            <View style={pdfStyles.signatureLabelRow}>
              <Text style={pdfStyles.signatureLabelEn}>Invigilator Signature / Stamp</Text>
              <Text style={pdfStyles.signatureLabelHi}>कक्ष निरीक्षक के हस्ताक्षर / मुहर</Text>
            </View>
          </View>
        </View>

        <View style={pdfStyles.footer}>
          <Text>{footerText}</Text>
        </View>
      </Page>
    </Document>
  );
}

const uiStyles = {
  container: {
    padding: '30px',
    textAlign: 'center' as const,
    fontFamily: 'system-ui, -apple-system, sans-serif',
    maxWidth: '900px',
    margin: '0 auto',
    backgroundColor: '#f8fafc',
    minHeight: '100vh',
  },
  card: {
    backgroundColor: '#ffffff',
    padding: '24px',
    borderRadius: '12px',
    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)',
    border: '1px solid #e2e8f0',
  },
  heading: {
    fontSize: '24px',
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: '8px',
  },
  subHeading: {
    fontSize: '14px',
    color: '#64748b',
    marginBottom: '24px',
  },
  inputGroup: {
    display: 'flex',
    flexDirection: 'column' as const,
    alignItems: 'center',
    gap: '8px',
    marginBottom: '20px',
  },
  label: {
    fontSize: '14px',
    fontWeight: '600',
    color: '#334155',
  },
  input: {
    padding: '8px 12px',
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    fontSize: '16px',
    fontWeight: '600',
    textAlign: 'center' as const,
    width: '120px',
    outline: 'none',
  },
  actionRow: {
    display: 'flex',
    justifyContent: 'center',
    gap: '12px',
    marginBottom: '24px',
  },
  button: {
    backgroundColor: '#0f172a',
    color: '#fff',
    padding: '12px 24px',
    textDecoration: 'none',
    borderRadius: '8px',
    fontWeight: '600',
    fontSize: '14px',
    display: 'inline-flex',
    alignItems: 'center',
    border: 'none',
    cursor: 'pointer',
    boxShadow: '0 2px 4px rgba(15, 23, 42, 0.2)',
    transition: 'background-color 0.2s',
  } as React.CSSProperties,
  buttonDisabled: {
    backgroundColor: '#64748b',
    color: '#fff',
    padding: '12px 24px',
    textDecoration: 'none',
    borderRadius: '8px',
    fontWeight: '600',
    fontSize: '14px',
    display: 'inline-flex',
    alignItems: 'center',
    border: 'none',
    cursor: 'not-allowed',
    boxShadow: 'none',
  } as React.CSSProperties,
  secondaryButton: {
    backgroundColor: '#ffffff',
    color: '#0f172a',
    border: '1px solid #cbd5e1',
    padding: '12px 24px',
    borderRadius: '8px',
    fontWeight: '600',
    fontSize: '14px',
    cursor: 'pointer',
    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.05)',
    transition: 'all 0.2s',
  } as React.CSSProperties,
  progressWrapper: {
    width: '100%',
    maxWidth: '400px',
    margin: '0 auto 20px auto',
    textAlign: 'left' as const,
  },
  progressTrack: {
    width: '100%',
    height: '8px',
    backgroundColor: '#e2e8f0',
    borderRadius: '9999px',
    overflow: 'hidden',
    marginTop: '6px',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#0f172a',
    transition: 'width 0.15s ease-out',
  },
  previewContainer: {
    borderRadius: '8px',
    overflow: 'hidden',
    border: '1px solid #cbd5e1',
    boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)',
  },
  previewLoading: {
    width: '100%',
    height: '700px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: '1px solid #cbd5e1',
    backgroundColor: '#f8fafc',
    color: '#475569',
    fontSize: '14px',
    fontWeight: '600',
    borderRadius: '8px',
  },
};

interface PageProps {
  examId?: string;
  tenantId?: string;
}

export default function OMRTemplateContainer({ examId, tenantId }: PageProps) {
  const [exam, setExam] = useState<LocalExam | null>(null);
  const [loading, setLoading] = useState(true);
  const [showPreview, setShowPreview] = useState(true);
  const [isClient, setIsClient] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [logoDataUri, setLogoDataUri] = useState<string>('');
  const [organizerName, setOrganizerName] = useState<string>(DEFAULT_ORGANIZER_NAME);
  const [footerText, setFooterText] = useState<string>(DEFAULT_FOOTER_TEXT);
  const [omrCount, setOmrCount] = useState<number>(1);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const id = examId || 'EXAM-3530';
  const activeTenantId = getActiveTenantId(tenantId || (exam as any)?.tenantId);

  useEffect(() => {
    setIsClient(true);
    return () => {
      workerRef.current?.terminate();
    };
  }, []);

  useEffect(() => {
    async function fetchExamData() {
      const resolvedTenantId = getActiveTenantId(tenantId);
      try {
        const record = await getTenantExam(resolvedTenantId, id);
        if (record) {
          setExam(record);

          const effectiveTenantId = (record as any).tenantId || resolvedTenantId;
          const branding = await resolveBrandingFromLocalDb(effectiveTenantId, record);
          setOrganizerName(branding.organizerName);
          setFooterText(branding.footerText);
          setLogoDataUri(branding.logoSource);

          const payload = JSON.stringify({
            examId: id,
            tenantId: effectiveTenantId,
            title: record.examTitle,
            questions: record.totalQuestions,
            duration: record.durationMinutes,
            platform: 'Examvia-LYSS',
          });

          const dataUrl = await QRCode.toDataURL(payload, {
            width: 200,
            margin: 1,
            color: {
              dark: '#0f172a',
              light: '#ffffff',
            },
          });
          setQrDataUrl(dataUrl);
        }
      } catch (error) {
        console.error('Failed to load exam details from IndexedDB:', error);
      } finally {
        setLoading(false);
      }
    }
    if (id) fetchExamData();
  }, [id, tenantId]);

  const handleDownloadBatch = async () => {
    if (!exam || !qrDataUrl || isGenerating) return;

    const validCount = Math.min(Math.max(1, omrCount), 2000);
    setIsGenerating(true);
    setProgress({ current: 0, total: validCount });

    try {
      const masterBlob = await pdf(
        <OMRMasterDocument
          exam={exam}
          examId={id}
          qrDataUrl={qrDataUrl}
          organizerName={organizerName}
          footerText={footerText}
          logoDataUri={logoDataUri}
        />
      ).toBlob();

      const masterBuffer = await masterBlob.arrayBuffer();

      workerRef.current?.terminate();
      const worker = new Worker(
        new URL('../workers/omrBatchWorker.ts', import.meta.url),
        { type: 'module' }
      );
      workerRef.current = worker;

      const finalBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
        worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
          const msg = e.data;
          if (msg.type === 'PROGRESS') {
            setProgress({ current: msg.current, total: msg.total });
          } else if (msg.type === 'DONE') {
            resolve(msg.pdfBuffer);
          } else if (msg.type === 'ERROR') {
            reject(new Error(msg.message));
          }
        };

        worker.onerror = (err) => reject(err);

        const request: WorkerRequest = {
          templatePdfBuffer: masterBuffer,
          organizerName,
          examTitle: exam.examTitle,
          sheetCount: validCount,
          tenantId: activeTenantId,
        };

        worker.postMessage(request, [masterBuffer]);
      });

      const finalBlob = new Blob([finalBuffer], { type: 'application/pdf' });
      const url = URL.createObjectURL(finalBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `OMR_Sheets_Batch_${id}_${validCount}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      console.error('Failed to generate OMR PDF batch:', error);
    } finally {
      workerRef.current?.terminate();
      workerRef.current = null;
      setIsGenerating(false);
      setProgress(null);
    }
  };

  if (loading) {
    return (
      <main style={uiStyles.container}>
        <div style={uiStyles.card}>
          <p style={{ color: '#475569', fontSize: '14px', fontWeight: 600 }}>
            Loading Exam Blueprint from Local DB...
          </p>
        </div>
      </main>
    );
  }

  if (!exam) {
    return (
      <main style={uiStyles.container}>
        <div style={uiStyles.card}>
          <h1 style={uiStyles.heading}>Exam Blueprint Not Found</h1>
          <p style={{ color: '#64748b', fontSize: '14px' }}>
            No local exam record found matching ID: {id} for tenant: {activeTenantId}
          </p>
        </div>
      </main>
    );
  }

  const sampleSerial = generateSerialNumber(organizerName, exam.examTitle, 1);
  const progressPercent = progress
    ? Math.round((progress.current / progress.total) * 100)
    : 0;

  return (
    <main style={uiStyles.container}>
      <div style={uiStyles.card}>
        <h1 style={uiStyles.heading}>Exam OMR Verification Portal</h1>
        <p style={uiStyles.subHeading}>
          Secure Template Generation for Exam ID: <strong>{id}</strong>
        </p>

        <div style={uiStyles.inputGroup}>
          <label htmlFor="omr-count" style={uiStyles.label}>
            Number of OMR Sheets to Design / Generate:
          </label>
          <input
            id="omr-count"
            type="number"
            min="1"
            max="2000"
            value={omrCount}
            disabled={isGenerating}
            onChange={(e) => setOmrCount(Math.max(1, parseInt(e.target.value) || 1))}
            style={uiStyles.input}
          />
        </div>

        <div style={uiStyles.actionRow}>
          <button
            onClick={() => setShowPreview(!showPreview)}
            style={uiStyles.secondaryButton}
            disabled={isGenerating}
          >
            {showPreview ? 'Hide Live Preview' : 'Show Live Preview'}
          </button>

          {isClient && qrDataUrl ? (
            <button
              onClick={handleDownloadBatch}
              disabled={isGenerating}
              style={isGenerating ? uiStyles.buttonDisabled : uiStyles.button}
            >
              {isGenerating
                ? `Generating (${progress?.current ?? 0} / ${progress?.total ?? omrCount})...`
                : `Download ${omrCount} OMR Sheet(s) PDF`}
            </button>
          ) : (
            <button disabled style={uiStyles.buttonDisabled}>
              Loading PDF Generator...
            </button>
          )}
        </div>

        {isGenerating && progress && (
          <div style={uiStyles.progressWrapper}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: '12px',
                fontWeight: 600,
                color: '#334155',
              }}
            >
              <span>Building OMR Batch...</span>
              <span>{progressPercent}%</span>
            </div>
            <div style={uiStyles.progressTrack}>
              <div style={{ ...uiStyles.progressFill, width: `${progressPercent}%` }} />
            </div>
          </div>
        )}

        {showPreview && isClient && qrDataUrl && (
          <div style={uiStyles.previewContainer}>
            <PDFViewer style={{ width: '100%', height: '750px', border: 'none' }}>
              <OMRMasterDocument
                exam={exam}
                examId={id}
                qrDataUrl={qrDataUrl}
                organizerName={organizerName}
                footerText={footerText}
                logoDataUri={logoDataUri}
                serialNumber={sampleSerial}
              />
            </PDFViewer>
          </div>
        )}
      </div>
    </main>
  );
}
