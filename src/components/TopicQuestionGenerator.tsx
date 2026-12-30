// src/components/TopicQuestionGenerator.tsx
'use client';

import { useState, useMemo } from 'react';
import { Sparkles, Save, RefreshCw, CheckCircle2, AlertCircle } from 'lucide-react';
import { db, getTenantExam } from '@/lib/db';
import { getActiveTenantId } from '@/lib/tenant';
import {
  buildMultiSetExamData,
  type OptionLetter,
  type QuestionItem,
} from '@/utils/examShuffle';

interface TopicQuestionGeneratorProps {
  examId: string;
  tenantId?: string;
  defaultTotalQuestions?: number;
  onSaved?: () => void;
}

const OPTIONS: OptionLetter[] = ['A', 'B', 'C', 'D'];

export default function TopicQuestionGenerator({
  examId,
  tenantId,
  defaultTotalQuestions = 20,
  onSaved,
}: TopicQuestionGeneratorProps) {
  const activeTenantId = useMemo(() => getActiveTenantId(tenantId), [tenantId]);

  const [topic, setTopic] = useState('');
  const [level, setLevel] = useState('Class 10 / Board');
  const [language, setLanguage] = useState<'en' | 'hi' | 'bilingual'>('en');
  const [count, setCount] = useState(defaultTotalQuestions);
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard' | 'mixed'>('mixed');
  const [includeExplanations, setIncludeExplanations] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [generated, setGenerated] = useState<QuestionItem[]>([]);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim()) return;

    setIsGenerating(true);
    setNotice(null);

    try {
      const res = await fetch('/api/exams/generate-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          topic,
          level,
          language,
          count,
          difficulty,
          includeExplanations,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || 'Failed to generate questions.');
      }

      const normalized: QuestionItem[] = Array.isArray(data.questions)
        ? data.questions.map((q: any, idx: number) => {
            const qNum = idx + 1;
            const text = String(q?.questionText ?? q?.question ?? '').trim();
            const ans: OptionLetter = OPTIONS.includes(q?.correctAnswer)
              ? q.correctAnswer
              : 'A';
            const explanation = String(q?.explanation ?? '').replace(/\s+/g, ' ').trim();

            return {
              id: qNum,
              questionNumber: qNum,
              questionText: text,
              question: text,
              options: {
                A: String(q?.options?.A ?? '').trim(),
                B: String(q?.options?.B ?? '').trim(),
                C: String(q?.options?.C ?? '').trim(),
                D: String(q?.options?.D ?? '').trim(),
              },
              correctAnswer: ans,
              ...(explanation ? { explanation } : {}),
            };
          })
        : [];

      setGenerated(normalized);
      setNotice({
        type: 'success',
        message: `Generated ${normalized.length} questions. Review the answers below, then save to exam.`,
      });
    } catch (err: any) {
      setNotice({ type: 'error', message: err?.message || 'Generation failed.' });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleUpdateAnswer = (qNum: number, newAns: OptionLetter) => {
    setGenerated((prev) =>
      prev.map((q) => ((q.questionNumber ?? q.id) === qNum ? { ...q, correctAnswer: newAns } : q))
    );
  };

  const handleSaveToExam = async () => {
    if (generated.length === 0) return;
    setIsSaving(true);
    setNotice(null);

    try {
      const existingExam: any = await getTenantExam(activeTenantId, examId);
      if (!existingExam) {
        throw new Error(
          `Exam ${examId} not found in local IndexedDB for your active coaching workspace.`
        );
      }

      const resolvedTenantId = existingExam.tenantId || activeTenantId;
      const isMultiSet = existingExam.enableSets !== undefined ? existingExam.enableSets : true;
      const payload = buildMultiSetExamData(generated, {
        examId: `${resolvedTenantId}:${examId}`,
        subjects: existingExam.subjects,
        shuffleOptions: isMultiSet,
        deterministic: true,
        avoidSetCollisions: true,
      });

      const answerKeysBySet = {
        A: payload.answerKeys.SET_A,
        B: payload.answerKeys.SET_B,
        C: payload.answerKeys.SET_C,
        D: payload.answerKeys.SET_D,
      };

      await db.exams.put({
        ...existingExam,
        tenantId: resolvedTenantId,
        totalQuestions: generated.length,
        questionPaper: payload.questionPaper,
        answerKey: isMultiSet
          ? {
              ...payload.answerKeys.SET_A,
              A: payload.answerKeys.SET_A,
              B: payload.answerKeys.SET_B,
              C: payload.answerKeys.SET_C,
              D: payload.answerKeys.SET_D,
            }
          : payload.answerKeys.SET_A,
        answerKeys: payload.answerKeys,
        answerKeysBySet,
        allSetsQuestions: payload.allSetsQuestions,
        shuffleStats: payload.shuffleStats,
        syncStatus: 'pending',
      });

      setNotice({
        type: 'success',
        message: `Saved ${generated.length} questions & auto-generated Set A/B/C/D answer keys to Examvia.`,
      });
      onSaved?.();
    } catch (err: any) {
      setNotice({ type: 'error', message: err?.message || 'Failed to save to IndexedDB.' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-lg p-5 sm:p-6 space-y-5">
      <div>
        <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
          <Sparkles size={18} className="text-indigo-600" />
          AI Topic Question &amp; Answer Generator
        </h3>
        <p className="text-xs text-slate-500 mt-1">
          Generate MCQs on any topic, review answers, and automatically build Set A/B/C/D keys for OMR grading.
        </p>
      </div>

      <form onSubmit={handleGenerate} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="sm:col-span-2">
          <label className="block text-[11px] font-black uppercase text-slate-600 mb-1">
            Topic / Chapter
          </label>
          <input
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g. Quadratic Equations, Modern Indian History..."
            required
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-bold bg-slate-50 focus:bg-white outline-none focus:border-indigo-500"
          />
        </div>

        <div>
          <label className="block text-[11px] font-black uppercase text-slate-600 mb-1">
            Exam / Class Level
          </label>
          <input
            type="text"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            placeholder="e.g. Class 10, SSC, NEET"
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-bold bg-slate-50 focus:bg-white outline-none focus:border-indigo-500"
          />
        </div>

        <div>
          <label className="block text-[11px] font-black uppercase text-slate-600 mb-1">
            Language
          </label>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as 'en' | 'hi' | 'bilingual')}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-bold bg-slate-50 focus:bg-white outline-none"
          >
            <option value="en">English</option>
            <option value="hi">Hindi (हिन्दी)</option>
            <option value="bilingual">Bilingual (EN + HI)</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-black uppercase text-slate-600 mb-1">
            Questions Count
          </label>
          <input
            type="number"
            min={5}
            max={100}
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-mono font-bold bg-slate-50 focus:bg-white outline-none"
          />
        </div>

        <div>
          <label className="block text-[11px] font-black uppercase text-slate-600 mb-1">
            Difficulty
          </label>
          <select
            value={difficulty}
            onChange={(e) =>
              setDifficulty(e.target.value as 'easy' | 'medium' | 'hard' | 'mixed')
            }
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-bold bg-slate-50 focus:bg-white outline-none"
          >
            <option value="mixed">Mixed</option>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </select>
        </div>

        <div className="sm:col-span-2 flex flex-wrap items-end gap-3">
          <label className="inline-flex items-center gap-2 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={includeExplanations}
              onChange={(e) => setIncludeExplanations(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>Include explanations</span>
          </label>

          <button
            type="submit"
            disabled={isGenerating}
            className="flex-1 min-w-[160px] inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer"
          >
            {isGenerating ? (
              <>
                <RefreshCw size={14} className="animate-spin" /> Generating...
              </>
            ) : (
              <>
                <Sparkles size={14} /> Generate Questions
              </>
            )}
          </button>
        </div>
      </form>

      {notice && (
        <div
          className={`flex items-center gap-2 px-4 py-3 rounded-xl text-xs font-bold border ${
            notice.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          {notice.type === 'success' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
          <span>{notice.message}</span>
        </div>
      )}

      {generated.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <span className="text-xs font-black text-slate-700 uppercase">
              Preview &amp; Verify ({generated.length} Qs)
            </span>
            <button
              type="button"
              onClick={handleSaveToExam}
              disabled={isSaving}
              className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer"
            >
              <Save size={14} /> {isSaving ? 'Saving...' : 'Save & Generate Sets A–D'}
            </button>
          </div>

          <div className="max-h-[420px] overflow-y-auto space-y-3 pr-1">
            {generated.map((q) => {
              const qNum = q.questionNumber ?? q.id;
              const text = q.questionText ?? q.question ?? '';
              return (
                <div
                  key={qNum}
                  className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2 text-xs"
                >
                  <p className="font-bold text-slate-900">
                    Q{qNum}. {text}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {OPTIONS.map((opt) => {
                      const isCorrect = q.correctAnswer === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => handleUpdateAnswer(qNum, opt)}
                          className={`text-left px-3 py-2 rounded-xl border font-medium transition-colors cursor-pointer ${
                            isCorrect
                              ? 'bg-emerald-50 border-emerald-400 text-emerald-900 font-bold'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-indigo-300'
                          }`}
                        >
                          <span className="font-mono font-black mr-1.5">{opt})</span>
                          {q.options[opt]}
                        </button>
                      );
                    })}
                  </div>
                  {q.explanation && (
                    <p className="text-[11px] text-slate-500 pt-1 line-clamp-1">
                      <strong>Ans ({q.correctAnswer}):</strong> {q.explanation}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
