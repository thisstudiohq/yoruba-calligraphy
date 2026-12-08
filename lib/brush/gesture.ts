import type { GlyphStrokeData, MedianStroke } from "../yoruba/types";
import {
  applyChaikinSmoothing,
  clamp,
  computeEndpointTangent,
  computePathLength,
  findSharpCorners,
  gaussian,
  lerp,
  resampleStrokePoints,
  smoothstep,
} from "./math";
import type {
  BrushGesture,
  HandStroke,
  InkPool,
  StrokeCapEntry,
  StrokeCapExit,
  StrokePoint,
  StrokeRenderItem,
} from "./types";

const GLYPH_MARGIN_RATIO = 0.08;
const GLYPH_SPAN_RATIO = 0.84;
const COORD_EXTENT = 1000;

interface MutableGesture {
  pts: StrokePoint[];
  entry: StrokeCapEntry;
  exit: StrokeCapExit;
  pools: InkPool[];
  widthF: number;
}

interface StrokeClassification {
  readonly kind: "dot" | "diacritic" | "bar" | "curve" | "stem";
  readonly entry: StrokeCapEntry;
  readonly exit: StrokeCapExit;
  readonly widthF: number;
}

function classifyCanonicalStroke(
  points: readonly StrokePoint[],
  cellSize: number,
  medianStroke: MedianStroke,
): StrokeClassification {
  const pathLength = computePathLength(points);
  const role = medianStroke.role;

  if (role === "dot" || pathLength / cellSize < 0.085) {
    return { kind: "dot", entry: "tapered", exit: "blunt", widthF: 1.2 };
  }
  if (role === "diacritic") {
    return {
      kind: "diacritic",
      entry: "pressed",
      exit: "tapered",
      widthF: 0.85,
    };
  }
  if (role === "bar") {
    return { kind: "bar", entry: "pressed", exit: "blunt", widthF: 0.86 };
  }
  if (role === "curve") {
    return { kind: "curve", entry: "pressed", exit: "tapered", widthF: 0.96 };
  }
  return { kind: "stem", entry: "pressed", exit: "blunt", widthF: 1.0 };
}

function applyPressureAndVelocityProfile(
  points: StrokePoint[],
  kind: StrokeClassification["kind"],
): void {
  const count = points.length;
  for (let i = 0; i < count; i += 1) {
    const progress = count > 1 ? i / (count - 1) : 0;
    let pressure = 1.0;

    if (kind === "dot") {
      pressure = 0.35 + 0.85 * smoothstep(clamp(progress / 0.65, 0, 1));
    } else if (kind === "diacritic") {
      pressure = 1.05 - 0.35 * progress;
    } else if (kind === "curve") {
      pressure = 0.94 + 0.1 * Math.sin(Math.PI * progress);
    } else {
      pressure = 1 - 0.12 * gaussian(progress, 0.5, 0.22);
    }

    points[i].p = pressure;
    points[i].v = 0.55 + 0.45 * Math.sin(Math.PI * progress);
  }
}

function buildHermiteBridge(
  startPt: StrokePoint,
  startTan: { readonly x: number; readonly y: number },
  endPt: StrokePoint,
  endTan: { readonly x: number; readonly y: number },
  minPressure: number,
): StrokePoint[] {
  const tangentScale =
    0.45 * Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y);
  const bridge: StrokePoint[] = [];

  for (let step = 1; step < 9; step += 1) {
    const s = step / 9;
    const h00 = 2 * s ** 3 - 3 * s ** 2 + 1;
    const h10 = s ** 3 - 2 * s ** 2 + s;
    const h01 = -2 * s ** 3 + 3 * s ** 2;
    const h11 = s ** 3 - s ** 2;
    bridge.push({
      x:
        h00 * startPt.x +
        h10 * tangentScale * startTan.x +
        h01 * endPt.x +
        h11 * tangentScale * endTan.x,
      y:
        h00 * startPt.y +
        h10 * tangentScale * startTan.y +
        h01 * endPt.y +
        h11 * tangentScale * endTan.y,
      p: minPressure * (0.35 + 0.65 * Math.sin(Math.PI * s)) * 0.4 + 0.04,
      v: 1.5,
    });
  }

  return bridge;
}

