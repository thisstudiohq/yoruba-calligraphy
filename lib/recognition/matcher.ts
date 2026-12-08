import { lerp } from "../brush/math";
import type {
  BoundingBox,
  HandStroke,
  LayoutOrientation,
} from "../brush/types";
import { getAllCaseGlyphs } from "../yoruba/strokes";
import type {
  GlyphStrokeData,
  YorubaCase,
  YorubaLetterId,
} from "../yoruba/types";

export type RawPolyline = readonly (readonly [number, number])[];

export interface RecognitionCandidate {
  readonly letterId: YorubaLetterId;
  readonly letterCase: YorubaCase;
  readonly display: string;
  readonly score: number;
}

interface StrokeMatchPair {
  readonly drawnIdx: number;
  readonly canonIdx: number;
  readonly cost: number;
}

interface StrokeAlignment {
  readonly pairs: readonly StrokeMatchPair[];
  readonly meanCost: number;
  readonly mismatch: number;
}

const SAMPLE_POINTS = 16;
const REVERSE_DIRECTION_PENALTY = 0.12;

export function normalizePolylines(
  polylines: readonly RawPolyline[],
): RawPolyline[] {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const stroke of polylines) {
    for (const [x, y] of stroke) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }

  const invScale = 1 / Math.max(maxX - minX, maxY - minY, 1e-6);
  return polylines.map((stroke) =>
    stroke.map(([x, y]) => [(x - minX) * invScale, (y - minY) * invScale]),
  );
}

function resamplePolyline(stroke: RawPolyline): RawPolyline {
  if (stroke.length === 0) return [];
  if (stroke.length === 1) {
    return Array.from({ length: SAMPLE_POINTS }, () => stroke[0]);
  }

  const cumulative = [0];
  for (let i = 1; i < stroke.length; i += 1) {
    cumulative.push(
      cumulative[i - 1] +
        Math.hypot(
          stroke[i][0] - stroke[i - 1][0],
          stroke[i][1] - stroke[i - 1][1],
        ),
    );
  }

  const totalLen = Math.max(cumulative[cumulative.length - 1], 1e-6);
  const output: [number, number][] = [];
  let cursor = 0;

  for (let i = 0; i < SAMPLE_POINTS; i += 1) {
    const dist = (totalLen * i) / (SAMPLE_POINTS - 1);
    while (cursor < cumulative.length - 2 && cumulative[cursor + 1] < dist) {
      cursor += 1;
    }
    const span = Math.max(1e-6, cumulative[cursor + 1] - cumulative[cursor]);
    const frac = (dist - cumulative[cursor]) / span;
    output.push([
      lerp(stroke[cursor][0], stroke[cursor + 1][0], frac),
      lerp(stroke[cursor][1], stroke[cursor + 1][1], frac),
    ]);
  }

  return output;
}

function computeStrokePairCost(a: RawPolyline, b: RawPolyline): number {
  let forwardSum = 0;
  let reverseSum = 0;
  for (let i = 0; i < SAMPLE_POINTS; i += 1) {
    forwardSum += Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1]);
    reverseSum += Math.hypot(
      a[i][0] - b[SAMPLE_POINTS - 1 - i][0],
      a[i][1] - b[SAMPLE_POINTS - 1 - i][1],
    );
  }
  return Math.min(
    forwardSum / SAMPLE_POINTS,
    reverseSum / SAMPLE_POINTS + REVERSE_DIRECTION_PENALTY,
  );
}

function alignStrokeSets(
  drawn: readonly RawPolyline[],
  canonical: readonly RawPolyline[],
): StrokeAlignment {
  const resampledDrawn = drawn.map(resamplePolyline);
  const resampledCanon = canonical.map(resamplePolyline);
  const allPairs: StrokeMatchPair[] = [];

  for (let d = 0; d < resampledDrawn.length; d += 1) {
    for (let c = 0; c < resampledCanon.length; c += 1) {
      allPairs.push({
        drawnIdx: d,
        canonIdx: c,
        cost: computeStrokePairCost(resampledDrawn[d], resampledCanon[c]),
      });
    }
  }

  allPairs.sort(
    (a, b) =>
      a.cost - b.cost || a.drawnIdx - b.drawnIdx || a.canonIdx - b.canonIdx,
  );

  const usedDrawn = new Set<number>();
  const usedCanon = new Set<number>();
  const chosen: StrokeMatchPair[] = [];

  for (const pair of allPairs) {
    if (usedDrawn.has(pair.drawnIdx) || usedCanon.has(pair.canonIdx)) continue;
    usedDrawn.add(pair.drawnIdx);
    usedCanon.add(pair.canonIdx);
    chosen.push(pair);
  }

  const meanCost =
    chosen.length > 0
      ? chosen.reduce((sum, pair) => sum + pair.cost, 0) / chosen.length
      : 1;
  const mismatch =
    1 - chosen.length / Math.max(drawn.length, canonical.length, 1);

  return { pairs: chosen, meanCost, mismatch };
}

function computeOrderConcordance(alignment: StrokeAlignment): number {
  const canonOrder = [...alignment.pairs]
    .sort((a, b) => a.drawnIdx - b.drawnIdx)
    .map((pair) => pair.canonIdx);
  let inversions = 0;
  for (let i = 0; i < canonOrder.length; i += 1) {
    for (let j = i + 1; j < canonOrder.length; j += 1) {
      if (canonOrder[i] > canonOrder[j]) inversions += 1;
    }
  }
  const maxPairs = (canonOrder.length * (canonOrder.length - 1)) / 2 || 1;
  return 1 - (2 * inversions) / maxPairs;
}

