import { THEME } from "../theme";
import { clamp } from "./math";
import type {
  BrushGesture,
  GlyphPlacement,
  GuideStyle,
  LayoutOrientation,
  PaperLayout,
  PaperSurface,
  RenderedModel,
  StrokeCapEntry,
  StrokeCapExit,
  StrokeOrderMark,
  StrokeOrderOverlay,
  StrokePhase,
} from "./types";

const LETTER_PITCH_RATIO = 0.84;

function totalSpanFactor(count: number): number {
  return (count - 1) * LETTER_PITCH_RATIO + 1;
}

export function computeCanvasBaseWidth(cellSize: number): number {
  const inner = Math.round(1.3 * cellSize);
  return inner + 2 * Math.round(0.09 * inner);
}

export function computePaperLayout(
  surface: PaperSurface,
  cellSize: number,
  letterCount: number,
  orientation: LayoutOrientation = "x",
): PaperLayout {
  const width = computeCanvasBaseWidth(cellSize);
  const frameInset = Math.round(0.105 * width);
  const count = Math.max(1, letterCount);

  if (surface === "square") {
    const innerSize = width - 2 * frameInset;
    const slotSize = Math.min(cellSize, innerSize) / totalSpanFactor(count);
    const pitch = LETTER_PITCH_RATIO * slotSize;
    const span = (count - 1) * pitch + slotSize;
    const startX =
      frameInset + (innerSize - (orientation === "x" ? span : slotSize)) / 2;
    const startY =
      frameInset + (innerSize - (orientation === "x" ? slotSize : span)) / 2;

    const places: GlyphPlacement[] = Array.from({ length: count }, (_, idx) =>
      orientation === "x"
        ? { x: startX + idx * pitch, y: startY, size: slotSize }
        : { x: startX, y: startY + idx * pitch, size: slotSize },
    );

    return {
      W: width,
      H: width,
      origins: places.map((place) => ({ x: place.x, y: place.y })),
      paper: { x: frameInset, y: frameInset, w: innerSize, h: innerSize },
      surface,
      cell: cellSize,
      places,
    };
  }

  if (surface === "plaque") {
    const innerWidth = width - 2 * frameInset;
    const baseHeight = Math.min(0.85 * cellSize, innerWidth / 2.1);
    const paperHeight = Math.round(1.32 * baseHeight);
    const slotSize = Math.min(
      baseHeight,
      innerWidth / ((count - 1) * LETTER_PITCH_RATIO + 2.1),
    );
    const pitch = LETTER_PITCH_RATIO * slotSize;
    const startX =
      frameInset + (innerWidth - ((count - 1) * pitch + slotSize)) / 2;
    const places: GlyphPlacement[] = Array.from(
      { length: count },
      (_, idx) => ({
        x: startX + idx * pitch,
        y: frameInset + (paperHeight - slotSize) / 2,
        size: slotSize,
      }),
    );

    return {
      W: width,
      H: paperHeight + 2 * frameInset,
      origins: places.map((place) => ({ x: place.x, y: place.y })),
      paper: { x: frameInset, y: frameInset, w: innerWidth, h: paperHeight },
      surface,
      cell: cellSize,
      places,
    };
  }

  if (surface === "grid") {
    const innerSize = width - 2 * frameInset;
    const cellBoxSize = innerSize / count;
    const cells: GlyphPlacement[] = Array.from({ length: count }, (_, idx) =>
      orientation === "x"
        ? {
            x: frameInset + idx * cellBoxSize,
            y: frameInset + (innerSize - cellBoxSize) / 2,
            size: cellBoxSize,
          }
        : {
            x: frameInset + (innerSize - cellBoxSize) / 2,
            y: frameInset + idx * cellBoxSize,
            size: cellBoxSize,
          },
    );
    const places: GlyphPlacement[] = cells.map((box) => ({
      x: box.x + (0.14 * box.size) / 2,
      y: box.y + (0.14 * box.size) / 2,
      size: 0.86 * box.size,
    }));

    return {
      W: width,
      H: width,
      origins: places.map((place) => ({ x: place.x, y: place.y })),
      paper: { x: 0, y: 0, w: width, h: width },
      surface,
      cell: cellSize,
      places,
      cells,
    };
  }

  const margin = Math.round((width - cellSize) / 2);
  const slotSize = cellSize / totalSpanFactor(count);
  const pitch = LETTER_PITCH_RATIO * slotSize;
  const places: GlyphPlacement[] = Array.from({ length: count }, (_, idx) =>
    orientation === "x"
      ? {
          x: margin + idx * pitch,
          y: margin + (cellSize - slotSize) / 2,
          size: slotSize,
        }
      : {
          x: margin + (cellSize - slotSize) / 2,
          y: margin + idx * pitch,
          size: slotSize,
        },
  );

  return {
    W: width,
    H: width,
    origins:
      letterCount <= 1
        ? [{ x: margin, y: margin }]
        : places.map((place) => ({ x: place.x, y: place.y })),
    paper: { x: 0, y: 0, w: width, h: width },
    surface,
    cell: cellSize,
    places,
  };
}