function addCursiveEntryExitFlicks(
  gestures: MutableGesture[],
  cellSize: number,
  formality: number,
): void {
  const looseness = (0.7 - formality) / 0.7;

  for (let i = 0; i < gestures.length; i += 1) {
    const current = gestures[i];
    const next = gestures[i + 1];

    if (next) {
      const endPt = current.pts[current.pts.length - 1];
      const nextStart = next.pts[0];
      const deltaX = nextStart.x - endPt.x;
      const deltaY = nextStart.y - endPt.y;
      const dist = Math.hypot(deltaX, deltaY) || 1;
      const outTan = computeEndpointTangent(current.pts, true);
      const alignment = (outTan.x * deltaX + outTan.y * deltaY) / dist;
      const dirX = lerp(outTan.x, deltaX / dist, 0.6);
      const dirY = lerp(outTan.y, deltaY / dist, 0.6);
      const dirMag = Math.hypot(dirX, dirY) || 1;
      const tailLen =
        Math.min(
          0.5 * dist,
          0.09 * cellSize * looseness,
          0.6 * computePathLength(current.pts),
        ) *
        (0.3 + 0.7 * clamp(alignment, 0, 1));

      if (tailLen > 0.015 * cellSize) {
        for (let step = 1; step <= 5; step += 1) {
          const frac = step / 5;
          current.pts.push({
            x: endPt.x + (dirX / dirMag) * tailLen * frac,
            y: endPt.y + (dirY / dirMag) * tailLen * frac,
            p: lerp(0.5 * endPt.p, 0.03, smoothstep(frac)),
            v: 1.4,
          });
        }
        current.exit = "tapered";
      }
    }

    if (i > 0 && formality < 0.55) {
      const prevEnd = gestures[i - 1].pts[gestures[i - 1].pts.length - 1];
      const startPt = current.pts[0];
      const deltaX = startPt.x - prevEnd.x;
      const deltaY = startPt.y - prevEnd.y;
      const dist = Math.hypot(deltaX, deltaY) || 1;
      const inTan = computeEndpointTangent(current.pts, false);
      const leadLen =
        -(inTan.x * deltaX + inTan.y * deltaY) / dist < 0
          ? 0
          : Math.min(0.3 * dist, 0.06 * cellSize * ((0.55 - formality) / 0.55));

      if (leadLen > 0.012 * cellSize) {
        const leadIn: StrokePoint[] = [];
        for (let step = 4; step >= 1; step -= 1) {
          const frac = step / 4;
          leadIn.push({
            x: startPt.x - (deltaX / dist) * leadLen * frac,
            y: startPt.y - (deltaY / dist) * leadLen * frac,
            p: lerp(0.03, 0.5 * startPt.p, smoothstep(1 - frac)),
            v: 1.4,
          });
        }
        current.pts = [...leadIn, ...current.pts];
        current.entry = "tapered";
      }
    }
  }
}

function linkCursiveLigatures(
  gestures: MutableGesture[],
  cellSize: number,
  formality: number,
): MutableGesture[] {
  const maxGap = cellSize * (0.1 + ((0.42 - formality) / 0.42) * 0.4);
  const linked: MutableGesture[] = [];
  let active: MutableGesture | null = null;
  let chainCount = 1;

  for (const gesture of gestures) {
    if (!active) {
      active = gesture;
      chainCount = 1;
      continue;
    }

    const activeEnd = active.pts[active.pts.length - 1];
    const nextStart = gesture.pts[0];
    const dist = Math.hypot(
      nextStart.x - activeEnd.x,
      nextStart.y - activeEnd.y,
    );
    const outTan = computeEndpointTangent(active.pts, true);
    const inTan = computeEndpointTangent(gesture.pts, false);
    const unitX = (nextStart.x - activeEnd.x) / (dist || 1);
    const unitY = (nextStart.y - activeEnd.y) / (dist || 1);
    const forwardAlign = outTan.x * unitX + outTan.y * unitY;
    const backwardAlign = -(inTan.x * unitX + inTan.y * unitY);

    const shouldMerge =
      dist < maxGap * (0.45 + 0.55 * Math.max(0, forwardAlign)) &&
      chainCount < 3 &&
      backwardAlign > -0.5;

    if (shouldMerge) {
      const bridge = buildHermiteBridge(
        activeEnd,
        outTan,
        nextStart,
        inTan,
        Math.min(activeEnd.p, nextStart.p),
      );
      active = {
        pts: [...active.pts, ...bridge, ...gesture.pts],
        entry: active.entry,
        exit: gesture.exit,
        pools: [],
        widthF: (active.widthF + gesture.widthF) / 2,
      };
      chainCount += 1;
    } else {
      linked.push(active);
      active = gesture;
      chainCount = 1;
    }
  }

  if (active) linked.push(active);
  return linked;
}

