// components/omr-scanner/graderAndCanvas.ts
import { getQuestionBubbleGeometry } from './geometryAndWarp';
import {
  OPTIONS,
  type BookletDetectionResult,
  type BookletSetCode,
  type CalculatedOMRResult,
  type CornerKey,
  type DetectedCorners,
  type NormalizedRect,
  type OptionLetter,
  type QuestionResponseResult,
  type QuestionStatus,
} from './types';

export function detectQuestionResponses(
  warpedCanvas: HTMLCanvasElement,
  qCount: number,
  activeGridRoi: NormalizedRect,
  key?: Record<number, OptionLetter>
): QuestionResponseResult[] {
  const ctx = warpedCanvas.getContext('2d')!;
  const W = warpedCanvas.width;
  const H = warpedCanvas.height;

  const fullImgData = ctx.getImageData(0, 0, W, H);
  const data = fullImgData.data;

  const gray = new Uint8Array(W * H);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }

  const allBubbles = getQuestionBubbleGeometry(qCount, W, H, activeGridRoi);
  const byQuestion = new Map<
    number,
    { opt: OptionLetter; cx: number; cy: number; r: number; rowWhitespaceX: number }[]
  >();

  for (const b of allBubbles) {
    if (!byQuestion.has(b.questionNumber)) {
      byQuestion.set(b.questionNumber, []);
    }
    byQuestion.get(b.questionNumber)!.push({
      opt: b.option,
      cx: b.cx,
      cy: b.cy,
      r: b.r,
      rowWhitespaceX: b.rowWhitespaceX,
    });
  }

  const measureDiskFill = (cx: number, cy: number, r: number, inkCutoff: number): number => {
    let darkPixels = 0;
    let totalPixels = 0;
    const rSq = r * r;
    const ix = Math.round(cx);
    const iy = Math.round(cy);

    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= rSq) {
          const px = ix + dx;
          const py = iy + dy;
          if (px >= 0 && px < W && py >= 0 && py < H) {
            totalPixels++;
            if (gray[py * W + px] < inkCutoff) {
              darkPixels++;
            }
          }
        }
      }
    }
    return totalPixels > 0 ? darkPixels / totalPixels : 0;
  };

  const results: QuestionResponseResult[] = [];

  for (let q = 1; q <= qCount; q++) {
    const qBubbles = byQuestion.get(q) || [];
    const ratios: Record<OptionLetter, number> = { A: 0, B: 0, C: 0, D: 0 };

    if (qBubbles.length === 4) {
      let bgSum = 0;
      let bgCount = 0;
      const wsX = Math.max(0, Math.min(W - 1, Math.round(qBubbles[0].rowWhitespaceX)));
      const centerY = Math.round(qBubbles[0].cy);
      const r = qBubbles[0].r;

      for (let dy = -r; dy <= r; dy++) {
        const py = centerY + dy;
        if (py >= 0 && py < H) {
          const lum = gray[py * W + wsX];
          if (lum > 140) {
            bgSum += lum;
            bgCount++;
          }
        }
      }
      const localPaperLum = bgCount > 0 ? bgSum / bgCount : 240;
      const inkCutoff = localPaperLum * 0.74;

      // Subtle jitter (0.25 * r) keeps the tightened disk inside the bubble interior
      const jitterStep = Math.max(1, Math.round(r * 0.25));
      const offsets = [0, -jitterStep, jitterStep];

      for (const b of qBubbles) {
        let bestFill = 0;
        for (const oy of offsets) {
          for (const ox of offsets) {
            const fill = measureDiskFill(b.cx + ox, b.cy + oy, b.r, inkCutoff);
            if (fill > bestFill) bestFill = fill;
          }
        }
        ratios[b.opt] = bestFill;
      }
    }

    const sorted = [...OPTIONS].sort((a, b) => ratios[b] - ratios[a]);
    const topOpt = sorted[0];
    const secondOpt = sorted[1];
    const baselineOpt = sorted[3];

    // Subtract the row's lightest bubble (printed ring noise baseline) from each option
    const baselineFill = ratios[baselineOpt];
    const netTopFill = Math.max(0, ratios[topOpt] - baselineFill);
    const netSecondFill = Math.max(0, ratios[secondOpt] - baselineFill);

    const NET_FILL_THRESHOLD = 0.26;
    const REL_MARGIN_THRESHOLD = 0.11;

    let selectedOption: QuestionStatus = 'BLANK';
    if (
      netTopFill >= NET_FILL_THRESHOLD &&
      netSecondFill >= NET_FILL_THRESHOLD &&
      netTopFill - netSecondFill < REL_MARGIN_THRESHOLD
    ) {
      selectedOption = 'MULTIPLE';
    } else if (
      netTopFill >= NET_FILL_THRESHOLD &&
      netTopFill - netSecondFill >= REL_MARGIN_THRESHOLD
    ) {
      selectedOption = topOpt;
    }

    const correctOption = key?.[q];
    let isCorrect: boolean | undefined = undefined;
    if (correctOption) {
      if (selectedOption === 'MULTIPLE') {
        isCorrect = false;
      } else if (
        selectedOption === 'A' ||
        selectedOption === 'B' ||
        selectedOption === 'C' ||
        selectedOption === 'D'
      ) {
        isCorrect = selectedOption === correctOption;
      }
    }

    results.push({
      questionNumber: q,
      selectedOption,
      fillRatios: ratios,
      correctOption,
      isCorrect,
    });
  }

  return results;
}