export function paintPaperSurface(
  ctx: CanvasRenderingContext2D,
  layout: PaperLayout,
  paperTex: HTMLCanvasElement,
): void {
  const { W, H, paper, surface } = layout;

  if (surface === "square") {
    ctx.fillStyle = THEME.squareMount;
    ctx.fillRect(0, 0, W, H);
  } else if (surface === "plaque") {
    ctx.fillStyle = THEME.plaqueFrame;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = THEME.plaqueInnerBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(paper.x - 2.5, paper.y - 2.5, paper.w + 5, paper.h + 5);
  }

  ctx.fillStyle = THEME.paper;
  ctx.fillRect(paper.x, paper.y, paper.w, paper.h);

  const pattern = ctx.createPattern(paperTex, "repeat");
  if (pattern) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(paper.x, paper.y, paper.w, paper.h);
    ctx.clip();
    ctx.globalAlpha = 0.55;
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = pattern;
    ctx.fillRect(paper.x, paper.y, paper.w, paper.h);
    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  if (surface === "square") {
    ctx.strokeStyle = THEME.squareBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(paper.x + 0.5, paper.y + 0.5, paper.w - 1, paper.h - 1);
  }

  if (surface === "grid" && layout.cells && layout.cells.length > 0) {
    const cells = layout.cells;
    const minX = Math.min(...cells.map((cell) => cell.x));
    const minY = Math.min(...cells.map((cell) => cell.y));
    const maxX = Math.max(...cells.map((cell) => cell.x + cell.size));
    const maxY = Math.max(...cells.map((cell) => cell.y + cell.size));

    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.strokeStyle = THEME.vermilion;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 1.1;
    ctx.strokeRect(minX + 0.5, minY + 0.5, maxX - minX - 1, maxY - minY - 1);

    ctx.beginPath();
    for (let i = 1; i < cells.length; i += 1) {
      const box = cells[i];
      if (box.x > cells[i - 1].x + 0.5) {
        ctx.moveTo(box.x, box.y);
        ctx.lineTo(box.x, box.y + box.size);
      } else {
        ctx.moveTo(box.x, box.y);
        ctx.lineTo(box.x + box.size, box.y);
      }
    }
    ctx.stroke();

    ctx.globalAlpha = 0.38;
    ctx.lineWidth = 0.9;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    for (const box of cells) {
      const right = box.x + box.size;
      const bottom = box.y + box.size;
      const midX = (box.x + right) / 2;
      const midY = (box.y + bottom) / 2;
      const baselineY = box.y + 0.76 * box.size;
      const xHeightY = box.y + 0.42 * box.size;
      // Diagonal + centerline + subtle calligraphic baseline & x-height guides
      ctx.moveTo(box.x, box.y);
      ctx.lineTo(right, bottom);
      ctx.moveTo(right, box.y);
      ctx.lineTo(box.x, bottom);
      ctx.moveTo(midX, box.y);
      ctx.lineTo(midX, bottom);
      ctx.moveTo(box.x, midY);
      ctx.lineTo(right, midY);
      ctx.moveTo(box.x, baselineY);
      ctx.lineTo(right, baselineY);
      ctx.moveTo(box.x, xHeightY);
      ctx.lineTo(right, xHeightY);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }
}

function guideWidthMultiplier(
  progress: number,
  entry: StrokeCapEntry,
  exit: StrokeCapExit,
): number {
  let factor = 1;
  if (entry === "tapered" && progress < 0.13) {
    factor *= Math.max(0.05, (progress / 0.13) ** 0.8);
  }
  if (exit === "tapered" && progress > 0.75) {
    factor *= Math.max(0.04, (1 - (progress - 0.75) / 0.25) ** 1.6);
  }
  return factor;
}

export function paintTraceGuides(
  ctx: CanvasRenderingContext2D,
  glyphGestureGroups: readonly (readonly BrushGesture[])[],
  layout: PaperLayout,
  baseHalfWidth: number,
  guideStyle: GuideStyle,
  dpr: number,
): void {
  if (guideStyle === "centerline") {
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = 0.8;
    ctx.strokeStyle = THEME.vermilion;
    ctx.lineWidth = 1.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const gestures of glyphGestureGroups) {
      for (const gesture of gestures) {
        ctx.beginPath();
        gesture.pts.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  const offscreen = document.createElement("canvas");
  offscreen.width = layout.W * dpr;
  offscreen.height = layout.H * dpr;
  const offCtx = offscreen.getContext("2d");
  if (!offCtx) return;

  offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  offCtx.lineCap = "round";
  offCtx.lineJoin = "round";

  const passes = [
    { erase: false, shrink: 0 },
    { erase: true, shrink: 2.6 },
  ];

  for (const pass of passes) {
    offCtx.globalCompositeOperation = pass.erase
      ? "destination-out"
      : "source-over";
    offCtx.strokeStyle = pass.erase ? "#000" : THEME.vermilion;
    offCtx.fillStyle = offCtx.strokeStyle;

    for (const gestures of glyphGestureGroups) {
      for (const gesture of gestures) {
        const count = gesture.pts.length;
        for (let i = 0; i < count - 1; i += 1) {
          const p0 = i / Math.max(1, count - 1);
          const p1 = (i + 1) / Math.max(1, count - 1);
          const w0 =
            2 *
            baseHalfWidth *
            gesture.widthF *
            clamp(gesture.pts[i].p, 0.06, 1.6) *
            guideWidthMultiplier(p0, gesture.entry, gesture.exit);
          const w1 =
            2 *
            baseHalfWidth *
            gesture.widthF *
            clamp(gesture.pts[i + 1].p, 0.06, 1.6) *
            guideWidthMultiplier(p1, gesture.entry, gesture.exit);
          const strokeWidth = (w0 + w1) / 2 - pass.shrink;
          if (strokeWidth <= 0.4) continue;

          offCtx.lineWidth = strokeWidth;
          offCtx.beginPath();
          offCtx.moveTo(gesture.pts[i].x, gesture.pts[i].y);
          offCtx.lineTo(gesture.pts[i + 1].x, gesture.pts[i + 1].y);
          offCtx.stroke();
        }
      }
    }
  }

  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = 0.88;
  ctx.drawImage(offscreen, 0, 0, layout.W, layout.H);
  ctx.restore();
}

export function buildStrokeOrderOverlay(
  layout: PaperLayout,
  models: readonly RenderedModel[],
): StrokeOrderOverlay | null {
  if (models.length === 0) return null;

  const { paper } = layout;
  const inset = Math.max(6, Math.round(0.022 * Math.min(paper.w, paper.h)));
  const marks: StrokeOrderMark[] = [];
  const placedSeals: { x: number; y: number; r: number }[] = [];

  models.forEach((model, modelIdx) => {
    const approxSize = model.hw / 0.034;
    const sealRadius = clamp(0.042 * approxSize, 9, 17);
    const guideLineWidth = clamp(0.009 * approxSize, 1.6, 4);

    model.strokes.forEach((strokeItem, strokeIdx) => {
      const pts = strokeItem.gesture.pts;
      if (pts.length === 0) return;

      const startX = model.origin.x + pts[0].x;
      const startY = model.origin.y + pts[0].y;
      const lookahead = pts[Math.min(pts.length - 1, 3)];
      const dx = lookahead.x - pts[0].x;
      const dy = lookahead.y - pts[0].y;
      const mag = Math.hypot(dx, dy) || 1;
      const tx = dx / mag;
      const ty = dy / mag;
      const nx = -ty;

      const candidateOffsets: readonly (readonly [number, number])[] = [
        [0, 0],
        [nx * sealRadius * 1.05, tx * sealRadius * 1.05],
        [-nx * sealRadius * 1.05, -tx * sealRadius * 1.05],
        [nx * sealRadius * 1.8, tx * sealRadius * 1.8],
        [-nx * sealRadius * 1.8, -tx * sealRadius * 1.8],
        [-tx * sealRadius * 1.3, -ty * sealRadius * 1.3],
      ];

      let sealX = startX;
      let sealY = startY;
      for (const [ox, oy] of candidateOffsets) {
        sealX = startX + ox;
        sealY = startY + oy;
        const overlaps = placedSeals.some(
          (existing) =>
            Math.hypot(existing.x - sealX, existing.y - sealY) <
            (existing.r + sealRadius) * 0.92,
        );
        if (!overlaps) break;
      }

      placedSeals.push({ x: sealX, y: sealY, r: sealRadius });
      marks.push({
        mi: modelIdx,
        si: strokeIdx,
        n: strokeIdx + 1,
        r: sealRadius,
        lw: guideLineWidth,
        seal: [sealX, sealY],
        origin: [startX, startY],
        median: pts.map((pt) => [model.origin.x + pt.x, model.origin.y + pt.y]),
      });
    });
  });

  return {
    frame: {
      x: paper.x + inset,
      y: paper.y + inset,
      w: paper.w - 2 * inset,
      h: paper.h - 2 * inset,
    },
    label: "Ìtẹ̀lé ìlà · stroke order",
    marks,
  };
}

export function paintStrokeOrderOverlay(
  ctx: CanvasRenderingContext2D,
  overlay: StrokeOrderOverlay,
  phaseOf?: (modelIdx: number, strokeIdx: number) => StrokePhase,
): void {
  const redPrefix = "rgba(194,90,72,";
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.strokeStyle = `${redPrefix}0.5)`;
  ctx.lineWidth = 1.4;
  ctx.strokeRect(
    overlay.frame.x + 0.5,
    overlay.frame.y + 0.5,
    overlay.frame.w - 1,
    overlay.frame.h - 1,
  );
  ctx.fillStyle = `${redPrefix}0.8)`;
  ctx.font = `600 11px ${THEME.monoFont}`;
  ctx.fillText(
    overlay.label,
    overlay.frame.x + 10,
    overlay.frame.y + overlay.frame.h - 11,
  );

  const tracePolyline = (
    pts: readonly (readonly [number, number])[],
    upto: number,
  ) => {
    ctx.beginPath();
    for (let i = 0; i < upto; i += 1) {
      if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]);
      else ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.stroke();
  };

  for (const mark of overlay.marks) {
    const phase: StrokePhase = phaseOf
      ? phaseOf(mark.mi, mark.si)
      : { phase: "idle", local: 1 };
    const pts = mark.median;

    if (phase.phase === "upcoming") {
      ctx.strokeStyle = `${redPrefix}0.16)`;
      ctx.lineWidth = 0.55 * mark.lw;
    } else if (phase.phase === "current") {
      ctx.strokeStyle = `${redPrefix}0.32)`;
      ctx.lineWidth = mark.lw;
    } else {
      ctx.strokeStyle = `${redPrefix}${phase.phase === "done" ? "0.34)" : "0.5)"}`;
      ctx.lineWidth = phase.phase === "done" ? 0.75 * mark.lw : mark.lw;
    }

    tracePolyline(pts, pts.length);

    if (phase.phase === "current") {
      const upto = Math.max(
        2,
        Math.round(pts.length * clamp(phase.local, 0, 1)),
      );
      ctx.strokeStyle = `${redPrefix}0.95)`;
      ctx.lineWidth = 1.5 * mark.lw;
      tracePolyline(pts, upto);
      ctx.fillStyle = `${redPrefix}0.95)`;
      ctx.beginPath();
      ctx.arc(
        pts[upto - 1][0],
        pts[upto - 1][1],
        1.6 * mark.lw,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    if (phase.phase !== "upcoming" && pts.length > 1) {
      const arrowSize = 0.8 * mark.r;
      const tip = pts[pts.length - 1];
      let prev = pts[pts.length - 2];
      for (let i = pts.length - 2; i >= 0; i -= 1) {
        prev = pts[i];
        if (Math.hypot(tip[0] - prev[0], tip[1] - prev[1]) > 0.6 * arrowSize) {
          break;
        }
      }
      const angle = Math.atan2(tip[1] - prev[1], tip[0] - prev[0]);
      const wing = 0.42 * arrowSize;
      ctx.fillStyle = `${redPrefix}${phase.phase === "done" ? "0.4)" : "0.9)"}`;
      ctx.beginPath();
      ctx.moveTo(
        tip[0] + Math.cos(angle) * arrowSize,
        tip[1] + Math.sin(angle) * arrowSize,
      );
      ctx.lineTo(
        tip[0] + Math.cos(angle + 2.5) * wing,
        tip[1] + Math.sin(angle + 2.5) * wing,
      );
      ctx.lineTo(
        tip[0] + Math.cos(angle - 2.5) * wing,
        tip[1] + Math.sin(angle - 2.5) * wing,
      );
      ctx.closePath();
      ctx.fill();
    }
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const mark of overlay.marks) {
    const phase: StrokePhase = phaseOf
      ? phaseOf(mark.mi, mark.si)
      : { phase: "idle", local: 1 };
    const isCurrent = phase.phase === "current";
    const radius = isCurrent ? 1.22 * mark.r : mark.r;
    const alpha =
      phase.phase === "upcoming" ? 0.32 : phase.phase === "done" ? 0.62 : 0.95;

    if (
      Math.hypot(mark.seal[0] - mark.origin[0], mark.seal[1] - mark.origin[1]) >
      0.4 * mark.r
    ) {
      ctx.strokeStyle = `${redPrefix}${0.7 * alpha})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(mark.seal[0], mark.seal[1]);
      ctx.lineTo(mark.origin[0], mark.origin[1]);
      ctx.stroke();
    }

    if (isCurrent) {
      ctx.strokeStyle = `${redPrefix}0.35)`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(mark.seal[0], mark.seal[1], radius + 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = `${redPrefix}${alpha})`;
    ctx.beginPath();
    ctx.arc(mark.seal[0], mark.seal[1], radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(246,241,229,${Math.min(1, alpha + 0.05)})`;
    ctx.font = `700 ${Math.round(1.15 * radius)}px ${THEME.monoFont}`;
    ctx.fillText(String(mark.n), mark.seal[0], mark.seal[1] + 0.5);
  }

  ctx.restore();
}
