// src/app/api/exams/generate-questions/route.ts
import { NextRequest, NextResponse } from 'next/server';
import jwt from 'jsonwebtoken';
import {
  normalizeAnswerKeysMap,
  type OptionLetter,
  type QuestionItem,
} from '@/utils/examShuffle';

const OPTION_KEYS: OptionLetter[] = ['A', 'B', 'C', 'D'];

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('FATAL: JWT_SECRET environment variable is missing in production.');
}
const effectiveSecret = JWT_SECRET || 'your-super-secure-jwt-secret-key';

interface AuthJwtPayload {
  userId?: string;
  id?: string | number;
  email?: string;
  role?: string;
  tenantId?: string;
  tenant_id?: string;
}

function verifyTenantRequest(
  req: NextRequest
): { userId: string; tenantId: string; role: string } | null {
  const cookieToken = req.cookies.get('examvia_token')?.value;
  const authHeader = req.headers.get('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
  const token = cookieToken || bearerToken;

  if (!token) return null;

  try {
    const decoded = jwt.verify(token, effectiveSecret) as AuthJwtPayload;
    const resolvedUserId = decoded.userId ?? decoded.id;
    const resolvedTenantId = String(decoded.tenantId ?? decoded.tenant_id ?? '').trim();

    if (
      !resolvedUserId ||
      !resolvedTenantId ||
      !['coordinator', 'admin', 'owner', 'teacher'].includes(String(decoded.role || ''))
    ) {
      return null;
    }

    return {
      userId: String(resolvedUserId),
      tenantId: resolvedTenantId,
      role: String(decoded.role),
    };
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  const authUser = verifyTenantRequest(req);
  if (!authUser) {
    return NextResponse.json(
      { error: 'Unauthorized: Valid coaching tenant session required.' },
      { status: 401 }
    );
  }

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
      tenantId: authUser.tenantId,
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