function addCornerInkPoolsAndExitSpeed(
  gestures: MutableGesture[],
  formality: number,
): void {
  for (const gesture of gestures) {
    const totalLen = computePathLength(gesture.pts);
    const corners = findSharpCorners(gesture.pts, 0.85);
    const cumulative = [0];

    for (let i = 1; i < gesture.pts.length; i += 1) {
      cumulative.push(
        cumulative[i - 1] +
          Math.hypot(
            gesture.pts[i].x - gesture.pts[i - 1].x,
            gesture.pts[i].y - gesture.pts[i - 1].y,
          ),
      );
    }

    for (const cornerIdx of corners) {
      if (gesture.pts[cornerIdx].p < 0.5) continue;
      const cornerPos = cumulative[cornerIdx] / Math.max(1e-6, totalLen);
      gesture.pools.push({ t: cornerPos, k: 0.42 * (0.35 + 0.65 * formality) });

      for (let i = 0; i < gesture.pts.length; i += 1) {
        const pos = cumulative[i] / Math.max(1e-6, totalLen);
        gesture.pts[i].v *= 1 - 0.5 * gaussian(pos, cornerPos, 0.035);
      }
    }

    if (gesture.exit === "tapered") {
      for (let i = 0; i < gesture.pts.length; i += 1) {
        const pos = cumulative[i] / Math.max(1e-6, totalLen);
        if (pos > 0.8) {
          gesture.pts[i].v *= 1 + 0.7 * smoothstep((pos - 0.8) / 0.2);
        }
      }
    }
  }
}

export function buildCanonicalGestures(
  glyph: GlyphStrokeData,
  cellSize: number,
  formality: number,
): BrushGesture[] {
  const clampedFormality = clamp(formality, 0, 1);

  let gestures: MutableGesture[] = glyph.strokes.map((medianStroke) => {
    const mapped: StrokePoint[] = medianStroke.points.map(([x, y]) => ({
      x:
        cellSize * (GLYPH_MARGIN_RATIO + (GLYPH_SPAN_RATIO * x) / COORD_EXTENT),
      y:
        cellSize * (GLYPH_MARGIN_RATIO + (GLYPH_SPAN_RATIO * y) / COORD_EXTENT),
      p: 1,
      v: 1,
    }));

    let pts = resampleStrokePoints(mapped, cellSize / 56);
    const classification = classifyCanonicalStroke(pts, cellSize, medianStroke);
    applyPressureAndVelocityProfile(pts, classification.kind);

    if (clampedFormality < 0.8) {
      const iterations = 1 + Math.floor((0.8 - clampedFormality) * 3.5);
      pts = resampleStrokePoints(
        applyChaikinSmoothing(pts, iterations),
        cellSize / 56,
      );
    }

    return {
      pts,
      entry: classification.entry,
      exit: classification.exit,
      pools: [],
      widthF: classification.widthF,
    };
  });

  if (clampedFormality < 0.7) {
    addCursiveEntryExitFlicks(gestures, cellSize, clampedFormality);
  }
  if (clampedFormality < 0.42) {
    gestures = linkCursiveLigatures(gestures, cellSize, clampedFormality);
  }

  addCornerInkPoolsAndExitSpeed(gestures, clampedFormality);
  return gestures;
}

function hasRealPenPressure(stroke: HandStroke): boolean {
  let hasForce = false;
  for (const pt of stroke) {
    if (pt.f !== undefined) {
      hasForce = true;
      if (pt.f !== 0.5 && pt.f !== 0) return true;
    }
  }
  return (
    hasForce && stroke.some((pt) => pt.f !== undefined && pt.f !== stroke[0].f)
  );
}

interface ResampledHandSample {
  readonly x: number;
  readonly y: number;
  readonly v: number;
  readonly f: number;
}