export function evaluateOMRResult(params: {
  examId?: string;
  bookletSet: BookletSetCode;
  totalQuestions: number;
  marksPerCorrect: number;
  negativeMarks: number;
  passingMarks: number;
  responses: QuestionResponseResult[];
  answerKey: Record<number, OptionLetter>;
}): { evaluatedResponses: QuestionResponseResult[]; result: CalculatedOMRResult } {
  const {
    examId,
    bookletSet,
    totalQuestions,
    marksPerCorrect,
    negativeMarks,
    passingMarks,
    responses,
    answerKey,
  } = params;

  let attempted = 0;
  let blank = 0;
  let multiple = 0;
  let correct = 0;
  let wrong = 0;

  const evaluatedResponses: QuestionResponseResult[] = responses.map((item) => {
    const correctOption = answerKey[item.questionNumber];
    let isCorrect: boolean | undefined = undefined;

    if (item.selectedOption === 'BLANK') {
      blank++;
    } else if (item.selectedOption === 'MULTIPLE') {
      multiple++;
      if (correctOption) {
        wrong++;
        isCorrect = false;
      }
    } else {
      attempted++;
      if (correctOption) {
        isCorrect = item.selectedOption === correctOption;
        if (isCorrect) correct++;
        else wrong++;
      }
    }

    return {
      ...item,
      correctOption,
      isCorrect,
    };
  });

  const hasKey = Object.keys(answerKey).length > 0;
  const rawScore = hasKey
    ? correct * marksPerCorrect - wrong * negativeMarks
    : attempted * marksPerCorrect;
  const totalScore = Number(rawScore.toFixed(2));
  const maxMarks = Number((totalQuestions * marksPerCorrect).toFixed(2));
  const percentage = maxMarks > 0 ? Number(((totalScore / maxMarks) * 100).toFixed(2)) : 0;
  const passed = totalScore >= passingMarks;

  return {
    evaluatedResponses,
    result: {
      examId,
      bookletSet,
      totalQuestions,
      attempted,
      blank,
      multiple,
      correct,
      wrong,
      marksPerCorrect,
      negativeMarks,
      totalScore,
      maxMarks,
      percentage,
      passingMarks,
      passed,
      responses: evaluatedResponses,
      calculatedAt: new Date().toISOString(),
    },
  };
}

export function drawDetectionOverlay(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  corners: DetectedCorners | null,
  draggingKey: CornerKey | null,
  cornerOrder: { key: CornerKey; label: string }[]
) {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, width, height);

  if (!corners) return;

  const pts = cornerOrder.map((c) => corners[c.key]);

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.strokeStyle = '#10b981';
  ctx.lineWidth = Math.max(3, width * 0.004);
  ctx.stroke();
  ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
  ctx.fill();

  cornerOrder.forEach(({ key, label }) => {
    const pt = corners[key];
    const isDragging = draggingKey === key;
    const baseR = Math.max(16, width * 0.02);
    const r = isDragging ? baseR * 1.35 : baseR;

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r + 5, 0, Math.PI * 2);
    ctx.fillStyle = isDragging ? 'rgba(245, 158, 11, 0.35)' : 'rgba(16, 185, 129, 0.28)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    ctx.fillStyle = isDragging ? '#f59e0b' : '#10b981';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.max(11, baseR * 0.78)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, pt.x, pt.y);
  });
}