export function scoreStrokeMatch(
  drawn: readonly RawPolyline[],
  canonical: readonly RawPolyline[],
): { readonly score: number; readonly alignment: StrokeAlignment } {
  const alignment = alignStrokeSets(drawn, canonical);
  const concordance = computeOrderConcordance(alignment);
  const score =
    1 - alignment.meanCost - 0.25 * alignment.mismatch + 0.03 * concordance;
  return { score, alignment };
}

export function extractGlyphPolylines(glyph: GlyphStrokeData): RawPolyline[] {
  return glyph.strokes.map((stroke) => stroke.points);
}

export function recognizeYorubaStrokes(
  drawnStrokes: readonly HandStroke[],
  activeCase: YorubaCase,
  limit = 5,
): RecognitionCandidate[] {
  if (drawnStrokes.length === 0) return [];

  const rawDrawn: RawPolyline[] = drawnStrokes.map((stroke) =>
    stroke.map((pt) => [pt.x, pt.y] as const),
  );
  const normalizedDrawn = normalizePolylines(rawDrawn);
  const drawnCount = normalizedDrawn.length;
  const candidates: RecognitionCandidate[] = [];

  for (const glyph of getAllCaseGlyphs(activeCase)) {
    const canonPolylines = extractGlyphPolylines(glyph);
    if (Math.abs(canonPolylines.length - drawnCount) > 1) continue;

    const { score } = scoreStrokeMatch(
      normalizedDrawn,
      normalizePolylines(canonPolylines),
    );
    candidates.push({
      letterId: glyph.letterId,
      letterCase: glyph.letterCase,
      display: glyph.display,
      score,
    });
  }

  candidates.sort(
    (a, b) => b.score - a.score || a.display.localeCompare(b.display),
  );
  return candidates.slice(0, limit);
}

export function detectStrokeOrderDeviations(
  drawnStrokes: readonly HandStroke[],
  glyph: GlyphStrokeData,
): number[] | null {
  if (drawnStrokes.length < 2) return null;

  const rawDrawn: RawPolyline[] = drawnStrokes.map((stroke) =>
    stroke.map((pt) => [pt.x, pt.y] as const),
  );
  const { alignment } = scoreStrokeMatch(
    normalizePolylines(rawDrawn),
    normalizePolylines(extractGlyphPolylines(glyph)),
  );

  const orderedPairs = [...alignment.pairs].sort(
    (a, b) => a.drawnIdx - b.drawnIdx,
  );
  const sequence = orderedPairs.map((pair) => pair.canonIdx);
  if (sequence.length < 2) return null;

  // Longest increasing subsequence identifies strokes written in canonical relative order
  const tails: number[] = [];
  const tailIndices: number[] = [];
  const predecessors = new Array<number>(sequence.length).fill(-1);

  for (let i = 0; i < sequence.length; i += 1) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < sequence[i]) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = sequence[i];
    tailIndices[lo] = i;
    predecessors[i] = lo > 0 ? tailIndices[lo - 1] : -1;
  }

  const inOrder = new Set<number>();
  let cursor = tailIndices[tails.length - 1];
  while (cursor >= 0) {
    inOrder.add(cursor);
    cursor = predecessors[cursor];
  }

  const deviated = orderedPairs
    .filter((_, idx) => !inOrder.has(idx))
    .map((pair) => pair.canonIdx)
    .sort((a, b) => a - b);

  return deviated.length > 0 ? deviated : null;
}

export function computeHandBoundingBox(
  strokes: readonly HandStroke[],
): BoundingBox {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;

  for (const stroke of strokes) {
    for (const pt of stroke) {
      if (pt.x < x0) x0 = pt.x;
      if (pt.y < y0) y0 = pt.y;
      if (pt.x > x1) x1 = pt.x;
      if (pt.y > y1) y1 = pt.y;
    }
  }

  return { x0, y0, x1, y1 };
}

function axisAdvanceMargin(
  pointX: number,
  pointY: number,
  box: BoundingBox,
  cellSize: number,
  axis: LayoutOrientation,
): number {
  const origin = axis === "x" ? box.x0 : box.y0;
  const primarySpan = axis === "x" ? box.x1 - box.x0 : box.y1 - box.y0;
  const crossSpan = axis === "x" ? box.y1 - box.y0 : box.x1 - box.x0;
  const threshold = Math.max(1.3 * primarySpan, crossSpan, 0.13 * cellSize);
  return (axis === "x" ? pointX : pointY) - (origin + threshold);
}

export function detectNewClusterStart(
  pointX: number,
  pointY: number,
  box: BoundingBox,
  cellSize: number,
  lockedAxis: LayoutOrientation | null,
): { readonly isNewCluster: boolean; readonly axis: LayoutOrientation | null } {
  if (lockedAxis) {
    return {
      isNewCluster:
        axisAdvanceMargin(pointX, pointY, box, cellSize, lockedAxis) > 0,
      axis: lockedAxis,
    };
  }
  const marginX = axisAdvanceMargin(pointX, pointY, box, cellSize, "x");
  const marginY = axisAdvanceMargin(pointX, pointY, box, cellSize, "y");
  if (marginX <= 0 && marginY <= 0) {
    return { isNewCluster: false, axis: null };
  }
  return { isNewCluster: true, axis: marginX >= marginY ? "x" : "y" };
}