function resampleHandStroke(
  stroke: HandStroke,
  stepSize: number,
): ResampledHandSample[] {
  const velocities = stroke.map((pt, idx) =>
    idx > 0
      ? Math.hypot(pt.x - stroke[idx - 1].x, pt.y - stroke[idx - 1].y) /
        Math.max(1, pt.t - stroke[idx - 1].t)
      : 0,
  );
  if (velocities.length > 1) velocities[0] = velocities[1];

  const smoothVel = velocities.map(
    (_, idx) =>
      (velocities[Math.max(0, idx - 1)] +
        velocities[idx] +
        velocities[Math.min(velocities.length - 1, idx + 1)]) /
      3,
  );

  const cumulative = [0];
  for (let i = 1; i < stroke.length; i += 1) {
    cumulative.push(
      cumulative[i - 1] +
        Math.hypot(
          stroke[i].x - stroke[i - 1].x,
          stroke[i].y - stroke[i - 1].y,
        ),
    );
  }

  const totalLen = cumulative[cumulative.length - 1];
  const segmentCount = Math.max(6, Math.round(totalLen / stepSize));
  const samples: ResampledHandSample[] = [];
  let cursor = 0;

  for (let i = 0; i <= segmentCount; i += 1) {
    const dist = (totalLen * i) / segmentCount;
    while (cursor < cumulative.length - 2 && cumulative[cursor + 1] < dist) {
      cursor += 1;
    }
    const span = Math.max(1e-6, cumulative[cursor + 1] - cumulative[cursor]);
    const frac = (dist - cumulative[cursor]) / span;
    samples.push({
      x: lerp(stroke[cursor].x, stroke[cursor + 1].x, frac),
      y: lerp(stroke[cursor].y, stroke[cursor + 1].y, frac),
      v: lerp(smoothVel[cursor], smoothVel[cursor + 1], frac),
      f: lerp(stroke[cursor].f ?? 0.5, stroke[cursor + 1].f ?? 0.5, frac),
    });
  }

  return samples;
}

export function convertHandStrokeToGesture(
  stroke: HandStroke,
  cellSize: number,
  speedDial: number,
  usePenPressure = false,
): StrokeRenderItem {
  const maxSpread = stroke.reduce(
    (best, pt) =>
      Math.max(best, Math.hypot(pt.x - stroke[0].x, pt.y - stroke[0].y)),
    0,
  );

  const normalizedStroke: HandStroke =
    stroke.length < 3 || maxSpread < 0.012 * cellSize
      ? [
          { x: stroke[0].x - 2, y: stroke[0].y - 3, t: 0 },
          { x: stroke[0].x + 1, y: stroke[0].y + 1, t: 40 },
          { x: stroke[0].x + 3, y: stroke[0].y + 5, t: 80 },
        ]
      : stroke;

  const samples = resampleHandStroke(normalizedStroke, cellSize / 56);
  const count = samples.length;
  const sortedVel = samples.map((sample) => sample.v).sort((a, b) => a - b);
  const refVel = Math.max(0.05, sortedVel[Math.floor(0.75 * sortedVel.length)]);
  const meanVel = Math.max(
    0.02,
    sortedVel.reduce((sum, vel) => sum + vel, 0) / sortedVel.length,
  );
  const hasPressure = usePenPressure && hasRealPenPressure(normalizedStroke);

  const pts: StrokePoint[] = samples.map((sample) => {
    const normalizedVel = clamp(sample.v / refVel, 0, 1.4) / 1.4;
    return {
      x: sample.x,
      y: sample.y,
      p: hasPressure
        ? clamp(sample.f, 0.1, 1)
        : clamp(1.15 - 0.85 * normalizedVel, 0.28, 1.15),
      v: 0.45 + 0.9 * normalizedVel,
    };
  });

  for (let i = 1; i < count - 1; i += 1) {
    pts[i].p = (pts[i - 1].p + pts[i].p + pts[i + 1].p) / 3;
  }

  const headSlice = Math.min(4, count);
  const startVel =
    samples.slice(0, headSlice).reduce((sum, sample) => sum + sample.v, 0) /
    headSlice;
  const endVel =
    samples.slice(-headSlice).reduce((sum, sample) => sum + sample.v, 0) /
    headSlice;

  const pools: InkPool[] = [];
  for (let i = 3; i < count - 3; i += 1) {
    const isSlowDip =
      samples[i].v < 0.4 * meanVel &&
      samples[i].v <= samples[i - 1].v &&
      samples[i].v <= samples[i + 1].v;
    const isSpaced =
      pools.length === 0 || i / count - pools[pools.length - 1].t > 0.12;
    if (isSlowDip && isSpaced) {
      pools.push({ t: i / (count - 1), k: 0.35 });
    }
  }

  return {
    gesture: {
      pts,
      entry: startVel < 0.55 * meanVel ? "pressed" : "tapered",
      exit: endVel > 0.85 * meanVel ? "tapered" : "blunt",
      pools,
      widthF: 1,
    },
    speed: clamp(0.5 * speedDial + 0.5 * clamp(meanVel / 1.6, 0, 1), 0.05, 1),
    ...(hasPressure ? { weight: 0.591 } : {}),
  };
}

