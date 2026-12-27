// utils/examShuffle.ts

export type OptionLetter = 'A' | 'B' | 'C' | 'D';
export type BookletSetLetter = OptionLetter;
export type BookletSetKey = 'SET_A' | 'SET_B' | 'SET_C' | 'SET_D';

export type CorrectAnswerValue =
  | 'Select Correct Option'
  | OptionLetter
  | null
  | undefined;

export interface QuestionItem {
  id: number;
  questionNumber?: number;
  questionText?: string;
  question?: string;
  options: { A: string; B: string; C: string; D: string };
  correctAnswer?: CorrectAnswerValue;
  explanation?: string;
  /** Optional opt-out if an MCQ has "All of the above", "None of the above", or duplicates */
  lockOptions?: boolean;
}

export interface SubjectSection {
  name: string;
  questionsCount: number;
}

export interface BuildMultiSetOptions {
  examId?: string;
  subjects?: SubjectSection[];
  seedOffset?: number;
  /** Shuffle A/B/C/D options for Sets B, C, and D (default: true) */
  shuffleOptions?: boolean;
  /** Use deterministic seeded PRNG per examId + set so reprints match (default: true) */
  deterministic?: boolean;
  /** Avoid identical question ordering to SET_A and prior sets when possible (default: true) */
  avoidSetCollisions?: boolean;
}

export interface SetShuffleTelemetry {
  attempts: number;
  maxAttempts: number;
  hitRetryCap: boolean;
  uniqueOrderAchieved: boolean;
}

export interface MultiSetExamPayload {
  questionPaper: QuestionItem[];
  questions: QuestionItem[];
  answerKey: Record<number, OptionLetter>;
  allSetsQuestions: Record<BookletSetKey, QuestionItem[]>;
  answerKeys: Record<BookletSetKey, Record<number, OptionLetter>>;
  shuffleStats: Record<BookletSetKey, SetShuffleTelemetry>;
}

const OPTION_LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D'];
const BOOKLET_SETS: BookletSetLetter[] = ['A', 'B', 'C', 'D'];

function isOptionLetter(val: unknown): val is OptionLetter {
  return val === 'A' || val === 'B' || val === 'C' || val === 'D';
}

