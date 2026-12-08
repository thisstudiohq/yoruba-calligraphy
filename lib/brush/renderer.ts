import {
  clamp,
  createSeededRandom,
  createValueNoise,
  hashSeed,
  lerp,
  smoothstep,
} from "./math";
import type {
  BrushDials,
  BrushGesture,
  StrokeCapEntry,
  StrokeCapExit,
  StrokePoint,
} from "./types";

interface SampledRibbonNode {
  x: number;
  y: number;
  s: number;
  t: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  hw: number;
  v: number;
  vn: number;
  ink: number;
  dry: number;
  lightness: number;
}

export interface PaperTextures {
  readonly paperTex: HTMLCanvasElement;
  readonly grainTex: HTMLCanvasElement;
}

let cachedPaperTex: HTMLCanvasElement | null = null;
let cachedGrainTex: HTMLCanvasElement | null = null;

export function getPaperTextures(): PaperTextures {
  if (!cachedPaperTex) {
    cachedPaperTex = document.createElement("canvas");
    cachedPaperTex.width = 192;
    cachedPaperTex.height = 192;
    const ctx = cachedPaperTex.getContext("2d");
    if (ctx) {
      const imageData = ctx.createImageData(192, 192);
      const rand = createSeededRandom(hashSeed("paper"));
      for (let i = 0; i < imageData.data.length; i += 4) {
        const shade =
          242 + 13 * rand() - 6 + (rand() < 0.03 ? -14 * rand() : 0);
        imageData.data[i] = shade;
        imageData.data[i + 1] = shade - 2;
        imageData.data[i + 2] = shade - 7;
        imageData.data[i + 3] = 255;
      }
      ctx.putImageData(imageData, 0, 0);
    }
  }

  if (!cachedGrainTex) {
    cachedGrainTex = document.createElement("canvas");
    cachedGrainTex.width = 160;
    cachedGrainTex.height = 160;
    const ctx = cachedGrainTex.getContext("2d");
    if (ctx) {
      const rand = createSeededRandom(hashSeed("grain"));
      ctx.fillStyle = "#000";
      for (let i = 0; i < 2600; i += 1) {
        const x = 160 * rand();
        const y = 160 * rand();
        const speckSize = 0.4 + 1.7 * rand();
        ctx.globalAlpha = 0.25 + 0.75 * rand();
        ctx.fillRect(x, y, speckSize, speckSize * (0.5 + rand()));
      }
      ctx.globalAlpha = 1;
    }
  }

  return { paperTex: cachedPaperTex, grainTex: cachedGrainTex };
}

function computeCapWidthFactor(
  progress: number,
  entry: StrokeCapEntry,
  exit: StrokeCapExit,
  speed: number,
): number {
  let factor = 1;
  if (entry === "tapered") {
    if (progress < 0.13) {
      factor *= Math.max(0.03, smoothstep(progress / 0.13) ** 0.8);
    }
  } else if (progress < 0.15) {
    factor *= 1 + 0.11 * smoothstep(1 - progress / 0.15);
  }

  if (exit === "tapered") {
    const taperSpan = 0.2 + 0.18 * speed;
    if (progress > 1 - taperSpan) {
      const exitFrac = clamp((progress - (1 - taperSpan)) / taperSpan, 0, 1);
      factor *= Math.max(0.015, (1 - exitFrac) ** (1.5 + 1.3 * speed));
    }
  } else if (progress > 0.9) {
    factor *= 1 + 0.09 * smoothstep((progress - 0.9) / 0.1);
  }

  return factor;
}