export interface MorphPair {
  readonly from: readonly StrokePoint[];
  readonly to: BrushGesture;
  readonly entryFrom: StrokeCapEntry;
  readonly exitFrom: StrokeCapExit;
  readonly poolsFrom: readonly InkPool[];
  readonly speed: number;
}

function resampleToCount(
  points: readonly StrokePoint[],
  targetCount: number,
): StrokePoint[] {
  const cumulative = [0];
  for (let i = 1; i < points.length; i += 1) {
    cumulative.push(
      cumulative[i - 1] +
        Math.hypot(
          points[i].x - points[i - 1].x,
          points[i].y - points[i - 1].y,
        ),
    );
  }
  const totalLen = Math.max(1e-6, cumulative[cumulative.length - 1]);
  const output: StrokePoint[] = [];
  let cursor = 0;

  for (let i = 0; i < targetCount; i += 1) {
    const dist = (totalLen * i) / Math.max(1, targetCount - 1);
    while (cursor < cumulative.length - 2 && cumulative[cursor + 1] < dist) {
      cursor += 1;
    }
    const span = Math.max(1e-6, cumulative[cursor + 1] - cumulative[cursor]);
    const frac = (dist - cumulative[cursor]) / span;
    output.push({
      x: lerp(points[cursor].x, points[cursor + 1].x, frac),
      y: lerp(points[cursor].y, points[cursor + 1].y, frac),
      p: lerp(points[cursor].p, points[cursor + 1].p, frac),
      v: lerp(points[cursor].v, points[cursor + 1].v, frac),
    });
  }

  return output;
}

function orientSourceStroke(
  source: readonly StrokePoint[],
  target: readonly StrokePoint[],
): readonly StrokePoint[] {
  let forwardCost = 0;
  let reverseCost = 0;
  for (let i = 0; i < 8; i += 1) {
    const sIdx = Math.round(((source.length - 1) * i) / 7);
    const tIdx = Math.round(((target.length - 1) * i) / 7);
    const tRevIdx = target.length - 1 - tIdx;
    forwardCost += Math.hypot(
      source[sIdx].x - target[tIdx].x,
      source[sIdx].y - target[tIdx].y,
    );
    reverseCost += Math.hypot(
      source[sIdx].x - target[tRevIdx].x,
      source[sIdx].y - target[tRevIdx].y,
    );
  }
  return reverseCost < forwardCost ? [...source].reverse() : source;
}

export function buildMorphPairs(
  handItems: readonly StrokeRenderItem[],
  canonicalGestures: readonly BrushGesture[],
): MorphPair[] {
  const sourceCount = handItems.length;
  return canonicalGestures.map((targetGesture, idx) => {
    const sourceIndex =
      sourceCount === 1
        ? 0
        : clamp(
            Math.round(
              (idx * (sourceCount - 1)) /
                Math.max(1, canonicalGestures.length - 1),
            ),
            0,
            sourceCount - 1,
          );
    const sourceItem = handItems[sourceIndex];
    const resampled = resampleToCount(
      sourceItem.gesture.pts,
      targetGesture.pts.length,
    );
    return {
      from: orientSourceStroke(resampled, targetGesture.pts),
      to: targetGesture,
      entryFrom: sourceItem.gesture.entry,
      exitFrom: sourceItem.gesture.exit,
      poolsFrom: sourceItem.gesture.pools,
      speed: sourceItem.speed,
    };
  });
}

export function interpolateMorphGesture(
  pair: MorphPair,
  progress: number,
): BrushGesture {
  const passedMidpoint = progress >= 0.5;
  return {
    pts: pair.to.pts.map((targetPt, idx) => ({
      x: lerp(pair.from[idx].x, targetPt.x, progress),
      y: lerp(pair.from[idx].y, targetPt.y, progress),
      p: lerp(pair.from[idx].p, targetPt.p, progress),
      v: pair.from[idx].v,
    })),
    entry: passedMidpoint ? pair.to.entry : pair.entryFrom,
    exit: passedMidpoint ? pair.to.exit : pair.exitFrom,
    pools: passedMidpoint ? pair.to.pools : pair.poolsFrom,
    widthF: lerp(1, pair.to.widthF, progress),
  };
}

export function snapHandToCanonical(
  handItems: readonly StrokeRenderItem[],
  canonicalGestures: readonly BrushGesture[],
): StrokeRenderItem[] {
  return buildMorphPairs(handItems, canonicalGestures).map((pair) => ({
    gesture: interpolateMorphGesture(pair, 1),
    speed: pair.speed,
  }));
}