export function drawWarpedAnnotations(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  roi: NormalizedRect,
  activeGridRoi: NormalizedRect,
  bResult: BookletDetectionResult | null,
  bOverride: OptionLetter | null,
  responses: QuestionResponseResult[],
  qCount: number,
  renderBubbles: boolean,
  revealGrading: boolean
) {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, width, height);

  // 1. Booklet ROI Box
  const rx = roi.x * width;
  const ry = roi.y * height;
  const rw = roi.w * width;
  const rh = roi.h * height;

  ctx.strokeStyle = '#0284c7';
  ctx.lineWidth = 3;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(rx, ry, rw, rh);
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(2, 132, 199, 0.08)';
  ctx.fillRect(rx, ry, rw, rh);

  ctx.fillStyle = '#0284c7';
  ctx.fillRect(rx, ry - 22, rw, 22);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const activeSet = bOverride ?? bResult?.detectedSet ?? '?';
  ctx.fillText(`BOOKLET [${activeSet}]`, rx + rw / 2, ry - 11);

  const centerRatioY = bResult?.detectedCenterYNorm ?? 0.54;
  const bubbleCenterY = ry + rh * centerRatioY;
  const bubbleRadius = Math.max(6, rw * 0.062);

  OPTIONS.forEach((opt, idx) => {
    const cx = rx + ((2 * idx + 1) / 8) * rw;
    const isSelected = activeSet === opt;

    ctx.beginPath();
    ctx.arc(cx, bubbleCenterY, bubbleRadius + 2, 0, Math.PI * 2);
    ctx.strokeStyle = isSelected ? '#10b981' : '#f59e0b';
    ctx.lineWidth = isSelected ? 3.5 : 2;
    ctx.stroke();

    if (isSelected) {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.28)';
      ctx.fill();
    }
  });

  // 2. Response Grid ROI Frame + Bottom-Right Resize Handle
  const gx = activeGridRoi.x * width;
  const gy = activeGridRoi.y * height;
  const gw = activeGridRoi.w * width;
  const gh = activeGridRoi.h * height;

  ctx.strokeStyle = 'rgba(99, 102, 241, 0.75)';
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(gx, gy, gw, gh);
  ctx.setLineDash([]);

  ctx.fillStyle = 'rgba(79, 70, 229, 0.9)';
  ctx.fillRect(gx, gy - 18, 125, 18);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 10px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('GRID ROI (DRAG)', gx + 62, gy - 9);

  const handleSize = 18;
  ctx.fillStyle = '#4f46e5';
  ctx.fillRect(gx + gw - handleSize, gy + gh - handleSize, handleSize, handleSize);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.strokeRect(gx + gw - handleSize, gy + gh - handleSize, handleSize, handleSize);

  // 3. Question Response Bubble Rings
  if (renderBubbles && responses.length > 0) {
    const responseMap = new Map<number, QuestionResponseResult>();
    responses.forEach((r) => responseMap.set(r.questionNumber, r));

    const bubbles = getQuestionBubbleGeometry(qCount, width, height, activeGridRoi);
    for (const b of bubbles) {
      const res = responseMap.get(b.questionNumber);
      if (!res) continue;

      const rowBaselineFill = Math.min(...Object.values(res.fillRatios));
      const isMarkedOption = res.selectedOption === b.option;
      const isMultipleBubble =
        res.selectedOption === 'MULTIPLE' && res.fillRatios[b.option] - rowBaselineFill >= 0.26;
      const isCorrectHint =
        revealGrading && res.correctOption === b.option && res.isCorrect === false;

      if (isMarkedOption) {
        const strokeColor = !revealGrading
          ? '#4f46e5'
          : res.isCorrect === false
          ? '#ef4444'
          : '#10b981';
        const fillColor = !revealGrading
          ? 'rgba(79, 70, 229, 0.28)'
          : res.isCorrect === false
          ? 'rgba(239, 68, 68, 0.32)'
          : 'rgba(16, 185, 129, 0.32)';
        ctx.beginPath();
        ctx.arc(b.cx, b.cy, b.r + 2, 0, Math.PI * 2);
        ctx.fillStyle = fillColor;
        ctx.fill();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 2.5;
        ctx.stroke();
      } else if (isMultipleBubble) {
        ctx.beginPath();
        ctx.arc(b.cx, b.cy, b.r + 2, 0, Math.PI * 2);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      } else if (isCorrectHint) {
        ctx.beginPath();
        ctx.arc(b.cx, b.cy, b.r + 2, 0, Math.PI * 2);
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(b.cx, b.cy, b.r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }
}