function interpolateCatmullRom(points: readonly StrokePoint[]): StrokePoint[] {
  const dense: StrokePoint[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    for (let step = 0; step < 6; step += 1) {
      const t = step / 6;
      const t2 = t * t;
      const t3 = t2 * t;
      dense.push({
        x:
          0.5 *
          (2 * p1.x +
            (-p0.x + p2.x) * t +
            (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
            (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y:
          0.5 *
          (2 * p1.y +
            (-p0.y + p2.y) * t +
            (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
            (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
        p: lerp(p1.p, p2.p, t),
        v: lerp(p1.v, p2.v, t),
      });
    }
  }
  const last = points[points.length - 1];
  dense.push({ x: last.x, y: last.y, p: last.p, v: last.v });
  return dense;
}

function paintEndCap(
  ctx: CanvasRenderingContext2D,
  node: SampledRibbonNode,
  radiusScale: number,
  forwardShift: number,
): void {
  const adjustedScale =
    radiusScale * clamp(1.18 - 0.5 * clamp(node.dry, 0, 1.3), 0.45, 1);
  const tone = Math.round(255 * node.lightness);
  ctx.fillStyle = `rgb(${tone + 5},${tone + 2},${tone})`;
  ctx.beginPath();
  ctx.arc(
    node.x + node.tx * forwardShift,
    node.y + node.ty * forwardShift,
    node.hw * adjustedScale,
    0,
    Math.PI * 2,
  );
  ctx.fill();
}

export interface RenderStrokeParams {
  readonly ctx: CanvasRenderingContext2D;
  readonly gesture: BrushGesture;
  readonly dials: Pick<BrushDials, "weight" | "wetness" | "speed">;
  readonly strokeSeed: number;
  readonly baseHalfWidth: number;
  readonly initialInk: number;
  readonly reservoirSpan: number;
}

export function renderBrushStroke(params: RenderStrokeParams): number {
  const {
    ctx,
    gesture,
    dials,
    strokeSeed,
    baseHalfWidth,
    initialInk,
    reservoirSpan,
  } = params;

  if (gesture.pts.length < 2) return initialInk;

  const { weight, wetness, speed } = dials;
  const strokeRand = createSeededRandom(hashSeed(strokeSeed, "stroke"));
  const edgeLeftNoise = createValueNoise(
    createSeededRandom(hashSeed(strokeSeed, "eL")),
  );
  const edgeRightNoise = createValueNoise(
    createSeededRandom(hashSeed(strokeSeed, "eR")),
  );
  const toneNoise = createValueNoise(
    createSeededRandom(hashSeed(strokeSeed, "tone")),
  );
  const dryNoise = createValueNoise(
    createSeededRandom(hashSeed(strokeSeed, "dry")),
  );
  const jitterNoise = createValueNoise(
    createSeededRandom(hashSeed(strokeSeed, "jit")),
  );

  const scaledHalfWidth = Math.max(0.6, baseHalfWidth * gesture.widthF);
  const dense = interpolateCatmullRom(gesture.pts);

  const cumulative = [0];
  for (let i = 1; i < dense.length; i += 1) {
    cumulative.push(
      cumulative[i - 1] +
        Math.hypot(dense[i].x - dense[i - 1].x, dense[i].y - dense[i - 1].y),
    );
  }

  const totalLen = cumulative[cumulative.length - 1];
  if (totalLen < 1) return initialInk;

  const sampleCount = Math.max(16, Math.round(totalLen / 1.5));
  const nodes: SampledRibbonNode[] = [];
  let cursor = 0;

  for (let i = 0; i <= sampleCount; i += 1) {
    const dist = (totalLen * i) / sampleCount;
    while (cursor < cumulative.length - 2 && cumulative[cursor + 1] < dist) {
      cursor += 1;
    }
    const span = Math.max(1e-6, cumulative[cursor + 1] - cumulative[cursor]);
    const frac = (dist - cumulative[cursor]) / span;
    nodes.push({
      x: lerp(dense[cursor].x, dense[cursor + 1].x, frac),
      y: lerp(dense[cursor].y, dense[cursor + 1].y, frac),
      s: dist,
      t: dist / totalLen,
      tx: 0,
      ty: 0,
      nx: 0,
      ny: 0,
      hw: 0,
      v: lerp(dense[cursor].v, dense[cursor + 1].v, frac) * (0.3 + 1.4 * speed),
      vn: 0,
      ink: 0,
      dry: 0,
      lightness: lerp(dense[cursor].p, dense[cursor + 1].p, frac),
    });
  }

  const nodeCount = nodes.length;
  let minVel = Number.POSITIVE_INFINITY;
  let maxVel = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < nodeCount; i += 1) {
    const prev = nodes[Math.max(0, i - 1)];
    const next = nodes[Math.min(nodeCount - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const mag = Math.hypot(dx, dy) || 1;
    nodes[i].tx = dx / mag;
    nodes[i].ty = dy / mag;
    nodes[i].nx = -dy / mag;
    nodes[i].ny = dx / mag;

    const widthScale =
      clamp(nodes[i].lightness, 0.015, 1.6) *
      computeCapWidthFactor(nodes[i].t, gesture.entry, gesture.exit, speed) *
      (0.35 + 1.1 * weight);
    nodes[i].hw = Math.max(0.35, scaledHalfWidth * widthScale);
    minVel = Math.min(minVel, nodes[i].v);
    maxVel = Math.max(maxVel, nodes[i].v);
  }

  for (let i = 0; i < nodeCount; i += 1) {
    const jitter =
      (jitterNoise(0.045 * nodes[i].s) - 0.5) * 2 * (0.25 + 0.6 * (1 - speed));
    nodes[i].x += nodes[i].nx * jitter;
    nodes[i].y += nodes[i].ny * jitter;
  }

  let inkLevel = initialInk;
  let drySum = 0;
  const velRange = Math.max(1e-6, maxVel - minVel);
  const lengthFactor = clamp(totalLen / (0.15 * reservoirSpan), 0.35, 1);

  for (let i = 0; i < nodeCount; i += 1) {
    const node = nodes[i];
    const stepLen = i > 0 ? node.s - nodes[i - 1].s : 0;
    inkLevel -=
      (stepLen *
        (1.35 - 1.15 * wetness) *
        (0.55 + 0.85 * speed) *
        (0.5 + (0.5 * node.hw) / scaledHalfWidth)) /
      reservoirSpan;
    node.ink = inkLevel;
    node.dry = clamp(
      1 - inkLevel + 0.22 * (dryNoise(0.03 * node.s) - 0.5),
      0,
      1.3,
    );
    drySum += clamp(node.dry, 0, 1);
    node.vn = (node.v - minVel) / velRange;
    node.lightness = clamp(
      0.09 +
        0.2 * clamp(node.dry, 0, 1) ** 1.2 +
        0.1 * node.vn * lengthFactor +
        0.05 * (toneNoise(0.08 * node.s) - 0.5),
      0.06,
      0.48,
    );
  }

  const meanDryness = drySum / nodeCount;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (wetness > 0.5) {
    for (let i = 0; i < nodeCount; i += 2) {
      const node = nodes[i];
      const haloAlpha =
        (0.035 + (0.085 * (wetness - 0.5)) / 0.5) *
        (1 - node.vn) ** 1.8 *
        (clamp(node.ink, 0, 1.4) / 1.4);
      if (haloAlpha < 0.008 || node.hw < 2) continue;
      const haloRadius = node.hw * (1.06 + 0.16 * wetness);
      const grad = ctx.createRadialGradient(
        node.x,
        node.y,
        0.72 * node.hw,
        node.x,
        node.y,
        haloRadius,
      );
      grad.addColorStop(0, `rgba(66,59,50,${haloAlpha})`);
      grad.addColorStop(1, "rgba(66,59,50,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(node.x, node.y, haloRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  for (let i = 0; i < nodeCount - 1; i += 1) {
    const cur = nodes[i];
    const nxt = nodes[i + 1];
    const roughCur = 0.016 + 0.055 * clamp(cur.dry, 0, 1);
    const roughNxt = 0.016 + 0.055 * clamp(nxt.dry, 0, 1);
    const freqCur = 0.1 + 0.14 * clamp(cur.dry, 0, 1);
    const freqNxt = 0.1 + 0.14 * clamp(nxt.dry, 0, 1);

    const wCurL =
      cur.hw * (1 + roughCur * (edgeLeftNoise(cur.s * freqCur) - 0.5) * 2);
    const wCurR =
      cur.hw * (1 + roughCur * (edgeRightNoise(cur.s * freqCur) - 0.5) * 2);
    const wNxtL =
      nxt.hw * (1 + roughNxt * (edgeLeftNoise(nxt.s * freqNxt) - 0.5) * 2);
    const wNxtR =
      nxt.hw * (1 + roughNxt * (edgeRightNoise(nxt.s * freqNxt) - 0.5) * 2);

    const tone = Math.round(255 * cur.lightness);
    ctx.fillStyle = `rgb(${tone + 5},${tone + 2},${tone})`;
    ctx.beginPath();
    ctx.moveTo(cur.x + cur.nx * wCurL, cur.y + cur.ny * wCurL);
    ctx.lineTo(nxt.x + nxt.nx * wNxtL, nxt.y + nxt.ny * wNxtL);
    ctx.lineTo(nxt.x - nxt.nx * wNxtR, nxt.y - nxt.ny * wNxtR);
    ctx.lineTo(cur.x - cur.nx * wCurR, cur.y - cur.ny * wCurR);
    ctx.closePath();
    ctx.fill();
  }

  if (gesture.entry === "pressed") {
    paintEndCap(ctx, nodes[0], 0.92, -0.06 * nodes[0].hw);
  } else if (nodes[0].hw > 1.2) {
    paintEndCap(ctx, nodes[0], 0.88, 0);
  }

  const lastNode = nodes[nodeCount - 1];
  if (gesture.exit === "blunt") {
    paintEndCap(ctx, lastNode, 0.94, 0.05 * lastNode.hw);
  } else if (lastNode.hw > 1.2) {
    paintEndCap(ctx, lastNode, 0.88, 0);
  }

  const allPools = [...gesture.pools];
  if (gesture.entry === "pressed") allPools.push({ t: 0.03, k: 0.36 });
  if (gesture.exit === "blunt") allPools.push({ t: 0.965, k: 0.45 });

  for (const pool of allPools) {
    const node =
      nodes[clamp(Math.round(pool.t * (nodeCount - 1)), 0, nodeCount - 1)];
    const intensity =
      pool.k * (0.05 + 0.08 * wetness) * clamp(node.ink, 0, 1.2);
    if (intensity < 0.01) continue;

    for (let ring = 0; ring < 3; ring += 1) {
      const radius = node.hw * (1.05 - 0.22 * ring);
      if (radius <= 0) continue;
      const grad = ctx.createRadialGradient(
        node.x,
        node.y,
        0,
        node.x,
        node.y,
        radius,
      );
      grad.addColorStop(0, `rgba(22,18,14,${intensity * (0.5 + 0.25 * ring)})`);
      grad.addColorStop(1, "rgba(22,18,14,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Dry-brush bristle voids via destination-out
  const bristleCount = clamp(Math.round(1.2 * scaledHalfWidth), 8, 26);
  const bristleScale = clamp(scaledHalfWidth / 20, 0.45, 1.2);
  ctx.globalCompositeOperation = "destination-out";

  for (let b = 0; b < bristleCount; b += 1) {
    const lane =
      -1 + (2 * b) / (bristleCount - 1) + (strokeRand() - 0.5) * 0.06;
    const phase = 200 * strokeRand();
    const bristleWidth = (0.5 + 1.9 * strokeRand()) * bristleScale;
    const invGain = 1 / (0.72 + 0.55 * strokeRand());
    const edgeBias = 0.55 + 0.8 * Math.abs(lane);
    const ambientSplit =
      strokeRand() < 0.55
        ? (0.02 + 0.045 * strokeRand()) * (1 - 0.45 * wetness)
        : 0;
    const offsetFactor = 0.92 * lane;

    ctx.lineWidth = bristleWidth;
    for (let i = 0; i < nodeCount - 1; i += 1) {
      const cur = nodes[i];
      const nxt = nodes[i + 1];
      const dryStrength =
        clamp(cur.dry, 0, 1.3) *
        edgeBias *
        invGain *
        (0.72 + 0.55 * dryNoise(0.12 * cur.s + phase));
      let cutAlpha =
        dryStrength > 0.42 ? clamp((dryStrength - 0.42) * 2.3, 0, 0.95) : 0;
      cutAlpha = Math.max(
        cutAlpha,
        ambientSplit * (0.5 + 0.9 * dryNoise(0.05 * cur.s + 1.7 * phase)),
      );
      if (cutAlpha < 0.012) continue;

      ctx.strokeStyle = `rgba(0,0,0,${cutAlpha})`;
      ctx.beginPath();
      ctx.moveTo(
        cur.x + cur.nx * cur.hw * offsetFactor,
        cur.y + cur.ny * cur.hw * offsetFactor,
      );
      ctx.lineTo(
        nxt.x + nxt.nx * nxt.hw * offsetFactor,
        nxt.y + nxt.ny * nxt.hw * offsetFactor,
      );
      ctx.stroke();
    }

    const tailDry =
      clamp(lastNode.dry, 0, 1.3) *
      edgeBias *
      invGain *
      (0.72 + 0.55 * dryNoise(0.12 * lastNode.s + phase));
    if (tailDry > 0.4) {
      ctx.strokeStyle = `rgba(0,0,0,${clamp((tailDry - 0.4) * 2, 0, 0.95)})`;
      ctx.beginPath();
      ctx.moveTo(
        lastNode.x + lastNode.nx * lastNode.hw * offsetFactor,
        lastNode.y + lastNode.ny * lastNode.hw * offsetFactor,
      );
      ctx.lineTo(
        lastNode.x +
          lastNode.tx * lastNode.hw * 1.5 +
          lastNode.nx * lastNode.hw * offsetFactor,
        lastNode.y +
          lastNode.ty * lastNode.hw * 1.5 +
          lastNode.ny * lastNode.hw * offsetFactor,
      );
      ctx.stroke();
    }
  }

  // Paper fiber grain absorption mask
  const { grainTex } = getPaperTextures();
  const grainPattern = ctx.createPattern(grainTex, "repeat");
  if (grainPattern) {
    ctx.globalAlpha = 0.05 + 0.24 * clamp(meanDryness, 0, 1);
    ctx.fillStyle = grainPattern;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const node of nodes) {
      if (node.x < minX) minX = node.x;
      if (node.y < minY) minY = node.y;
      if (node.x > maxX) maxX = node.x;
      if (node.y > maxY) maxY = node.y;
    }
    const pad = 3 * scaledHalfWidth;
    ctx.fillRect(
      minX - pad,
      minY - pad,
      maxX - minX + 2 * pad,
      maxY - minY + 2 * pad,
    );
  }

  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";

  // Flying-white whiskers on fast tapered exits
  if (gesture.exit === "tapered" && speed > 0.35) {
    const whiskerCount = 2 + Math.round(3 * speed * strokeRand() + 2 * speed);
    for (let w = 0; w < whiskerCount; w += 1) {
      const startNode =
        nodes[
          clamp(
            Math.round((0.88 + 0.07 * strokeRand()) * (nodeCount - 1)),
            0,
            Math.max(0, nodeCount - 2),
          )
        ];
      const spreadAngle = (strokeRand() - 0.5) * 0.5;
      const dirX =
        Math.cos(spreadAngle) * lastNode.tx -
        Math.sin(spreadAngle) * lastNode.ty;
      const dirY =
        Math.sin(spreadAngle) * lastNode.tx +
        Math.cos(spreadAngle) * lastNode.ty;
      const len =
        (0.35 + 1.8 * speed) * scaledHalfWidth * (0.5 + 0.8 * strokeRand());
      const bend = (strokeRand() - 0.5) * len * 0.5;
      const alpha =
        (0.12 + 0.3 * strokeRand()) * clamp(startNode.ink + 0.6, 0.2, 1);
      const shade = Math.round(
        255 * clamp(startNode.lightness + 0.08, 0, 0.55),
      );
      ctx.strokeStyle = `rgba(${shade},${shade},${shade},${alpha})`;
      ctx.lineWidth = 0.5 + 0.9 * strokeRand();
      const lateral = (strokeRand() - 0.5) * startNode.hw * 1.4;
      const sx = startNode.x + startNode.nx * lateral;
      const sy = startNode.y + startNode.ny * lateral;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(
        sx + dirX * len * 0.5 + startNode.nx * bend * 0.5,
        sy + dirY * len * 0.5 + startNode.ny * bend * 0.5,
        sx + dirX * len + startNode.nx * bend,
        sy + dirY * len + startNode.ny * bend,
      );
      ctx.stroke();
    }
  }

  return inkLevel;
}
