import type { StrokePoint } from "./types";

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x1000193;

export function clamp(input: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, input));
}

export function lerp(start: number, end: number, t: number): number {
  return start + (end - start) * t;
}

export function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

export function gaussian(x: number, center: number, sigma: number): number {
  return Math.exp(-((x - center) ** 2) / (2 * sigma * sigma));
}

export function createSeededRandom(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x100000000;
  };
}

export function hashSeed(...parts: readonly (string | number)[]): number {
  let hash = FNV_OFFSET_BASIS;
  for (const part of parts) {
    const text = String(part);
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, FNV_PRIME);
    }
  }
  return hash >>> 0;
}

export function createValueNoise(
  random: () => number,
  tableSize = 256,
): (coord: number) => number {
  const table = new Float32Array(tableSize);
  for (let i = 0; i < tableSize; i += 1) {
    table[i] = random();
  }
  return (coord: number) => {
    const wrapped = ((coord % tableSize) + tableSize) % tableSize;
    const baseIndex = Math.floor(wrapped);
    const frac = wrapped - baseIndex;
    return lerp(
      table[baseIndex],
      table[(baseIndex + 1) % tableSize],
      smoothstep(frac),
    );
  };
}

export function computePathLength(points: readonly StrokePoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += Math.hypot(
      points[i].x - points[i - 1].x,
      points[i].y - points[i - 1].y,
    );
  }
  return total;
}

export function resampleStrokePoints(
  points: readonly StrokePoint[],
  stepSize: number,
): StrokePoint[] {
  if (points.length === 0) return [];
  if (points.length === 1) return [{ ...points[0] }];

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

  const totalLength = cumulative[cumulative.length - 1];
  const segmentCount = Math.max(6, Math.round(totalLength / stepSize));
  const resampled: StrokePoint[] = [];
  let cursor = 0;

  for (let i = 0; i <= segmentCount; i += 1) {
    const targetDist = (totalLength * i) / segmentCount;
    while (
      cursor < cumulative.length - 2 &&
      cumulative[cursor + 1] < targetDist
    ) {
      cursor += 1;
    }
    const span = Math.max(1e-6, cumulative[cursor + 1] - cumulative[cursor]);
    const frac = (targetDist - cumulative[cursor]) / span;
    const prev = points[cursor];
    const next = points[cursor + 1];
    resampled.push({
      x: lerp(prev.x, next.x, frac),
      y: lerp(prev.y, next.y, frac),
      p: lerp(prev.p, next.p, frac),
      v: lerp(prev.v, next.v, frac),
    });
  }

  return resampled;
}

export function findSharpCorners(
  points: readonly StrokePoint[],
  angleThreshold: number,
): number[] {
  const count = points.length;
  const turns = new Array<number>(count).fill(0);

  for (let i = 1; i < count - 1; i += 1) {
    const prevAngle = Math.atan2(
      points[i].y - points[i - 1].y,
      points[i].x - points[i - 1].x,
    );
    let delta =
      Math.atan2(points[i + 1].y - points[i].y, points[i + 1].x - points[i].x) -
      prevAngle;
    while (delta > Math.PI) delta -= 2 * Math.PI;
    while (delta < -Math.PI) delta += 2 * Math.PI;
    turns[i] = delta;
  }

  const smoothed = new Array<number>(count).fill(0);
  for (let i = 0; i < count; i += 1) {
    let sum = 0;
    for (let offset = -2; offset <= 2; offset += 1) {
      sum += Math.abs(turns[clamp(i + offset, 0, count - 1)]);
    }
    smoothed[i] = sum;
  }

  const corners: number[] = [];
  for (let i = 3; i < count - 3; i += 1) {
    const isPeak =
      smoothed[i] >= angleThreshold &&
      smoothed[i] >= smoothed[i - 1] &&
      smoothed[i] >= smoothed[i + 1];
    const isFarEnough =
      corners.length === 0 || i - corners[corners.length - 1] > 5;
    if (isPeak && isFarEnough) {
      corners.push(i);
    }
  }

  return corners;
}

export function computeEndpointTangent(
  points: readonly StrokePoint[],
  atEnd: boolean,
): { readonly x: number; readonly y: number } {
  const offset = Math.max(2, Math.floor(0.1 * points.length));
  const anchor = atEnd ? points[points.length - 1] : points[0];
  const neighbor = atEnd
    ? points[Math.max(0, points.length - 1 - offset)]
    : points[Math.min(points.length - 1, offset)];
  const dx = atEnd ? anchor.x - neighbor.x : neighbor.x - anchor.x;
  const dy = atEnd ? anchor.y - neighbor.y : neighbor.y - anchor.y;
  const mag = Math.hypot(dx, dy) || 1;
  return { x: dx / mag, y: dy / mag };
}

export function applyChaikinSmoothing(
  points: readonly StrokePoint[],
  iterations: number,
): StrokePoint[] {
  let current: StrokePoint[] = points.map((pt) => ({ ...pt }));
  for (let iter = 0; iter < iterations; iter += 1) {
    const nextPoints: StrokePoint[] = [current[0]];
    for (let i = 0; i < current.length - 1; i += 1) {
      const a = current[i];
      const b = current[i + 1];
      nextPoints.push(
        {
          x: lerp(a.x, b.x, 0.25),
          y: lerp(a.y, b.y, 0.25),
          p: lerp(a.p, b.p, 0.25),
          v: lerp(a.v, b.v, 0.25),
        },
        {
          x: lerp(a.x, b.x, 0.75),
          y: lerp(a.y, b.y, 0.75),
          p: lerp(a.p, b.p, 0.75),
          v: lerp(a.v, b.v, 0.75),
        },
      );
    }
    nextPoints.push(current[current.length - 1]);
    current = nextPoints;
  }
  return current;
}
