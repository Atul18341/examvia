// src/app/api/exams/generate-questions/route.ts
import { NextResponse } from 'next/server';
import {
  normalizeAnswerKeysMap,
  type OptionLetter,
  type QuestionItem,
} from '@/utils/examShuffle';

const OPTION_KEYS: OptionLetter[] = ['A', 'B', 'C', 'D'];

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const topic = String(body?.topic || '').trim();
    const level = String(body?.level || 'General Competitive').trim();
    const includeExplanations = Boolean(body?.includeExplanations);
    const language =
      body?.language === 'hi'
        ? 'Hindi (Devanagari script)'
        : body?.language === 'bilingual'
        ? 'Bilingual (English followed by Hindi in brackets)'
        : 'English';
    const count = Math.min(100, Math.max(5, Number(body?.count) || 20));
    const difficulty = ['easy', 'medium', 'hard', 'mixed'].includes(body?.difficulty)
      ? body.difficulty
      : 'mixed';

    if (!topic) {
      return NextResponse.json({ error: 'Topic is required.' }, { status: 400 });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: 'GEMINI_API_KEY is not configured in environment variables.' },
        { status: 500 }
      );
    }

    const model = process.env.GEMINI_QUESTION_MODEL || 'gemini-3.5-flash-lite';

    const itemProperties: Record<string, any> = {
      questionNumber: { type: 'INTEGER' },
      question: { type: 'STRING' },
      options: {
        type: 'OBJECT',
        properties: {
          A: { type: 'STRING' },
          B: { type: 'STRING' },
          C: { type: 'STRING' },
          D: { type: 'STRING' },
        },
        required: ['A', 'B', 'C', 'D'],
      },
      correctAnswer: { type: 'STRING', enum: ['A', 'B', 'C', 'D'] },
    };

    const requiredFields = ['questionNumber', 'question', 'options', 'correctAnswer'];

    if (includeExplanations) {
      itemProperties.explanation = { type: 'STRING' };
      requiredFields.push('explanation');
    }

    const responseSchema = {
      type: 'OBJECT',
      properties: {
        questions: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: itemProperties,
            required: requiredFields,
          },
        },
      },
      required: ['questions'],
    };

    const promptLines = [
      `Create ${count} unambiguous multiple-choice questions for coaching exams.`,
      `Topic: ${topic}`,
      `Class / Exam Level: ${level}`,
      `Language: ${language}`,
      `Difficulty: ${difficulty}`,
      includeExplanations
        ? 'Ensure each question has exactly one defensible answer in A, B, C, or D and a single-line explanation (max 12 words, no line breaks).'
        : 'Ensure each question has exactly one defensible answer in A, B, C, or D. Do not include explanations.',
    ];

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: promptLines.join('\n') }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema,
          },
        }),
      }
    );

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      return NextResponse.json(
        { error: `Gemini request failed: ${errText.slice(0, 300)}` },
        { status: 502 }
      );
    }

    const data = await geminiRes.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    const parsed = rawText ? JSON.parse(rawText) : null;

    const questions: QuestionItem[] = Array.isArray(parsed?.questions)
      ? parsed.questions.slice(0, count).map((q: any, idx: number) => {
          const qNum = idx + 1;
          const text = String(q?.question ?? q?.questionText ?? '').trim();
          const correctAnswer: OptionLetter = OPTION_KEYS.includes(q?.correctAnswer)
            ? q.correctAnswer
            : 'A';

          const item: QuestionItem = {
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
            correctAnswer,
          };

          if (includeExplanations && q?.explanation) {
            item.explanation = String(q.explanation).replace(/\s+/g, ' ').trim();
          }

          return item;
        })
      : [];

    const normalizedKeys = normalizeAnswerKeysMap({ SET_A: questions });
    const answerKey = normalizedKeys.SET_A;

    return NextResponse.json({
      model,
      includeExplanations,
      questions,
      answerKey,
      answerKeys: { SET_A: answerKey },
      usageMetadata: data?.usageMetadata ?? null,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to generate topic questions.' },
      { status: 500 }
    );
  }
}