function createSeededRng(seedInput: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seedInput.length; i++) {
    h ^= seedInput.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createRng(seedInput: string, deterministic: boolean): () => number {
  if (!deterministic) {
    return () => Math.random();
  }
  return createSeededRng(seedInput);
}

function fisherYatesShuffle<T>(items: T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function normalizeOptionForLockCheck(raw: string): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[\u0964\u0965.,!?;:'"()[\]{}]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasLockedOptionCopy(
  q: QuestionItem,
  options: Record<OptionLetter, string>
): boolean {
  if (q.lockOptions) return true;

  const normalized = OPTION_LETTERS.map((k) => normalizeOptionForLockCheck(options[k]));

  if (new Set(normalized.filter(Boolean)).size < normalized.length) {
    return true;
  }

  const lockPatterns = [
    /^(all|both)\s+(of\s+)?(the\s+)?(above|options|choices)/i,
    /^none\s+(of\s+)?(the\s+)?(above|options|choices|these)/i,
    /^(a\s*(&|and)\s*b|b\s*(&|and)\s*c|c\s*(&|and)\s*d|a\s*and\s*c|b\s*and\s*d)$/i,
    /^(उपरोक्त\s*सभी|उपर्युक्त\s*सभी|इनमें\s*से\s*कोई\s*नहीं|दोनों\s*a\s*(और|तथा)\s*b)/i,
  ];

  return normalized.some((text) => lockPatterns.some((re) => re.test(text)));
}

function shuffleQuestionChoices(
  question: QuestionItem,
  rng: () => number
): {
  options: Record<OptionLetter, string>;
  correctAnswer: CorrectAnswerValue;
} {
  const clonedOptions: Record<OptionLetter, string> = {
    A: String(question.options?.A ?? ''),
    B: String(question.options?.B ?? ''),
    C: String(question.options?.C ?? ''),
    D: String(question.options?.D ?? ''),
  };

  if (!isOptionLetter(question.correctAnswer) || hasLockedOptionCopy(question, clonedOptions)) {
    return {
      options: clonedOptions,
      correctAnswer: question.correctAnswer ?? null,
    };
  }

  const originalAnswer = question.correctAnswer;
  const entries = OPTION_LETTERS.map((letter) => ({
    originalLetter: letter,
    text: clonedOptions[letter],
  }));

  const shuffledEntries = fisherYatesShuffle(entries, rng);
  const nextOptions = {} as Record<OptionLetter, string>;
  let nextCorrect: OptionLetter = originalAnswer;

  shuffledEntries.forEach((entry, idx) => {
    const newLetter = OPTION_LETTERS[idx];
    nextOptions[newLetter] = entry.text;
    if (entry.originalLetter === originalAnswer) {
      nextCorrect = newLetter;
    }
  });

  return {
    options: nextOptions,
    correctAnswer: nextCorrect,
  };
}

function getQuestionFingerprint(q: QuestionItem): string {
  const text = normalizeOptionForLockCheck(q.questionText ?? q.question ?? '');
  return `${text}|${q.options.A}|${q.options.B}|${q.options.C}|${q.options.D}`;
}

function getSectionPermutationBudget(
  masterQuestions: QuestionItem[],
  subjects: SubjectSection[] | undefined
): number {
  if (masterQuestions.length <= 1) return 1;

  let currentIndex = 0;
  const subjectsList =
    subjects && subjects.length > 0
      ? subjects
      : [{ name: 'General', questionsCount: masterQuestions.length }];

  let totalPermutations = 1;

  const factorialCap = (n: number): number => {
    let acc = 1;
    for (let i = 2; i <= n; i++) {
      acc *= i;
      if (acc >= 24) return 24;
    }
    return acc;
  };

  for (const sub of subjectsList) {
    const count = Math.max(0, Number(sub.questionsCount) || 0);
    const slice = masterQuestions.slice(currentIndex, currentIndex + count);
    currentIndex += slice.length;
    if (slice.length > 1) {
      totalPermutations = Math.min(24, totalPermutations * factorialCap(slice.length));
    }
  }

  if (currentIndex < masterQuestions.length) {
    const tailLen = masterQuestions.length - currentIndex;
    if (tailLen > 1) {
      totalPermutations = Math.min(24, totalPermutations * factorialCap(tailLen));
    }
  }

  return totalPermutations;
}

function partitionAndShuffleSections(
  masterQuestions: QuestionItem[],
  subjects: SubjectSection[] | undefined,
  rng: () => number
): QuestionItem[] {
  if (masterQuestions.length === 0) return [];

  let currentIndex = 0;
  const assembled: QuestionItem[] = [];

  const subjectsList =
    subjects && subjects.length > 0
      ? subjects
      : [{ name: 'General', questionsCount: masterQuestions.length }];

  for (const sub of subjectsList) {
    const count = Math.max(0, Number(sub.questionsCount) || 0);
    const sectionSlice = masterQuestions.slice(currentIndex, currentIndex + count);
    currentIndex += sectionSlice.length;

    const clonedSection = sectionSlice.map((q) => ({
      ...q,
      options: { ...q.options },
    }));

    assembled.push(...fisherYatesShuffle(clonedSection, rng));
  }

  if (currentIndex < masterQuestions.length) {
    const remainingCloned = masterQuestions.slice(currentIndex).map((q) => ({
      ...q,
      options: { ...q.options },
    }));
    assembled.push(...fisherYatesShuffle(remainingCloned, rng));
  }

  return assembled;
}

function orderQuestionsWithCollisionGuard(
  masterQuestions: QuestionItem[],
  subjects: SubjectSection[] | undefined,
  seedBase: string,
  deterministic: boolean,
  avoidSetCollisions: boolean,
  usedSignatures: Set<string>
): { ordered: QuestionItem[]; stats: SetShuffleTelemetry } {
  const permBudget = getSectionPermutationBudget(masterQuestions, subjects);
  const maxAttempts =
    avoidSetCollisions && masterQuestions.length > 1
      ? Math.min(24, Math.max(8, permBudget * 2))
      : 1;

  let candidate: QuestionItem[] = [];
  let attempts = 0;
  let uniqueOrderAchieved = false;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    attempts = attempt + 1;
    const rng = createRng(`${seedBase}:try:${attempt}`, deterministic);
    candidate = partitionAndShuffleSections(masterQuestions, subjects, rng);
    const sig = candidate.map(getQuestionFingerprint).join('||');

    if (!avoidSetCollisions || !usedSignatures.has(sig)) {
      usedSignatures.add(sig);
      uniqueOrderAchieved = true;
      break;
    }
  }

  if (!uniqueOrderAchieved && candidate.length > 0) {
    usedSignatures.add(candidate.map(getQuestionFingerprint).join('||'));
  }

  return {
    ordered: candidate,
    stats: {
      attempts,
      maxAttempts,
      hitRetryCap: avoidSetCollisions && masterQuestions.length > 1 && !uniqueOrderAchieved,
      uniqueOrderAchieved,
    },
  };
}

/**
 * Normalizes and validates answer keys for SET_A..SET_D so Dexie and
 * examviaSyncEngine always share a consistent map structure.
 */
export function normalizeAnswerKeysMap(
  allSetsQuestions: Partial<Record<BookletSetKey, QuestionItem[]>>,
  existingAnswerKeys?: Partial<Record<BookletSetKey, Record<number, string>>>
): Record<BookletSetKey, Record<number, OptionLetter>> {
  const normalized = {} as Record<BookletSetKey, Record<number, OptionLetter>>;

  for (const setLetter of BOOKLET_SETS) {
    const setKey = `SET_${setLetter}` as BookletSetKey;
    const map: Record<number, OptionLetter> = {};
    const questions = allSetsQuestions[setKey] ?? [];
    const fallbackMap = existingAnswerKeys?.[setKey] ?? {};

    questions.forEach((q, idx) => {
      const qNum = q.questionNumber ?? q.id ?? idx + 1;
      if (isOptionLetter(q.correctAnswer)) {
        map[qNum] = q.correctAnswer;
      } else if (isOptionLetter(fallbackMap[qNum])) {
        map[qNum] = fallbackMap[qNum];
      }
    });

    normalized[setKey] = map;
  }

  return normalized;
}

/**
 * Backwards-compatible helper: shuffles question order per subject section
 * and re-indexes sequential IDs/questionNumbers from 1 to N.
 */
export function shuffleExamData(
  masterQuestions: QuestionItem[],
  subjects?: SubjectSection[],
  seedOffset: number = 13,
  options?: {
    seedKey?: string;
    shuffleOptions?: boolean;
    deterministic?: boolean;
  }
): QuestionItem[] {
  const deterministic = options?.deterministic ?? true;
  const rng = createRng(
    `${options?.seedKey ?? 'master'}:${seedOffset}`,
    deterministic
  );

  const ordered = partitionAndShuffleSections(masterQuestions, subjects, rng);

  return ordered.map((q, idx) => {
    const qNum = idx + 1;
    const choiceResult = options?.shuffleOptions
      ? shuffleQuestionChoices(q, rng)
      : {
          options: { ...q.options },
          correctAnswer: q.correctAnswer ?? null,
        };

    const text = q.questionText ?? q.question ?? '';

    return {
      ...q,
      id: qNum,
      questionNumber: qNum,
      questionText: text,
      question: text,
      options: choiceResult.options,
      correctAnswer: choiceResult.correctAnswer,
    };
  });
}

/**
 * Builds Set A, B, C, and D question arrays plus OMR-compatible answer key maps.
 * Set A keeps the master section order; Sets B, C, and D shuffle within sections
 * with pairwise anti-collision across sets and safe A–D choice remapping.
 */
export function buildMultiSetExamData(
  masterQuestions: QuestionItem[],
  config: BuildMultiSetOptions = {}
): MultiSetExamPayload {
  const {
    examId = 'exam',
    subjects,
    seedOffset = 13,
    shuffleOptions = true,
    deterministic = true,
    avoidSetCollisions = true,
  } = config;

  const masterCloned = masterQuestions.map((q) => ({
    ...q,
    options: { ...q.options },
  }));
  const masterSignature = masterCloned.map(getQuestionFingerprint).join('||');
  const usedSignatures = new Set<string>(masterQuestions.length > 0 ? [masterSignature] : []);

  const allSetsQuestions = {} as Record<BookletSetKey, QuestionItem[]>;
  const shuffleStats = {} as Record<BookletSetKey, SetShuffleTelemetry>;

  for (const setLetter of BOOKLET_SETS) {
    const setKey = `SET_${setLetter}` as BookletSetKey;
    const isMasterSet = setLetter === 'A';

    let ordered: QuestionItem[];
    if (isMasterSet) {
      ordered = masterCloned;
      shuffleStats[setKey] = {
        attempts: 1,
        maxAttempts: 1,
        hitRetryCap: false,
        uniqueOrderAchieved: true,
      };
    } else {
      const result = orderQuestionsWithCollisionGuard(
        masterCloned,
        subjects,
        `${examId}:${setLetter}:${seedOffset}`,
        deterministic,
        avoidSetCollisions,
        usedSignatures
      );
      ordered = result.ordered;
      shuffleStats[setKey] = result.stats;
    }

    const choiceRng = createRng(
      `${examId}:${setLetter}:${seedOffset}:choices`,
      deterministic
    );

    const formattedQuestions: QuestionItem[] = ordered.map((q, idx) => {
      const qNum = idx + 1;
      const choiceResult =
        !isMasterSet && shuffleOptions
          ? shuffleQuestionChoices(q, choiceRng)
          : {
              options: { ...q.options },
              correctAnswer: q.correctAnswer ?? null,
            };

      const text = q.questionText ?? q.question ?? '';

      return {
        ...q,
        id: qNum,
        questionNumber: qNum,
        questionText: text,
        question: text,
        options: choiceResult.options,
        correctAnswer: choiceResult.correctAnswer,
      };
    });

    allSetsQuestions[setKey] = formattedQuestions;
  }

  const answerKeys = normalizeAnswerKeysMap(allSetsQuestions);

  return {
    questionPaper: allSetsQuestions.SET_A,
    questions: allSetsQuestions.SET_A,
    answerKey: answerKeys.SET_A,
    allSetsQuestions,
    answerKeys,
    shuffleStats,
  };
}
