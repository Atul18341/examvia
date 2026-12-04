// components/omr-scanner/ResultMappingSection.tsx
'use client';

import React, { useState, useMemo, useRef, useEffect } from 'react';
import type { CalculatedOMRResult, PresentStudentOption } from './types';

interface ResultMappingSectionProps {
  bottomResultRef: React.RefObject<HTMLDivElement | null>;
  calculatedResult: CalculatedOMRResult | null;
  presentStudents: PresentStudentOption[];
  selectedStudent: PresentStudentOption | null;
  selectedStudentId: string;
  allowRemapExisting: boolean;
  omrSerialNo: string;
  isMappingResult: boolean;
  mapNotice: { type: 'success' | 'error'; message: string } | null;
  onCalculateResult: () => void;
  onChangeAllowRemap: (checked: boolean) => void;
  onSelectStudentId: (id: string) => void;
  onChangeOmrSerialNo: (val: string) => void;
  onMapResultToStudent: () => void;
  onNextScan: () => void;
}

export default function ResultMappingSection({
  bottomResultRef,
  calculatedResult,
  presentStudents,
  selectedStudent,
  selectedStudentId,
  allowRemapExisting,
  omrSerialNo,
  isMappingResult,
  mapNotice,
  onCalculateResult,
  onChangeAllowRemap,
  onSelectStudentId,
  onChangeOmrSerialNo,
  onMapResultToStudent,
  onNextScan,
}: ResultMappingSectionProps) {
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [rollSearchQuery, setRollSearchQuery] = useState('');

  const dropdownContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (
        dropdownContainerRef.current &&
        !dropdownContainerRef.current.contains(e.target as Node)
      ) {
        setIsDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Auto-focus search input whenever dropdown opens
  useEffect(() => {
    if (isDropdownOpen) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [isDropdownOpen]);

  // Sort students in ascending order of Roll No (numeric-aware)
  const sortedStudents = useMemo(() => {
    return [...presentStudents].sort((a, b) =>
      String(a.rollNo).trim().localeCompare(String(b.rollNo).trim(), undefined, {
        numeric: true,
        sensitivity: 'base',
      })
    );
  }, [presentStudents]);

  // Filter sorted list instantaneously by Roll No (or Name) without scrolling
  const filteredStudents = useMemo(() => {
    const query = rollSearchQuery.trim().toLowerCase();
    if (!query) return sortedStudents;
    return sortedStudents.filter(
      (st) =>
        String(st.rollNo).toLowerCase().includes(query) ||
        st.name.toLowerCase().includes(query)
    );
  }, [sortedStudents, rollSearchQuery]);

  // Only show a selected student if `selectedStudentId` is explicitly non-empty
  const activeSelectedStudent = selectedStudentId ? selectedStudent : null;

  const isMapDisabled =
    !activeSelectedStudent ||
    isMappingResult ||
    (Boolean(activeSelectedStudent.omrScanned) && !allowRemapExisting);

  const handleSelectOption = (st: PresentStudentOption, disabled: boolean) => {
    if (disabled) return;
    onSelectStudentId(st.id);
    setIsDropdownOpen(false);
    setRollSearchQuery('');
  };

  return (
    <div ref={bottomResultRef} style={styles.bottomResultSection}>
      <div style={styles.bottomActionBar}>
        <button type="button" onClick={onCalculateResult} style={styles.calculateBtn}>
          🧮 Calculate Result
        </button>
      </div>

      {calculatedResult && (
        <>
          <div
            style={{
              ...styles.scorecardBanner,
              borderColor: calculatedResult.passed ? '#10b981' : '#ef4444',
              backgroundColor: calculatedResult.passed ? '#f0fdf4' : '#fef2f2',
            }}
          >
            <div style={styles.scorecardTop}>
              <div>
                <span style={styles.scorecardEyebrow}>
                  FINAL CALCULATED RESULT
                  {activeSelectedStudent
                    ? ` • ROLL ${activeSelectedStudent.rollNo} (${activeSelectedStudent.name})`
                    : ''}
                </span>
                <h3 style={styles.scorecardMarks}>
                  {calculatedResult.totalScore}{' '}
                  <span style={{ fontSize: '16px', fontWeight: 600 }}>
                    / {calculatedResult.maxMarks} Marks
                  </span>
                </h3>
              </div>

              <div style={{ textAlign: 'right' }}>
                <span
                  style={{
                    ...styles.passFailPill,
                    backgroundColor: calculatedResult.passed ? '#16a34a' : '#dc2626',
                  }}
                >
                  {calculatedResult.passed ? 'PASSED' : 'FAILED'} ({calculatedResult.percentage}%)
                </span>
                <p style={{ fontSize: '11px', color: '#475569', marginTop: '4px', marginBottom: 0 }}>
                  Booklet Set: <strong>{calculatedResult.bookletSet}</strong> • Cutoff:{' '}
                  {calculatedResult.passingMarks}
                </p>
              </div>
            </div>

            <div style={styles.scorecardMetricsRow}>
              <div style={styles.scoreMetricItem}>
                <span style={{ color: '#16a34a', fontWeight: 800, fontSize: '16px' }}>
                  {calculatedResult.correct}
                </span>
                <span style={styles.scoreMetricLbl}>
                  Correct (+{(calculatedResult.correct * calculatedResult.marksPerCorrect).toFixed(2)})
                </span>
              </div>
              <div style={styles.scoreMetricItem}>
                <span style={{ color: '#dc2626', fontWeight: 800, fontSize: '16px' }}>
                  {calculatedResult.wrong}
                </span>
                <span style={styles.scoreMetricLbl}>
                  Wrong (-{(calculatedResult.wrong * calculatedResult.negativeMarks).toFixed(2)})
                </span>
              </div>
              <div style={styles.scoreMetricItem}>
                <span style={{ color: '#64748b', fontWeight: 800, fontSize: '16px' }}>
                  {calculatedResult.blank}
                </span>
                <span style={styles.scoreMetricLbl}>Unattempted</span>
              </div>
              <div style={styles.scoreMetricItem}>
                <span style={{ color: '#d97706', fontWeight: 800, fontSize: '16px' }}>
                  {calculatedResult.multiple}
                </span>
                <span style={styles.scoreMetricLbl}>Multiple</span>
              </div>
            </div>
          </div>

          <div style={styles.studentMapBox}>
            <div style={styles.studentMapTopMeta}>
              <span style={styles.studentMapHeaderNote}>
                Present Students: <strong>{presentStudents.length}</strong>
              </span>
              <label style={styles.remapToggleLabel}>
                <input
                  type="checkbox"
                  checked={allowRemapExisting}
                  onChange={(e) => onChangeAllowRemap(e.target.checked)}
                />
                <span>Allow Re-map</span>
              </label>
            </div>

            <div style={styles.studentMapRow}>
              <div ref={dropdownContainerRef} style={styles.studentSelectGroup}>
                <label htmlFor="present-student-trigger" style={styles.studentMapLabel}>
                  Present Student (Sorted by Roll No):
                </label>

                {/* Dropdown Trigger Button — always defaults to placeholder until user picks a student */}
                <button
                  id="present-student-trigger"
                  type="button"
                  onClick={() => setIsDropdownOpen((prev) => !prev)}
                  style={{
                    ...styles.dropdownTriggerBtn,
                    color: activeSelectedStudent ? '#0f172a' : '#64748b',
                  }}
                  aria-expanded={isDropdownOpen}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {activeSelectedStudent
                      ? `Roll ${activeSelectedStudent.rollNo} — ${activeSelectedStudent.name}${
                          activeSelectedStudent.omrScanned
                            ? ` [Mapped • ${activeSelectedStudent.marksScored ?? 0}/${
                                activeSelectedStudent.maxMarks ?? 0
                              }]`
                            : ''
                        }`
                      : '-- Select Present Student --'}
                  </span>
                  <span style={{ fontSize: '11px', color: '#475569', marginLeft: '8px' }}>
                    {isDropdownOpen ? '▲' : '▼'}
                  </span>
                </button>

                {/* Searchable Dropdown Menu */}
                {isDropdownOpen && (
                  <div style={styles.dropdownMenu}>
                    {/* Sticky Search Box at the Top */}
                    <div style={styles.dropdownSearchHeader}>
                      <input
                        ref={searchInputRef}
                        type="text"
                        value={rollSearchQuery}
                        onChange={(e) => setRollSearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setIsDropdownOpen(false);
                          } else if (e.key === 'Enter' && filteredStudents.length > 0) {
                            e.preventDefault();
                            const firstAvailable = filteredStudents.find(
                              (st) => !st.omrScanned || allowRemapExisting
                            );
                            if (firstAvailable) {
                              handleSelectOption(firstAvailable, false);
                            }
                          }
                        }}
                        placeholder="🔍 Type Roll No or Name to filter..."
                        style={styles.dropdownSearchInput}
                      />
                      {rollSearchQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setRollSearchQuery('');
                            searchInputRef.current?.focus();
                          }}
                          style={styles.clearSearchBtn}
                          title="Clear search"
                        >
                          ✕
                        </button>
                      )}
                    </div>

                    {/* Filtered & Ascending Roll-Sorted Options List */}
                    <div style={styles.dropdownOptionsList}>
                      {selectedStudentId && (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectStudentId('');
                            setIsDropdownOpen(false);
                            setRollSearchQuery('');
                          }}
                          style={styles.dropdownClearOption}
                        >
                          -- Clear Selection --
                        </button>
                      )}

                      {filteredStudents.length === 0 ? (
                        <div style={styles.dropdownEmptyState}>
                          No student found matching &ldquo;{rollSearchQuery}&rdquo;
                        </div>
                      ) : (
                        filteredStudents.map((st) => {
                          const isMapped = Boolean(st.omrScanned);
                          const isOptionDisabled = isMapped && !allowRemapExisting;
                          const isSelected = st.id === selectedStudentId;

                          return (
                            <button
                              key={st.id}
                              type="button"
                              disabled={isOptionDisabled}
                              onClick={() => handleSelectOption(st, isOptionDisabled)}
                              style={{
                                ...styles.dropdownOptionItem,
                                backgroundColor: isSelected
                                  ? '#eef2ff'
                                  : isOptionDisabled
                                  ? '#f8fafc'
                                  : '#ffffff',
                                color: isOptionDisabled ? '#94a3b8' : '#0f172a',
                                cursor: isOptionDisabled ? 'not-allowed' : 'pointer',
                                fontWeight: isSelected ? 800 : 600,
                              }}
                            >
                              <span>
                                <strong style={{ fontFamily: 'monospace' }}>Roll {st.rollNo}</strong> —{' '}
                                {st.name}
                              </span>
                              {isMapped && (
                                <span style={styles.mappedTag}>
                                  Mapped • {st.marksScored ?? 0}/{st.maxMarks ?? 0}
                                </span>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div style={styles.serialFieldGroup}>
                <label htmlFor="omr-serial-input" style={styles.studentMapLabel}>
                  OMR Serial No:
                </label>
                <input
                  id="omr-serial-input"
                  type="text"
                  value={omrSerialNo}
                  onChange={(e) => onChangeOmrSerialNo(e.target.value)}
                  placeholder="e.g. OMR-001"
                  style={styles.serialInputField}
                />
              </div>
            </div>

            <div style={styles.bottomActionBar}>
              <button
                type="button"
                onClick={onMapResultToStudent}
                disabled={isMapDisabled}
                style={{
                  ...styles.mapResultBtn,
                  opacity: isMapDisabled ? 0.55 : 1,
                  cursor: isMapDisabled ? 'not-allowed' : 'pointer',
                }}
              >
                {isMappingResult
                  ? 'Mapping...'
                  : activeSelectedStudent
                  ? `✓ Map Result to Roll ${activeSelectedStudent.rollNo}`
                  : '✓ Map Result to Student'}
              </button>

              <button
                type="button"
                onClick={() => {
                  onSelectStudentId('');
                  setRollSearchQuery('');
                  setIsDropdownOpen(false);
                  onNextScan();
                }}
                style={styles.nextScanBtn}
              >
                ➡️ Next Scan
              </button>
            </div>

            {mapNotice && (
              <p
                style={{
                  ...styles.mapNoticeText,
                  backgroundColor: mapNotice.type === 'success' ? '#dcfce7' : '#fee2e2',
                  color: mapNotice.type === 'success' ? '#166534' : '#991b1b',
                  borderColor: mapNotice.type === 'success' ? '#86efac' : '#fca5a5',
                }}
              >
                {mapNotice.message}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  bottomResultSection: {
    marginTop: '24px',
    paddingTop: '20px',
    borderTop: '1px solid #e2e8f0',
  },
  bottomActionBar: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: '12px',
  },
  calculateBtn: {
    backgroundColor: '#059669',
    color: '#ffffff',
    padding: '13px 24px',
    borderRadius: '10px',
    border: 'none',
    fontWeight: 800,
    fontSize: '14px',
    cursor: 'pointer',
    boxShadow: '0 4px 12px rgba(5, 150, 105, 0.3)',
  },
  mapResultBtn: {
    backgroundColor: '#4f46e5',
    color: '#ffffff',
    padding: '13px 24px',
    borderRadius: '10px',
    border: 'none',
    fontWeight: 800,
    fontSize: '14px',
    boxShadow: '0 4px 12px rgba(79, 70, 229, 0.28)',
  },
  nextScanBtn: {
    backgroundColor: '#0f172a',
    color: '#ffffff',
    padding: '13px 24px',
    borderRadius: '10px',
    border: 'none',
    fontWeight: 800,
    fontSize: '14px',
    cursor: 'pointer',
    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.22)',
  },
  scorecardBanner: {
    border: '2px solid',
    borderRadius: '12px',
    padding: '16px 20px',
    textAlign: 'left',
  },
  scorecardTop: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '12px',
    paddingBottom: '12px',
    borderBottom: '1px solid rgba(15, 23, 42, 0.1)',
  },
  scorecardEyebrow: {
    fontSize: '10px',
    fontWeight: 800,
    letterSpacing: '0.08em',
    color: '#475569',
    display: 'block',
  },
  scorecardMarks: {
    fontSize: '26px',
    fontWeight: 900,
    color: '#0f172a',
    margin: '2px 0 0 0',
  },
  passFailPill: {
    display: 'inline-block',
    color: '#ffffff',
    padding: '5px 14px',
    borderRadius: '9999px',
    fontSize: '13px',
    fontWeight: 800,
    letterSpacing: '0.04em',
  },
  scorecardMetricsRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))',
    gap: '10px',
    paddingTop: '12px',
  },
  scoreMetricItem: {
    backgroundColor: 'rgba(255, 255, 255, 0.8)',
    borderRadius: '8px',
    padding: '8px 10px',
    display: 'flex',
    flexDirection: 'column',
  },
  scoreMetricLbl: {
    fontSize: '11px',
    fontWeight: 600,
    color: '#475569',
    marginTop: '2px',
  },
  studentMapBox: {
    backgroundColor: '#f8fafc',
    border: '1px solid #cbd5e1',
    borderRadius: '12px',
    padding: '16px',
    marginTop: '16px',
    textAlign: 'left',
  },
  studentMapTopMeta: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '8px',
    marginBottom: '12px',
    paddingBottom: '8px',
    borderBottom: '1px solid #e2e8f0',
  },
  studentMapHeaderNote: {
    fontSize: '12px',
    color: '#334155',
  },
  remapToggleLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: '12px',
    fontWeight: 600,
    color: '#475569',
    cursor: 'pointer',
  },
  studentMapRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '12px',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: '14px',
  },
  studentSelectGroup: {
    position: 'relative',
    flex: '1 1 320px',
    display: 'flex',
    flexDirection: 'column',
    gap: '5px',
  },
  serialFieldGroup: {
    flex: '0 1 180px',
    display: 'flex',
    flexDirection: 'column',
    gap: '5px',
  },
  studentMapLabel: {
    fontSize: '12px',
    fontWeight: 700,
    color: '#1e293b',
  },
  dropdownTriggerBtn: {
    width: '100%',
    padding: '10px 12px',
    borderRadius: '8px',
    border: '1px solid #94a3b8',
    backgroundColor: '#ffffff',
    color: '#0f172a',
    fontSize: '13px',
    fontWeight: 700,
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    textAlign: 'left',
  },
  dropdownMenu: {
    position: 'absolute',
    top: '100%',
    left: 0,
    right: 0,
    marginTop: '4px',
    backgroundColor: '#ffffff',
    border: '1px solid #94a3b8',
    borderRadius: '10px',
    boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.18)',
    zIndex: 40,
    overflow: 'hidden',
  },
  dropdownSearchHeader: {
    position: 'sticky',
    top: 0,
    backgroundColor: '#f1f5f9',
    padding: '8px',
    borderBottom: '1px solid #cbd5e1',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
  },
  dropdownSearchInput: {
    width: '100%',
    padding: '8px 10px',
    borderRadius: '6px',
    border: '1px solid #94a3b8',
    backgroundColor: '#ffffff',
    color: '#0f172a',
    fontSize: '13px',
    fontWeight: 600,
    outline: 'none',
    boxSizing: 'border-box',
  },
  clearSearchBtn: {
    padding: '6px 9px',
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    backgroundColor: '#ffffff',
    color: '#475569',
    fontSize: '12px',
    fontWeight: 700,
    cursor: 'pointer',
  },
  dropdownOptionsList: {
    maxHeight: '220px',
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
  },
  dropdownClearOption: {
    padding: '8px 12px',
    border: 'none',
    borderBottom: '1px solid #f1f5f9',
    backgroundColor: '#f8fafc',
    color: '#64748b',
    fontSize: '12px',
    fontWeight: 600,
    textAlign: 'left',
    cursor: 'pointer',
  },
  dropdownOptionItem: {
    padding: '9px 12px',
    border: 'none',
    borderBottom: '1px solid #f1f5f9',
    fontSize: '13px',
    textAlign: 'left',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  },
  mappedTag: {
    fontSize: '11px',
    fontWeight: 700,
    color: '#475569',
    backgroundColor: '#e2e8f0',
    padding: '2px 7px',
    borderRadius: '6px',
    whiteSpace: 'nowrap',
  },
  dropdownEmptyState: {
    padding: '14px 12px',
    fontSize: '12px',
    color: '#64748b',
    textAlign: 'center',
  },
  serialInputField: {
    width: '100%',
    padding: '10px 12px',
    borderRadius: '8px',
    border: '1px solid #94a3b8',
    backgroundColor: '#ffffff',
    color: '#0f172a',
    fontSize: '13px',
    fontFamily: 'monospace',
    fontWeight: 700,
    boxSizing: 'border-box',
  },
  mapNoticeText: {
    marginTop: '12px',
    marginBottom: 0,
    padding: '8px 12px',
    borderRadius: '8px',
    border: '1px solid',
    fontSize: '12px',
    fontWeight: 700,
  },
};