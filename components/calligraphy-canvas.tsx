"use client";

import {
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  buildCanonicalGestures,
  buildMorphPairs,
  convertHandStrokeToGesture,
  interpolateMorphGesture,
  snapHandToCanonical,
} from "@/lib/brush/gesture";
import {
  buildStrokeOrderOverlay,
  computeCanvasBaseWidth,
  computePaperLayout,
  paintPaperSurface,
  paintStrokeOrderOverlay,
  paintTraceGuides,
} from "@/lib/brush/layout";
import { clamp, easeInOutCubic, hashSeed, lerp } from "@/lib/brush/math";
import { getPaperTextures, renderBrushStroke } from "@/lib/brush/renderer";
import type {
  BoundingBox,
  BrushDials,
  BrushGesture,
  GlyphPlacement,
  HandPoint,
  HandStroke,
  LayoutOrientation,
  PaperLayout,
  RenderedModel,
  RenderVersion,
  StrokePhase,
  StrokeRenderItem,
  SurfaceOptions,
} from "@/lib/brush/types";
import type {
  CanvasExportApi,
  ExportedStrokeAsset,
  ExportTimeline,
} from "@/lib/export/types";
import {
  computeHandBoundingBox,
  detectNewClusterStart,
  detectStrokeOrderDeviations,
  type RecognitionCandidate,
  recognizeYorubaStrokes,
} from "@/lib/recognition/matcher";
import { STUDIO_LIMITS, THEME } from "@/lib/theme";
import { YORUBA_LETTER_BY_ID } from "@/lib/yoruba/alphabet";
import { getGlyphStrokeData } from "@/lib/yoruba/strokes";
import type {
  GlyphStrokeData,
  ParsedYorubaToken,
  YorubaCase,
  YorubaLetterId,
} from "@/lib/yoruba/types";

interface OffscreenLayerPool {
  readonly W: number;
  readonly H: number;
  readonly dpr: number;
  readonly paper: HTMLCanvasElement;
  readonly ink: HTMLCanvasElement;
  readonly live: HTMLCanvasElement;
  readonly scratch: HTMLCanvasElement;
}

interface DrawnCluster {
  strokes: HandStroke[];
  candidates: RecognitionCandidate[];
  acceptedLetterId: YorubaLetterId | null;
  acceptedCase: YorubaCase | null;
  acceptedSeq: number | null;
  glyphData: GlyphStrokeData | null;
  placed: GlyphPlacement | null;
  deviated: number[] | null;
}

export interface CanvasStateChange {
  readonly strokes: HandStroke[];
  readonly accepted: string | null;
  readonly playable: boolean;
  readonly dir: LayoutOrientation | null;
  readonly chars: number;
}

interface CalligraphyCanvasProps {
  readonly cell: number;
  readonly dials: BrushDials;
  readonly surfaceOpts: SurfaceOptions;
  readonly strokeOrder: boolean;
  readonly showPhonetics: boolean;
  readonly typedTokens: readonly ParsedYorubaToken[];
  readonly typedGestures: readonly (readonly BrushGesture[])[];
  readonly typedKey: string;
  readonly playRequest: { readonly n: number } | null;
  readonly orientation: LayoutOrientation | null;
  readonly version: RenderVersion;
  readonly letterCase: YorubaCase;
  readonly apiRef: RefObject<CanvasExportApi | null>;
  readonly canvasElRef: RefObject<HTMLCanvasElement | null>;
  readonly toolbarExtra: ReactNode;
  readonly isTouch?: boolean;
  readonly isCompact?: boolean;
  readonly onDrawStart: () => void;
  readonly onStateChange: (next: CanvasStateChange) => void;
}

const IDLE_PHASE: StrokePhase = { phase: "idle", local: 1 };

function getActiveClusterIndices(clusters: readonly DrawnCluster[]): number[] {
  return clusters
    .map((cluster, idx) => (cluster.strokes.length > 0 ? idx : -1))
    .filter((idx) => idx >= 0);
}

function createEmptyCluster(): DrawnCluster {
  return {
    strokes: [],
    candidates: [],
    acceptedLetterId: null,
    acceptedCase: null,
    acceptedSeq: null,
    glyphData: null,
    placed: null,
    deviated: null,
  };
}

function getClusterSelectedCandidate(
  cluster: DrawnCluster,
): RecognitionCandidate | null {
  if (cluster.acceptedLetterId && cluster.acceptedCase) {
    const entry = YORUBA_LETTER_BY_ID[cluster.acceptedLetterId];
    return {
      letterId: cluster.acceptedLetterId,
      letterCase: cluster.acceptedCase,
      display: cluster.acceptedCase === "upper" ? entry.upper : entry.lower,
      score: 1,
    };
  }
  return cluster.candidates[0] ?? null;
}

function computeModelsBounds(items: readonly StrokeRenderItem[]): BoundingBox {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    for (const pt of item.gesture.pts) {
      if (pt.x < x0) x0 = pt.x;
      if (pt.x > x1) x1 = pt.x;
      if (pt.y < y0) y0 = pt.y;
      if (pt.y > y1) y1 = pt.y;
    }
  }
  return { x0, y0, x1, y1 };
}

function fitHandStrokesInPaper(
  items: readonly StrokeRenderItem[],
  paper: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  },
): { readonly strokes: readonly StrokeRenderItem[]; readonly scale: number } {
  if (items.length === 0) return { strokes: items, scale: 1 };
  const bounds = computeModelsBounds(items);
  if (!Number.isFinite(bounds.x0)) return { strokes: items, scale: 1 };

  const pad = 0.04 * Math.min(paper.w, paper.h);
  const fitsInside =
    bounds.x0 >= paper.x + pad &&
    bounds.y0 >= paper.y + pad &&
    bounds.x1 <= paper.x + paper.w - pad &&
    bounds.y1 <= paper.y + paper.h - pad;

  if (fitsInside) return { strokes: items, scale: 1 };

  const scale = Math.min(
    1,
    (paper.w - 2 * pad) / Math.max(1, bounds.x1 - bounds.x0),
    (paper.h - 2 * pad) / Math.max(1, bounds.y1 - bounds.y0),
  );
  const srcCx = (bounds.x0 + bounds.x1) / 2;
  const srcCy = (bounds.y0 + bounds.y1) / 2;
  const dstCx = paper.x + paper.w / 2;
  const dstCy = paper.y + paper.h / 2;

  const scaled = items.map((item) => ({
    ...item,
    gesture: {
      ...item.gesture,
      pts: item.gesture.pts.map((pt) => ({
        ...pt,
        x: dstCx + (pt.x - srcCx) * scale,
        y: dstCy + (pt.y - srcCy) * scale,
      })),
    },
  }));

  return { strokes: scaled, scale };
}

function cropOpaqueBounds(canvas: HTMLCanvasElement): {
  readonly canvas: HTMLCanvasElement;
  readonly x: number;
  readonly y: number;
} | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let minX = canvas.width;
  let minY = canvas.height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < canvas.height; y += 1) {
    for (let x = 0; x < canvas.width; x += 1) {
      if (pixels[(y * canvas.width + x) * 4 + 3] > 2) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < 0) return null;
  const cropped = document.createElement("canvas");
  cropped.width = maxX - minX + 1;
  cropped.height = maxY - minY + 1;
  const cropCtx = cropped.getContext("2d");
  if (!cropCtx) return null;
  cropCtx.drawImage(
    canvas,
    minX,
    minY,
    cropped.width,
    cropped.height,
    0,
    0,
    cropped.width,
    cropped.height,
  );
  return { canvas: cropped, x: minX, y: minY };
}

function scheduleAnimationStep(callback: () => void): void {
  let called = false;
  const runOnce = () => {
    if (called) return;
    called = true;
    callback();
  };
  requestAnimationFrame(runOnce);
  setTimeout(runOnce, 120);
}

function scaleGestureToPlacement(
  gesture: BrushGesture,
  place: GlyphPlacement,
  baseCell: number,
): BrushGesture {
  const ratio = place.size / baseCell;
  return {
    ...gesture,
    pts: gesture.pts.map((pt) => ({
      ...pt,
      x: place.x + pt.x * ratio,
      y: place.y + pt.y * ratio,
    })),
  };
}

export function CalligraphyCanvas({
  cell,
  dials,
  surfaceOpts,
  strokeOrder,
  showPhonetics,
  typedTokens,
  typedGestures,
  typedKey,
  playRequest,
  orientation,
  version,
  letterCase,
  apiRef,
  canvasElRef,
  toolbarExtra,
  isTouch = false,
  isCompact = false,
  onDrawStart,
  onStateChange,
}: CalligraphyCanvasProps) {
  const baseWidth = computeCanvasBaseWidth(cell);
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const layersRef = useRef<OffscreenLayerPool | null>(null);
  const dprRef = useRef(1);
  const forcedDprRef = useRef<number | null>(null);
  const clustersRef = useRef<DrawnCluster[]>([]);
  const lockedDirRef = useRef<LayoutOrientation | null>(null);
  const activeStrokeRef = useRef<HandPoint[] | null>(null);
  const pendingTapRef = useRef<{
    point: HandPoint;
    clientX: number;
    clientY: number;
  } | null>(null);
  const strokeStartMsRef = useRef(0);
  const liveRafQueuedRef = useRef(false);
  const inkLevelRef = useRef(1);
  const strokeInkStartsRef = useRef<Record<number, number[]>>({});
  const sourceModeRef = useRef<"typed" | "hand">(
    typedGestures.length > 0 ? "typed" : "hand",
  );
  const lastTypedKeyRef = useRef(typedKey);
  const lastPlayRequestRef = useRef<number | null>(null);
  const isMorphingRef = useRef(false);
  const playbackRef = useRef<{ cancel: boolean } | null>(null);
  const layoutRef = useRef<PaperLayout | null>(null);
  const modelsRef = useRef<RenderedModel[]>([]);
  const resizeAnimRef = useRef<{ cancel: boolean; h: number } | null>(null);
  const acceptSeqRef = useRef(0);
  const lastPressureRef = useRef(0.5);

  const [totalStrokeCount, setTotalStrokeCount] = useState(0);
  const [hoveredClusterSlot, setHoveredClusterSlot] = useState<number | null>(
    null,
  );
  const [, setRenderTick] = useState(0);
  const forceRefreshUi = useCallback(
    () => setRenderTick((tick) => tick + 1),
    [],
  );

  const initialInk = 0.55 + 0.8 * dials.wetness;
  const refillThreshold = 0.3 + 0.15 * dials.wetness;
  const reservoirSpan = 5.5 * cell;

  const ensureLayers = useCallback((width: number, height: number) => {
    const dpr =
      forcedDprRef.current ?? Math.min(2, window.devicePixelRatio || 1);
    dprRef.current = dpr;
    let pool = layersRef.current;
    if (!pool || pool.W !== width || pool.H !== height || pool.dpr !== dpr) {
      const makeCanvas = () => {
        const cv = document.createElement("canvas");
        cv.width = width * dpr;
        cv.height = height * dpr;
        return cv;
      };
      pool = {
        W: width,
        H: height,
        dpr,
        paper: makeCanvas(),
        ink: makeCanvas(),
        live: makeCanvas(),
        scratch: makeCanvas(),
      };
      layersRef.current = pool;
    }
    return pool;
  }, []);

  const strokeSeedFor = useCallback(
    (clusterIdx: number, strokeIdx: number, isHand: boolean) =>
      isHand
        ? clusterIdx === 0
          ? hashSeed(dials.seed, "hand", strokeIdx)
          : hashSeed(dials.seed, "hand", clusterIdx, strokeIdx)
        : hashSeed(dials.seed, clusterIdx, strokeIdx),
    [dials.seed],
  );

  const convertClusterHandStrokes = useCallback(
    (cluster: DrawnCluster) =>
      cluster.strokes.map((stroke) =>
        convertHandStrokeToGesture(stroke, cell, dials.speed, true),
      ),
    [cell, dials.speed],
  );

  const buildPlacedCanonicalGestures = useCallback(
    (glyph: GlyphStrokeData, place: GlyphPlacement) =>
      buildCanonicalGestures(glyph, place.size, dials.formality).map(
        (gesture) => ({
          ...gesture,
          pts: gesture.pts.map((pt) => ({
            ...pt,
            x: pt.x + place.x,
            y: pt.y + place.y,
          })),
        }),
      ),
    [dials.formality],
  );

  const currentOrientation = useCallback(
    (): LayoutOrientation => orientation ?? lockedDirRef.current ?? "x",
    [orientation],
  );

  const isSceneSettled = useCallback(() => {
    if (sourceModeRef.current === "typed") return typedGestures.length > 0;
    const clusters = clustersRef.current;
    return (
      clusters.length > 0 &&
      clusters.every(
        (cluster) =>
          cluster.strokes.length === 0 || cluster.acceptedLetterId !== null,
      )
    );
  }, [typedGestures.length]);

  const computeScene = useCallback((): {
    readonly layout: PaperLayout;
    readonly models: RenderedModel[];
  } => {
    if (sourceModeRef.current === "typed" && typedGestures.length > 0) {
      const layout = computePaperLayout(
        surfaceOpts.surface,
        cell,
        typedGestures.length,
        orientation ?? "x",
      );
      const models: RenderedModel[] = typedGestures.map((gestures, idx) => ({
        clusterIdx: idx,
        origin: { x: 0, y: 0 },
        strokes: gestures.map((gesture) => ({
          gesture: scaleGestureToPlacement(gesture, layout.places[idx], cell),
          speed: dials.speed,
        })),
        hw: 0.034 * layout.places[idx].size,
      }));
      return { layout, models };
    }

    const indices = getActiveClusterIndices(clustersRef.current);
    const count = Math.max(1, indices.length);
    const settled =
      indices.length > 0 &&
      indices.every(
        (idx) => clustersRef.current[idx].acceptedLetterId !== null,
      );
    const dir = currentOrientation();
    const layout = computePaperLayout(surfaceOpts.surface, cell, count, dir);
    const settledPlaces = settled ? layout.places : null;
    const models: RenderedModel[] = [];

    clustersRef.current.forEach((cluster, clusterIdx) => {
      if (cluster.strokes.length === 0) return;
      const slotIdx = indices.indexOf(clusterIdx);
      const timings = cluster.strokes.map((stroke) =>
        stroke.length > 1 ? stroke[stroke.length - 1].t - stroke[0].t : 300,
      );

      if (
        cluster.acceptedLetterId &&
        cluster.glyphData &&
        cluster.placed &&
        version === "system"
      ) {
        const place = settledPlaces ? settledPlaces[slotIdx] : cluster.placed;
        cluster.placed = place;
        models.push({
          clusterIdx,
          origin: { x: 0, y: 0 },
          strokes: snapHandToCanonical(
            convertClusterHandStrokes(cluster),
            buildPlacedCanonicalGestures(cluster.glyphData, place),
          ),
          hw: 0.034 * place.size,
          timings,
        });
      } else {
        const handItems = convertClusterHandStrokes(cluster);
        const fitted = cluster.acceptedLetterId
          ? fitHandStrokesInPaper(handItems, layout.paper)
          : { strokes: handItems, scale: 1 };
        models.push({
          clusterIdx,
          origin: { x: 0, y: 0 },
          strokes: fitted.strokes,
          hw: 0.034 * cell * fitted.scale,
          timings,
        });
      }
    });

    return { layout, models };
  }, [
    buildPlacedCanonicalGestures,
    cell,
    convertClusterHandStrokes,
    currentOrientation,
    dials.speed,
    orientation,
    surfaceOpts.surface,
    typedGestures,
    version,
  ]);

  const clipToPaper = useCallback(
    <T,>(ctx: CanvasRenderingContext2D, callback: () => T): T => {
      const layout = layoutRef.current;
      if (!layout) return callback();
      const dpr = dprRef.current;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.beginPath();
      ctx.rect(
        layout.paper.x * dpr,
        layout.paper.y * dpr,
        layout.paper.w * dpr,
        layout.paper.h * dpr,
      );
      ctx.clip();
      const outcome = callback();
      ctx.restore();
      return outcome;
    },
    [],
  );

  const stampStrokeToLayer = useCallback(
    (
      pool: OffscreenLayerPool,
      targetCanvas: HTMLCanvasElement,
      strokeItem: StrokeRenderItem,
      origin: { readonly x: number; readonly y: number },
      seed: number,
      inkLevel: number,
      halfWidth: number,
    ): number => {
      const dpr = dprRef.current;
      const scratchCtx = pool.scratch.getContext("2d");
      const targetCtx = targetCanvas.getContext("2d");
      if (!scratchCtx || !targetCtx) return inkLevel;

      scratchCtx.setTransform(1, 0, 0, 1, 0, 0);
      scratchCtx.clearRect(0, 0, pool.W * dpr, pool.H * dpr);
      scratchCtx.setTransform(dpr, 0, 0, dpr, origin.x * dpr, origin.y * dpr);
      scratchCtx.globalCompositeOperation = "source-over";

      const remainingInk = renderBrushStroke({
        ctx: scratchCtx,
        gesture: strokeItem.gesture,
        dials: {
          weight: strokeItem.weight ?? dials.weight,
          wetness: dials.wetness,
          speed: strokeItem.speed,
        },
        strokeSeed: seed,
        baseHalfWidth: halfWidth,
        initialInk: inkLevel,
        reservoirSpan,
      });

      targetCtx.setTransform(1, 0, 0, 1, 0, 0);
      targetCtx.globalCompositeOperation = "multiply";
      targetCtx.drawImage(pool.scratch, 0, 0);
      targetCtx.globalCompositeOperation = "source-over";
      return remainingInk;
    },
    [dials.weight, dials.wetness, reservoirSpan],
  );

  const getInkAlpha = useCallback(
    () =>
      surfaceOpts.mode === "trace" && sourceModeRef.current === "typed"
        ? clamp(surfaceOpts.inkOpacity, 0, 1)
        : 1,
    [surfaceOpts.inkOpacity, surfaceOpts.mode],
  );

  const renderOffscreenLayers = useCallback(() => {
    const { layout, models } = computeScene();
    layoutRef.current = layout;
    modelsRef.current = models;
    const pool = ensureLayers(layout.W, layout.H);
    const dpr = dprRef.current;
    const isHand = sourceModeRef.current === "hand";

    const paperCtx = pool.paper.getContext("2d");
    if (paperCtx) {
      paperCtx.setTransform(1, 0, 0, 1, 0, 0);
      paperCtx.clearRect(0, 0, layout.W * dpr, layout.H * dpr);
      paperCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintPaperSurface(paperCtx, layout, getPaperTextures().paperTex);

      const canShowTraceGuide =
        surfaceOpts.mode === "trace" &&
        layout.surface !== "square" &&
        layout.surface !== "plaque";

      if (canShowTraceGuide) {
        const guidePlaces =
          typedGestures.length > 0
            ? computePaperLayout(
                surfaceOpts.surface,
                cell,
                typedGestures.length,
                orientation ?? "x",
              ).places
            : [];
        const guideGroups: BrushGesture[][] =
          guidePlaces.length > 0
            ? typedGestures.map((gestures, idx) =>
                gestures.map((gesture) =>
                  scaleGestureToPlacement(
                    gesture,
                    guidePlaces[idx] ?? guidePlaces[guidePlaces.length - 1],
                    cell,
                  ),
                ),
              )
            : models.map((model) => model.strokes.map((item) => item.gesture));

        if (guideGroups.length > 0) {
          paintTraceGuides(
            paperCtx,
            guideGroups,
            layout,
            0.034 * cell,
            surfaceOpts.guide,
            dpr,
          );
        }
      }
    }

    const inkCtx = pool.ink.getContext("2d");
    if (inkCtx) {
      inkCtx.setTransform(1, 0, 0, 1, 0, 0);
      inkCtx.clearRect(0, 0, layout.W * dpr, layout.H * dpr);
      let currentInk = initialInk;
      strokeInkStartsRef.current = {};

      clipToPaper(inkCtx, () => {
        for (const model of models) {
          currentInk = initialInk;
          strokeInkStartsRef.current[model.clusterIdx] = model.strokes.map(
            (strokeItem, strokeIdx) => {
              if (currentInk < refillThreshold) currentInk = initialInk;
              const startInk = currentInk;
              currentInk = stampStrokeToLayer(
                pool,
                pool.ink,
                strokeItem,
                model.origin,
                strokeSeedFor(model.clusterIdx, strokeIdx, isHand),
                startInk,
                model.hw,
              );
              return startInk;
            },
          );
        }
      });

      inkLevelRef.current = currentInk;
    }
  }, [
    cell,
    clipToPaper,
    computeScene,
    ensureLayers,
    initialInk,
    orientation,
    refillThreshold,
    stampStrokeToLayer,
    strokeSeedFor,
    surfaceOpts.guide,
    surfaceOpts.mode,
    surfaceOpts.surface,
    typedGestures,
  ]);

  const drawOverlay = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      phaseOf?: (modelIdx: number, strokeIdx: number) => StrokePhase,
    ) => {
      const layout = layoutRef.current;
      if (!layout) return;
      const overlay = buildStrokeOrderOverlay(layout, modelsRef.current);
      if (overlay) paintStrokeOrderOverlay(ctx, overlay, phaseOf);
    },
    [],
  );

  const compositeDisplay = useCallback(
    (includeLiveLayer: boolean) => {
      const canvas = displayCanvasRef.current;
      const pool = layersRef.current;
      const layout = layoutRef.current;
      if (!canvas || !pool || !layout || resizeAnimRef.current) return;

      const dpr = dprRef.current;
      if (canvas.width !== layout.W * dpr || canvas.height !== layout.H * dpr) {
        canvas.width = layout.W * dpr;
        canvas.height = layout.H * dpr;
        canvas.style.aspectRatio = `${layout.W} / ${layout.H}`;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.drawImage(pool.paper, 0, 0, layout.W, layout.H);
      ctx.globalAlpha = getInkAlpha();
      ctx.globalCompositeOperation = "multiply";
      if (!isMorphingRef.current) {
        ctx.drawImage(pool.ink, 0, 0, layout.W, layout.H);
      }
      if (includeLiveLayer || isMorphingRef.current) {
        ctx.drawImage(pool.live, 0, 0, layout.W, layout.H);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";

      if (
        strokeOrder &&
        version === "system" &&
        isSceneSettled() &&
        !isMorphingRef.current
      ) {
        drawOverlay(ctx);
      }
    },
    [drawOverlay, getInkAlpha, isSceneSettled, strokeOrder, version],
  );

  const rebuildAndDisplay = useCallback(() => {
    renderOffscreenLayers();
    compositeDisplay(false);
  }, [compositeDisplay, renderOffscreenLayers]);

  const animateHeightTransition = useCallback(
    (
      fromHeight: number,
      toHeight: number,
      snapshot: HTMLCanvasElement | null,
    ) => {
      const canvas = displayCanvasRef.current;
      const pool = layersRef.current;
      const layout = layoutRef.current;
      if (!canvas || !pool || !layout) return;

      if (resizeAnimRef.current) resizeAnimRef.current.cancel = true;
      const anim = { cancel: false, h: fromHeight };
      resizeAnimRef.current = anim;

      const dpr = dprRef.current;
      const width = layout.W;
      const startTime = performance.now();

      const step = () => {
        if (anim.cancel || !displayCanvasRef.current) return;
        const progress = clamp((performance.now() - startTime) / 240, 0, 1);
        const eased = easeInOutCubic(progress);
        const currentH = Math.round(lerp(fromHeight, toHeight, eased));
        anim.h = currentH;
        canvas.width = width * dpr;
        canvas.height = currentH * dpr;
        canvas.style.aspectRatio = `${width} / ${currentH}`;

        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = THEME.backdrop;
          ctx.fillRect(0, 0, width, currentH);
          ctx.drawImage(
            pool.paper,
            0,
            0,
            pool.paper.width,
            pool.paper.height,
            0,
            0,
            width,
            toHeight,
          );
          ctx.globalAlpha = getInkAlpha();
          ctx.globalCompositeOperation = "multiply";
          ctx.drawImage(
            pool.ink,
            0,
            0,
            pool.ink.width,
            pool.ink.height,
            0,
            0,
            width,
            toHeight,
          );
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = "source-over";
          if (snapshot) {
            ctx.globalAlpha = 1 - eased;
            ctx.drawImage(
              snapshot,
              0,
              0,
              snapshot.width,
              snapshot.height,
              0,
              0,
              width,
              fromHeight,
            );
            ctx.globalAlpha = 1;
          }
        }

        if (progress < 1) {
          scheduleAnimationStep(step);
        } else {
          resizeAnimRef.current = null;
          compositeDisplay(false);
        }
      };

      step();
    },
    [compositeDisplay, getInkAlpha],
  );

  const buildPlaybackTimeline = useCallback(
    (options: {
      readonly withGuide: boolean;
      readonly includeSurface?: boolean;
      readonly deviatedByCluster?: Map<number, Set<number>>;
    }): ExportTimeline | null => {
      const layout = layoutRef.current;
      const pool = layersRef.current;
      const models = modelsRef.current;
      if (!layout || !pool || models.length === 0) return null;

      const dpr = dprRef.current;
      const isHand = sourceModeRef.current === "hand";

      const makeLayer = () => {
        const cv = document.createElement("canvas");
        cv.width = layout.W * dpr;
        cv.height = layout.H * dpr;
        return cv;
      };

      const baseLayer = makeLayer();
      const baseCtx = baseLayer.getContext("2d");
      if (baseCtx && options.includeSurface !== false) {
        baseCtx.setTransform(1, 0, 0, 1, 0, 0);
        baseCtx.drawImage(pool.paper, 0, 0);
      }

      const schedule: { mi: number; si: number; dur: number }[] = [];
      models.forEach((model, modelIdx) => {
        const deviatedSet = options.deviatedByCluster?.get(model.clusterIdx);
        model.strokes.forEach((_, strokeIdx) => {
          const baseDur = model.timings?.[strokeIdx]
            ? clamp(model.timings[strokeIdx], 300, 1100)
            : 520;
          schedule.push({
            mi: modelIdx,
            si: strokeIdx,
            dur: baseDur * (deviatedSet?.has(strokeIdx) ? 1.6 : 1),
          });
        });
      });

      if (schedule.length === 0) return null;

      const starts = schedule.map(
        (_, idx) =>
          schedule.slice(0, idx).reduce((sum, item) => sum + item.dur, 0) +
          90 * idx,
      );
      const total =
        starts[starts.length - 1] + schedule[schedule.length - 1].dur + 900;

      const completedLayer = makeLayer();
      const activeLayer = makeLayer();
      let stampedCount = 0;

      return {
        W: layout.W,
        H: layout.H,
        dpr,
        total,
        renderAt: (targetCtx, timeMs) => {
          while (
            stampedCount < schedule.length &&
            timeMs >= starts[stampedCount] + schedule[stampedCount].dur
          ) {
            const entry = schedule[stampedCount];
            const model = models[entry.mi];
            const compCtx = completedLayer.getContext("2d");
            if (compCtx) {
              clipToPaper(compCtx, () =>
                stampStrokeToLayer(
                  pool,
                  completedLayer,
                  model.strokes[entry.si],
                  model.origin,
                  strokeSeedFor(model.clusterIdx, entry.si, isHand),
                  strokeInkStartsRef.current[model.clusterIdx]?.[entry.si] ??
                    initialInk,
                  model.hw,
                ),
              );
            }
            stampedCount += 1;
          }

          targetCtx.setTransform(1, 0, 0, 1, 0, 0);
          targetCtx.globalCompositeOperation = "source-over";
          targetCtx.clearRect(0, 0, layout.W * dpr, layout.H * dpr);
          targetCtx.drawImage(baseLayer, 0, 0);
          targetCtx.globalCompositeOperation = "multiply";
          targetCtx.drawImage(completedLayer, 0, 0);
          targetCtx.globalCompositeOperation = "source-over";

          const activeIdx = schedule.findIndex(
            (entry, idx) =>
              timeMs >= starts[idx] && timeMs < starts[idx] + entry.dur,
          );

          if (activeIdx >= 0) {
            const entry = schedule[activeIdx];
            const model = models[entry.mi];
            const fullGesture = model.strokes[entry.si].gesture;
            const localFrac = (timeMs - starts[activeIdx]) / entry.dur;
            const upto = Math.max(
              2,
              Math.round(fullGesture.pts.length * clamp(1.1 * localFrac, 0, 1)),
            );
            const partialStroke: StrokeRenderItem = {
              gesture: {
                ...fullGesture,
                pts: fullGesture.pts.slice(0, upto),
              },
              speed: model.strokes[entry.si].speed,
            };
            const actCtx = activeLayer.getContext("2d");
            if (actCtx) {
              actCtx.setTransform(1, 0, 0, 1, 0, 0);
              actCtx.clearRect(0, 0, layout.W * dpr, layout.H * dpr);
              clipToPaper(actCtx, () =>
                stampStrokeToLayer(
                  pool,
                  activeLayer,
                  partialStroke,
                  model.origin,
                  strokeSeedFor(model.clusterIdx, entry.si, isHand),
                  strokeInkStartsRef.current[model.clusterIdx]?.[entry.si] ??
                    initialInk,
                  model.hw,
                ),
              );
              targetCtx.globalCompositeOperation = "multiply";
              targetCtx.drawImage(activeLayer, 0, 0);
              targetCtx.globalCompositeOperation = "source-over";
            }
          }

          if (options.withGuide) {
            targetCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
            drawOverlay(targetCtx, (mi, si) => {
              const slot = schedule.findIndex(
                (entry) => entry.mi === mi && entry.si === si,
              );
              if (slot < 0) return IDLE_PHASE;
              if (timeMs < starts[slot]) return { phase: "upcoming", local: 0 };
              if (timeMs >= starts[slot] + schedule[slot].dur) {
                return { phase: "done", local: 1 };
              }
              return {
                phase: "current",
                local: (timeMs - starts[slot]) / schedule[slot].dur,
              };
            });
            targetCtx.setTransform(1, 0, 0, 1, 0, 0);
          }
        },
      };
    },
    [clipToPaper, drawOverlay, initialInk, stampStrokeToLayer, strokeSeedFor],
  );

  const playWriteOn = useCallback(
    (withGuide: boolean, deviatedByCluster?: Map<number, Set<number>>) => {
      if (isMorphingRef.current || playbackRef.current) return;
      const timeline = buildPlaybackTimeline({
        withGuide: withGuide && version === "system",
        deviatedByCluster,
      });
      if (!timeline) return;

      const controller = { cancel: false };
      playbackRef.current = controller;
      const startTime = performance.now();

      const tick = () => {
        const canvas = displayCanvasRef.current;
        if (controller.cancel || !canvas) {
          playbackRef.current = null;
          compositeDisplay(false);
          return;
        }
        const elapsed = performance.now() - startTime;
        const ctx = canvas.getContext("2d");
        if (ctx) timeline.renderAt(ctx, elapsed);
        if (elapsed < timeline.total) {
          requestAnimationFrame(tick);
        } else {
          playbackRef.current = null;
          compositeDisplay(false);
        }
      };

      requestAnimationFrame(tick);
    },
    [buildPlaybackTimeline, compositeDisplay, version],
  );

  const withForcedScale = useCallback(
    <T,>(scale: number, callback: () => T): T => {
      const previous = forcedDprRef.current;
      forcedDprRef.current = scale;
      try {
        renderOffscreenLayers();
        return callback();
      } finally {
        forcedDprRef.current = previous;
        renderOffscreenLayers();
        compositeDisplay(false);
      }
    },
    [compositeDisplay, renderOffscreenLayers],
  );

  const renderStillCanvas = useCallback(
    (includeSurface: boolean, includeOverlay: boolean) => {
      const layout = layoutRef.current;
      const pool = layersRef.current;
      if (!layout || !pool) return null;
      const dpr = dprRef.current;
      const out = document.createElement("canvas");
      out.width = layout.W * dpr;
      out.height = layout.H * dpr;
      const ctx = out.getContext("2d");
      if (!ctx) return null;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (includeSurface) ctx.drawImage(pool.paper, 0, 0);
      ctx.globalAlpha = getInkAlpha();
      ctx.globalCompositeOperation = "multiply";
      ctx.drawImage(pool.ink, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      if (includeOverlay) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawOverlay(ctx);
      }
      return out;
    },
    [drawOverlay, getInkAlpha],
  );

  // Wire up Export API ref
  useEffect(() => {
    const api: CanvasExportApi = {
      info: () => {
        const layout = layoutRef.current;
        if (!layout || modelsRef.current.length === 0) return null;
        const reading =
          sourceModeRef.current === "typed"
            ? typedTokens.map((token) => token.display).join("")
            : getActiveClusterIndices(clustersRef.current)
                .map(
                  (idx) =>
                    getClusterSelectedCandidate(clustersRef.current[idx])
                      ?.display ?? "",
                )
                .join("");
        return {
          W: layout.W,
          H: layout.H,
          surface: layout.surface,
          reading,
          strokes: modelsRef.current.reduce(
            (sum, model) => sum + model.strokes.length,
            0,
          ),
        };
      },
      still: (scale, includeSurface) =>
        modelsRef.current.length > 0
          ? withForcedScale(scale, () =>
              renderStillCanvas(
                includeSurface,
                strokeOrder && isSceneSettled(),
              ),
            )
          : null,
      withTimeline: async (options, callback) => {
        if (modelsRef.current.length === 0) return null;
        if (playbackRef.current) playbackRef.current.cancel = true;
        const previous = forcedDprRef.current;
        forcedDprRef.current = options.scale;
        try {
          renderOffscreenLayers();
          const timeline = buildPlaybackTimeline({
            withGuide: options.withGuide,
            includeSurface: options.surface,
          });
          if (!timeline) return null;
          return await callback(timeline);
        } finally {
          forcedDprRef.current = previous;
          renderOffscreenLayers();
          compositeDisplay(false);
        }
      },
      assets: (scale, includeSurface, includeTeach = false) =>
        modelsRef.current.length > 0
          ? withForcedScale(scale, () => {
              const layout = layoutRef.current;
              const pool = layersRef.current;
              if (!layout || !pool) return null;
              const dpr = dprRef.current;
              const isHand = sourceModeRef.current === "hand";

              const makeCanvas = () => {
                const cv = document.createElement("canvas");
                cv.width = layout.W * dpr;
                cv.height = layout.H * dpr;
                return cv;
              };

              let bg: string | null = null;
              if (includeSurface) {
                const bgCanvas = makeCanvas();
                bgCanvas.getContext("2d")?.drawImage(pool.paper, 0, 0);
                bg = bgCanvas.toDataURL("image/jpeg", 0.92);
              }

              const strokes: ExportedStrokeAsset[] = [];
              const slotOf: Record<string, number> = {};

              modelsRef.current.forEach((model, modelIdx) => {
                model.strokes.forEach((strokeItem, strokeIdx) => {
                  const strokeCanvas = makeCanvas();
                  const strokeCtx = strokeCanvas.getContext("2d");
                  if (!strokeCtx) return;
                  clipToPaper(strokeCtx, () =>
                    stampStrokeToLayer(
                      pool,
                      strokeCanvas,
                      strokeItem,
                      model.origin,
                      strokeSeedFor(model.clusterIdx, strokeIdx, isHand),
                      strokeInkStartsRef.current[model.clusterIdx]?.[
                        strokeIdx
                      ] ?? initialInk,
                      model.hw,
                    ),
                  );
                  const cropped = cropOpaqueBounds(strokeCanvas);
                  if (!cropped) return;

                  slotOf[`${modelIdx}:${strokeIdx}`] = strokes.length;
                  strokes.push({
                    url: cropped.canvas.toDataURL("image/png"),
                    x: cropped.x / dpr,
                    y: cropped.y / dpr,
                    w: cropped.canvas.width / dpr,
                    h: cropped.canvas.height / dpr,
                    median: strokeItem.gesture.pts.map((pt) => [
                      Math.round((model.origin.x + pt.x) * 10) / 10,
                      Math.round((model.origin.y + pt.y) * 10) / 10,
                    ]),
                    pen: Math.round(2.6 * model.hw * 10) / 10,
                    dur: Math.round(
                      model.timings?.[strokeIdx]
                        ? clamp(model.timings[strokeIdx], 300, 1100)
                        : 520,
                    ),
                  });
                });
              });

              const rawOverlay = includeTeach
                ? buildStrokeOrderOverlay(layout, modelsRef.current)
                : null;
              const teach = rawOverlay
                ? {
                    ...rawOverlay,
                    marks: rawOverlay.marks.filter(
                      (mark) => `${mark.mi}:${mark.si}` in slotOf,
                    ),
                  }
                : null;

              return {
                W: layout.W,
                H: layout.H,
                bg,
                strokes,
                gap: 90,
                tail: 900,
                teach,
                slotOf,
              };
            })
          : null,
    };

    apiRef.current = api;
    return () => {
      apiRef.current = null;
    };
  }, [
    apiRef,
    buildPlaybackTimeline,
    clipToPaper,
    compositeDisplay,
    initialInk,
    isSceneSettled,
    renderOffscreenLayers,
    renderStillCanvas,
    stampStrokeToLayer,
    strokeOrder,
    strokeSeedFor,
    typedTokens,
    withForcedScale,
  ]);

  const emitStateChange = useCallback(() => {
    const clusters = clustersRef.current;
    const hasAccepted = clusters.some((c) => c.acceptedLetterId !== null);
    onStateChange({
      strokes: clusters.flatMap((c) => c.strokes),
      accepted: hasAccepted
        ? clusters
            .map((c) =>
              c.acceptedLetterId && c.acceptedCase
                ? YORUBA_LETTER_BY_ID[c.acceptedLetterId][c.acceptedCase]
                : "·",
            )
            .join("")
        : null,
      playable: modelsRef.current.length > 0,
      dir: lockedDirRef.current,
      chars: getActiveClusterIndices(clustersRef.current).length,
    });
  }, [onStateChange]);

  const morphClusterToCanonical = useCallback(
    (
      clusterIdx: number,
      letterId: YorubaLetterId,
      targetCase: YorubaCase,
      glyph: GlyphStrokeData,
      place: GlyphPlacement,
      fromItems: readonly StrokeRenderItem[],
      fromHalfWidth: number,
    ): Promise<void> =>
      new Promise((resolve) => {
        const cluster = clustersRef.current[clusterIdx];
        const layout = layoutRef.current;
        const pool = layersRef.current;
        const displayCanvas = displayCanvasRef.current;
        if (!cluster || !layout || !pool || !displayCanvas) {
          resolve();
          return;
        }

        const dpr = dprRef.current;
        const deviated = detectStrokeOrderDeviations(cluster.strokes, glyph);
        const pairs = buildMorphPairs(
          fromItems,
          buildPlacedCanonicalGestures(glyph, place),
        );
        const stagger = Math.min(
          140,
          Math.max(40, 700 / Math.max(1, pairs.length)),
        );
        const totalDuration = 420 + stagger * Math.max(0, pairs.length - 1);
        const targetHalfWidth = 0.034 * place.size;

        const backdrop = document.createElement("canvas");
        backdrop.width = layout.W * dpr;
        backdrop.height = layout.H * dpr;
        const backCtx = backdrop.getContext("2d");
        if (backCtx) {
          backCtx.setTransform(1, 0, 0, 1, 0, 0);
          backCtx.drawImage(pool.paper, 0, 0);
          clipToPaper(backCtx, () => {
            for (const model of modelsRef.current) {
              if (model.clusterIdx === clusterIdx) continue;
              model.strokes.forEach((strokeItem, sIdx) => {
                stampStrokeToLayer(
                  pool,
                  backdrop,
                  strokeItem,
                  model.origin,
                  strokeSeedFor(model.clusterIdx, sIdx, true),
                  strokeInkStartsRef.current[model.clusterIdx]?.[sIdx] ??
                    initialInk,
                  model.hw,
                );
              });
            }
          });
        }

        const startTime = performance.now();

        const step = () => {
          const elapsed = performance.now() - startTime;
          const overall = easeInOutCubic(clamp(elapsed / totalDuration, 0, 1));
          const currentHw = lerp(fromHalfWidth, targetHalfWidth, overall);
          const morphedStrokes: StrokeRenderItem[] = pairs.map((pair, idx) => {
            const localT = easeInOutCubic(
              clamp((elapsed - idx * stagger) / 420, 0, 1),
            );
            return {
              gesture: interpolateMorphGesture(pair, localT),
              speed: pair.speed,
            };
          });

          const liveCtx = pool.live.getContext("2d");
          if (liveCtx) {
            liveCtx.setTransform(1, 0, 0, 1, 0, 0);
            liveCtx.clearRect(0, 0, pool.W * dpr, pool.H * dpr);
            clipToPaper(liveCtx, () => {
              let ink = initialInk;
              morphedStrokes.forEach((strokeItem, sIdx) => {
                if (ink < refillThreshold) ink = initialInk;
                ink = stampStrokeToLayer(
                  pool,
                  pool.live,
                  strokeItem,
                  { x: 0, y: 0 },
                  strokeSeedFor(clusterIdx, sIdx, true),
                  ink,
                  currentHw,
                );
              });
            });
          }

          const outCtx = displayCanvas.getContext("2d");
          if (outCtx) {
            outCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
            outCtx.globalCompositeOperation = "source-over";
            outCtx.drawImage(backdrop, 0, 0, layout.W, layout.H);
            outCtx.globalAlpha = getInkAlpha();
            outCtx.globalCompositeOperation = "multiply";
            outCtx.drawImage(pool.live, 0, 0, layout.W, layout.H);
            outCtx.globalAlpha = 1;
            outCtx.globalCompositeOperation = "source-over";
          }

          if (elapsed < totalDuration) {
            scheduleAnimationStep(step);
            return;
          }

          cluster.acceptedLetterId = letterId;
          cluster.acceptedCase = targetCase;
          cluster.glyphData = glyph;
          cluster.placed = place;
          cluster.deviated = deviated;
          resolve();
        };

        scheduleAnimationStep(step);
      }),
    [
      buildPlacedCanonicalGestures,
      clipToPaper,
      getInkAlpha,
      initialInk,
      refillThreshold,
      stampStrokeToLayer,
      strokeSeedFor,
    ],
  );

  const acceptAllClusters = useCallback(async () => {
    if (isMorphingRef.current) return;
    if (playbackRef.current) playbackRef.current.cancel = true;

    const indices = getActiveClusterIndices(clustersRef.current);
    if (indices.length === 0) return;

    const targetPlaces = computePaperLayout(
      surfaceOpts.surface,
      cell,
      indices.length,
      currentOrientation(),
    ).places;

    isMorphingRef.current = true;
    setHoveredClusterSlot(null);

    try {
      for (let i = 0; i < indices.length; i += 1) {
        const clusterIdx = indices[i];
        const cluster = clustersRef.current[clusterIdx];
        const place = targetPlaces[i];
        const candidate = getClusterSelectedCandidate(cluster);
        if (!candidate) continue;

        const alreadyPlaced =
          cluster.acceptedLetterId === candidate.letterId &&
          cluster.placed &&
          Math.abs(cluster.placed.x - place.x) < 1 &&
          Math.abs(cluster.placed.y - place.y) < 1 &&
          Math.abs(cluster.placed.size - place.size) < 1;
        if (alreadyPlaced) continue;

        const glyph = getGlyphStrokeData(
          candidate.letterId,
          candidate.letterCase,
          "mid",
        );
        const fromItems =
          cluster.acceptedLetterId && cluster.glyphData && cluster.placed
            ? snapHandToCanonical(
                convertClusterHandStrokes(cluster),
                buildPlacedCanonicalGestures(cluster.glyphData, cluster.placed),
              )
            : convertClusterHandStrokes(cluster);
        const fromHw = cluster.placed
          ? 0.034 * cluster.placed.size
          : 0.034 * cell;

        await morphClusterToCanonical(
          clusterIdx,
          candidate.letterId,
          candidate.letterCase,
          glyph,
          place,
          fromItems,
          fromHw,
        );
        acceptSeqRef.current += 1;
        cluster.acceptedSeq = acceptSeqRef.current;
        rebuildAndDisplay();
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    } finally {
      isMorphingRef.current = false;
    }

    rebuildAndDisplay();
    forceRefreshUi();
    emitStateChange();
  }, [
    buildPlacedCanonicalGestures,
    cell,
    convertClusterHandStrokes,
    currentOrientation,
    emitStateChange,
    forceRefreshUi,
    morphClusterToCanonical,
    rebuildAndDisplay,
    surfaceOpts.surface,
  ]);

  const acceptSingleCluster = useCallback(
    async (cluster: DrawnCluster, candidate: RecognitionCandidate) => {
      if (isMorphingRef.current || cluster.strokes.length === 0) return;
      if (playbackRef.current) playbackRef.current.cancel = true;

      const clusterIdx = clustersRef.current.indexOf(cluster);
      const indices = getActiveClusterIndices(clustersRef.current);
      const slotIdx = indices.indexOf(clusterIdx);
      if (slotIdx < 0) return;

      const place =
        cluster.placed ??
        computePaperLayout(
          surfaceOpts.surface,
          cell,
          indices.length,
          currentOrientation(),
        ).places[slotIdx];
      const glyph = getGlyphStrokeData(
        candidate.letterId,
        candidate.letterCase,
        "mid",
      );
      const fromItems =
        cluster.acceptedLetterId && cluster.glyphData && cluster.placed
          ? snapHandToCanonical(
              convertClusterHandStrokes(cluster),
              buildPlacedCanonicalGestures(cluster.glyphData, cluster.placed),
            )
          : convertClusterHandStrokes(cluster);
      const fromHw = cluster.placed
        ? 0.034 * cluster.placed.size
        : 0.034 * cell;

      isMorphingRef.current = true;
      try {
        await morphClusterToCanonical(
          clusterIdx,
          candidate.letterId,
          candidate.letterCase,
          glyph,
          place,
          fromItems,
          fromHw,
        );
        acceptSeqRef.current += 1;
        cluster.acceptedSeq = acceptSeqRef.current;
      } finally {
        isMorphingRef.current = false;
      }

      rebuildAndDisplay();
      forceRefreshUi();
      emitStateChange();
    },
    [
      buildPlacedCanonicalGestures,
      cell,
      convertClusterHandStrokes,
      currentOrientation,
      emitStateChange,
      forceRefreshUi,
      morphClusterToCanonical,
      rebuildAndDisplay,
      surfaceOpts.surface,
    ],
  );

  // Re-run recognition on unaccepted hand clusters when case changes
  useEffect(() => {
    const unaccepted = clustersRef.current.filter(
      (c) => c.strokes.length > 0 && c.acceptedLetterId === null,
    );
    if (unaccepted.length === 0) return;
    for (const cluster of unaccepted) {
      cluster.candidates = recognizeYorubaStrokes(
        cluster.strokes,
        letterCase,
        5,
      );
    }
    forceRefreshUi();
  }, [forceRefreshUi, letterCase]);

  // Enter key accepts hand-drawn Yoruba candidates
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter") return;
      if ((event.target as HTMLElement | null)?.tagName === "INPUT") return;
      if (sourceModeRef.current !== "hand" || isMorphingRef.current) return;
      const hasPending = clustersRef.current.some(
        (c) =>
          c.strokes.length > 0 &&
          c.acceptedLetterId === null &&
          c.candidates.length > 0,
      );
      if (hasPending) void acceptAllClusters();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [acceptAllClusters]);

  // React to newly typed Yoruba tokens
  useEffect(() => {
    if (lastTypedKeyRef.current === typedKey) return;
    lastTypedKeyRef.current = typedKey;
    if (typedGestures.length === 0) return;
    if (playbackRef.current) playbackRef.current.cancel = true;
    sourceModeRef.current = "typed";
    clustersRef.current = [];
    lockedDirRef.current = null;
    setTotalStrokeCount(0);
    setHoveredClusterSlot(null);
    forceRefreshUi();
    rebuildAndDisplay();
    if (strokeOrder) playWriteOn(true);
  }, [
    forceRefreshUi,
    playWriteOn,
    rebuildAndDisplay,
    strokeOrder,
    typedGestures.length,
    typedKey,
  ]);

  // React to dial, surface, mode, or orientation changes (also handles initial paint)
  useEffect(() => {
    if (isMorphingRef.current) return;
    if (playbackRef.current) playbackRef.current.cancel = true;

    const prevHeight = resizeAnimRef.current?.h ?? layoutRef.current?.H;
    if (resizeAnimRef.current) {
      resizeAnimRef.current.cancel = true;
      resizeAnimRef.current = null;
    }

    let snapshot: HTMLCanvasElement | null = null;
    const canvas = displayCanvasRef.current;
    if (canvas && canvas.width > 0) {
      snapshot = document.createElement("canvas");
      snapshot.width = canvas.width;
      snapshot.height = canvas.height;
      snapshot.getContext("2d")?.drawImage(canvas, 0, 0);
    }

    rebuildAndDisplay();
    const nextHeight = layoutRef.current?.H;
    const prefersReducedMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (
      prevHeight &&
      nextHeight &&
      Math.abs(prevHeight - nextHeight) > 1 &&
      !prefersReducedMotion
    ) {
      animateHeightTransition(prevHeight, nextHeight, snapshot);
    }
  }, [animateHeightTransition, rebuildAndDisplay]);

  // React to explicit play button requests
  useEffect(() => {
    if (!playRequest || lastPlayRequestRef.current === playRequest.n) return;
    lastPlayRequestRef.current = playRequest.n;
    playWriteOn(strokeOrder);
  }, [playRequest, playWriteOn, strokeOrder]);

  const toCanvasPoint = (
    clientX: number,
    clientY: number,
    pressure?: number,
  ): HandPoint => {
    const canvas = displayCanvasRef.current;
    if (!canvas) return { x: 0, y: 0, t: 0, f: 0.5 };
    const rect = canvas.getBoundingClientRect();
    const layout = layoutRef.current;
    const scale = (layout ? layout.W : baseWidth) / Math.max(1, rect.width);
    if (pressure !== undefined && pressure > 0) {
      lastPressureRef.current = pressure;
    }
    return {
      x: (clientX - rect.left) * scale,
      y: (clientY - rect.top) * scale,
      t: performance.now() - strokeStartMsRef.current,
      f:
        pressure !== undefined && pressure > 0
          ? pressure
          : lastPressureRef.current,
    };
  };

  const resetToFreehand = () => {
    sourceModeRef.current = "hand";
    clustersRef.current = [];
    lockedDirRef.current = null;
    setTotalStrokeCount(0);
    setHoveredClusterSlot(null);
    onDrawStart();
    renderOffscreenLayers();
  };

  const selectOrCreateCluster = (pt: HandPoint) => {
    const clusters = clustersRef.current;
    const latest = clusters[clusters.length - 1];
    let shouldPush = false;

    if (!latest || latest.acceptedLetterId) {
      shouldPush = true;
    } else if (
      latest.strokes.length > 0 &&
      getActiveClusterIndices(clustersRef.current).length <
        STUDIO_LIMITS.maxDrawnClusters
    ) {
      const check = detectNewClusterStart(
        pt.x,
        pt.y,
        computeHandBoundingBox(latest.strokes),
        cell,
        lockedDirRef.current,
      );
      if (check.isNewCluster) {
        shouldPush = true;
        if (!lockedDirRef.current) lockedDirRef.current = check.axis;
      }
    }

    if (
      shouldPush &&
      latest &&
      !latest.acceptedLetterId &&
      latest.strokes.length === 0
    ) {
      shouldPush = false;
    }
    if (shouldPush) {
      clusters.push(createEmptyCluster());
      forceRefreshUi();
    }
  };

  const renderLiveStroke = () => {
    const activePts = activeStrokeRef.current;
    const pool = layersRef.current;
    const layout = layoutRef.current;
    if (!activePts || activePts.length === 0 || !pool || !layout) return;

    const clusters = clustersRef.current;
    const clusterIdx = Math.max(0, clusters.length - 1);
    const strokeIdx = clusters[clusterIdx]?.strokes.length ?? 0;
    const dpr = dprRef.current;
    const liveCtx = pool.live.getContext("2d");
    if (!liveCtx) return;

    liveCtx.setTransform(1, 0, 0, 1, 0, 0);
    liveCtx.clearRect(0, 0, layout.W * dpr, layout.H * dpr);

    const strokeItem = convertHandStrokeToGesture(
      activePts,
      cell,
      dials.speed,
      true,
    );
    let ink = inkLevelRef.current;
    if (ink < refillThreshold) ink = initialInk;

    clipToPaper(liveCtx, () => {
      liveCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderBrushStroke({
        ctx: liveCtx,
        gesture: strokeItem.gesture,
        dials: {
          weight: strokeItem.weight ?? dials.weight,
          wetness: dials.wetness,
          speed: strokeItem.speed,
        },
        strokeSeed: strokeSeedFor(clusterIdx, strokeIdx, true),
        baseHalfWidth: 0.034 * cell,
        initialInk: ink,
        reservoirSpan,
      });
    });
  };

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (isMorphingRef.current) return;
    if (playbackRef.current) playbackRef.current.cancel = true;
    event.preventDefault();
    try {
      displayCanvasRef.current?.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture may not be supported on synthetic events.
    }

    const pt = toCanvasPoint(event.clientX, event.clientY, event.pressure);
    if (isSceneSettled()) {
      pendingTapRef.current = {
        point: pt,
        clientX: event.clientX,
        clientY: event.clientY,
      };
      return;
    }

    if (sourceModeRef.current === "typed") resetToFreehand();
    selectOrCreateCluster(pt);
    strokeStartMsRef.current = performance.now();
    activeStrokeRef.current = [{ ...pt, t: 0 }];
    compositeDisplay(false);
  };

  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    const pending = pendingTapRef.current;
    if (pending) {
      const movedPt = toCanvasPoint(
        event.clientX,
        event.clientY,
        event.pressure,
      );
      if (
        Math.hypot(movedPt.x - pending.point.x, movedPt.y - pending.point.y) > 4
      ) {
        pendingTapRef.current = null;
        if (sourceModeRef.current === "typed") resetToFreehand();
        const startPt = toCanvasPoint(
          pending.clientX,
          pending.clientY,
          event.pressure,
        );
        selectOrCreateCluster(startPt);
        strokeStartMsRef.current = performance.now();
        activeStrokeRef.current = [{ ...startPt, t: 0 }, movedPt];
      }
      return;
    }

    if (!activeStrokeRef.current) return;
    const coalesced = event.nativeEvent.getCoalescedEvents
      ? event.nativeEvent.getCoalescedEvents()
      : [];
    if (coalesced.length > 1) {
      for (const sample of coalesced) {
        activeStrokeRef.current.push(
          toCanvasPoint(sample.clientX, sample.clientY, sample.pressure),
        );
      }
    } else {
      activeStrokeRef.current.push(
        toCanvasPoint(event.clientX, event.clientY, event.pressure),
      );
    }

    if (!liveRafQueuedRef.current) {
      liveRafQueuedRef.current = true;
      requestAnimationFrame(() => {
        liveRafQueuedRef.current = false;
        if (activeStrokeRef.current) {
          renderLiveStroke();
          compositeDisplay(true);
        }
      });
    }
  };

  const handlePointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    if (pendingTapRef.current) {
      pendingTapRef.current = null;
      if (modelsRef.current.length > 0) playWriteOn(strokeOrder);
      return;
    }

    const stroke = activeStrokeRef.current;
    if (!stroke) return;
    const endPt = toCanvasPoint(event.clientX, event.clientY, event.pressure);
    const last = stroke[stroke.length - 1];
    if (Math.hypot(endPt.x - last.x, endPt.y - last.y) > 0.5) {
      stroke.push(endPt);
    }
    if (stroke.length === 1) {
      stroke.push({
        x: stroke[0].x + 1.5,
        y: stroke[0].y + 2,
        t: stroke[0].t + 30,
      });
    }
    activeStrokeRef.current = null;

    const clusters = clustersRef.current;
    const latest = clusters[clusters.length - 1];
    if (!latest) return;

    latest.strokes.push(stroke);
    latest.candidates = recognizeYorubaStrokes(latest.strokes, letterCase, 5);
    setTotalStrokeCount(clusters.reduce((sum, c) => sum + c.strokes.length, 0));
    rebuildAndDisplay();
    forceRefreshUi();
    emitStateChange();
  };

  const handleUndo = () => {
    if (isMorphingRef.current) return;
    if (playbackRef.current) playbackRef.current.cancel = true;
    const clusters = clustersRef.current;
    if (clusters.length === 0) return;

    const latest = clusters[clusters.length - 1];
    if (latest.acceptedLetterId) {
      latest.acceptedLetterId = null;
      latest.acceptedCase = null;
      latest.acceptedSeq = null;
      latest.glyphData = null;
      latest.placed = null;
      latest.deviated = null;
    } else {
      latest.strokes.pop();
      if (latest.strokes.length === 0) {
        clusters.pop();
      } else {
        latest.candidates = recognizeYorubaStrokes(
          latest.strokes,
          letterCase,
          5,
        );
      }
    }

    if (getActiveClusterIndices(clustersRef.current).length <= 1) {
      lockedDirRef.current = null;
    }
    setTotalStrokeCount(clusters.reduce((sum, c) => sum + c.strokes.length, 0));
    setHoveredClusterSlot(null);
    forceRefreshUi();
    rebuildAndDisplay();
    emitStateChange();
  };

  const handleClear = () => {
    if (isMorphingRef.current) return;
    if (playbackRef.current) playbackRef.current.cancel = true;
    clustersRef.current = [];
    lockedDirRef.current = null;
    setTotalStrokeCount(0);
    setHoveredClusterSlot(null);
    if (sourceModeRef.current === "typed") {
      sourceModeRef.current = "hand";
      onDrawStart();
    }
    rebuildAndDisplay();
    forceRefreshUi();
    onStateChange({
      strokes: [],
      accepted: null,
      playable: false,
      dir: null,
      chars: 0,
    });
  };

  const clusters = clustersRef.current;
  const filledIndices = getActiveClusterIndices(clustersRef.current);
  const hasHandAccepted = clusters.some((c) => c.acceptedLetterId !== null);
  const canUndo = totalStrokeCount > 0 || hasHandAccepted;
  const canClear =
    totalStrokeCount > 0 || hasHandAccepted || typedGestures.length > 0;
  const showCandidates =
    sourceModeRef.current === "hand" &&
    filledIndices.length > 0 &&
    filledIndices.some(
      (idx) => getClusterSelectedCandidate(clusters[idx]) !== null,
    );

  const isPlaque = surfaceOpts.surface === "plaque";
  const overlayInkColor = (alpha: number) =>
    isPlaque
      ? `rgba(242, 237, 225, ${Math.min(1, alpha + 0.25)})`
      : `rgba(33, 29, 24, ${alpha})`;

  const hoveredCluster =
    hoveredClusterSlot !== null &&
    filledIndices[hoveredClusterSlot] !== undefined
      ? clusters[filledIndices[hoveredClusterSlot]]
      : null;
  const hoveredAlternates = hoveredCluster
    ? hoveredCluster.candidates
        .filter(
          (cand) =>
            cand.letterId !==
            getClusterSelectedCandidate(hoveredCluster)?.letterId,
        )
        .slice(0, 4)
    : [];

  const hasOrderDeviations = clusters.some(
    (c) => c.acceptedLetterId && c.deviated && c.deviated.length > 0,
  );

  // Active letter for the bottom phonetics / IPA & example word bar
  const activePhoneticEntry = (() => {
    if (sourceModeRef.current === "typed" && typedTokens.length > 0) {
      const latestToken = typedTokens[typedTokens.length - 1];
      return {
        display: latestToken.display,
        entry: YORUBA_LETTER_BY_ID[latestToken.letterId],
      };
    }
    const latestAccepted = clusters.reduce<DrawnCluster | null>(
      (best, cluster) =>
        cluster.acceptedLetterId &&
        cluster.acceptedSeq !== null &&
        (!best || (best.acceptedSeq ?? -1) < cluster.acceptedSeq)
          ? cluster
          : best,
      null,
    );
    if (latestAccepted?.acceptedLetterId && latestAccepted.acceptedCase) {
      const entry = YORUBA_LETTER_BY_ID[latestAccepted.acceptedLetterId];
      return {
        display:
          latestAccepted.acceptedCase === "upper" ? entry.upper : entry.lower,
        entry,
      };
    }
    return null;
  })();

  const toolbarButtonStyle = (isActive: boolean) => ({
    font: "inherit",
    letterSpacing: "inherit",
    color: "inherit",
    background: "none",
    border: isCompact
      ? "none"
      : `1px solid ${isActive ? THEME.hairline : "transparent"}`,
    borderRadius: isCompact ? undefined : 999,
    cursor: isActive ? "pointer" : "default",
    padding: isCompact ? "11px 8px" : isTouch ? "11px 14px" : "5px 12px",
    minHeight: isTouch ? 44 : undefined,
    opacity: isActive ? 1 : 0.3,
  });

  return (
    <div style={{ width: layoutRef.current?.W ?? baseWidth, maxWidth: "100%" }}>
      <div style={{ position: "relative" }}>
        <canvas
          ref={(el) => {
            displayCanvasRef.current = el;
            canvasElRef.current = el;
          }}
          aria-label="Yoruba calligraphy practice canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            width: "100%",
            height: "auto",
            display: "block",
            boxShadow: `0 0 0 1px ${THEME.hairline}`,
            cursor: "crosshair",
            touchAction: "none",
          }}
        />

        {showCandidates && (
          <div
            role="toolbar"
            aria-label="Recognized Yoruba letter candidates"
            onMouseLeave={() => setHoveredClusterSlot(null)}
            style={{
              position: "absolute",
              top: isCompact ? 6 : 10,
              right: isCompact ? 8 : 12,
              textAlign: "right",
              zIndex: 16,
            }}
          >
            <div
              style={{ display: "flex", gap: 4, justifyContent: "flex-end" }}
            >
              {filledIndices.map((clusterIdx, slotIdx) => {
                const candidate = getClusterSelectedCandidate(
                  clusters[clusterIdx],
                );
                if (!candidate) return null;
                const isHovered = hoveredClusterSlot === slotIdx;
                return (
                  <button
                    key={clusterIdx}
                    type="button"
                    onMouseEnter={() => setHoveredClusterSlot(slotIdx)}
                    onClick={() => void acceptAllClusters()}
                    title="Click or press Enter to write in canonical calligraphy"
                    style={{
                      fontFamily: THEME.serifFont,
                      fontSize: isCompact ? 18 : isTouch ? 28 : 24,
                      lineHeight: 1.15,
                      color: isHovered
                        ? overlayInkColor(0.7)
                        : overlayInkColor(0.42),
                      background: "none",
                      border: "none",
                      borderBottom: isHovered
                        ? `1px solid ${overlayInkColor(0.28)}`
                        : "1px solid transparent",
                      cursor: "pointer",
                      padding: isCompact
                        ? "6px 6px 4px"
                        : isTouch
                          ? "10px 10px 8px"
                          : "2px 4px 0",
                    }}
                  >
                    {candidate.display}
                  </button>
                );
              })}
            </div>

            {hoveredCluster && hoveredAlternates.length > 0 && (
              <div
                style={{
                  display: "flex",
                  gap: 4,
                  justifyContent: "flex-end",
                  marginTop: 3,
                }}
              >
                {hoveredAlternates.map((alt) => (
                  <button
                    key={alt.letterId}
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      void acceptSingleCluster(hoveredCluster, alt);
                    }}
                    title={`Write as ${alt.display}`}
                    style={{
                      fontFamily: THEME.serifFont,
                      fontSize: isCompact ? 12 : 16,
                      color: overlayInkColor(0.36),
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      padding: "2px 4px",
                    }}
                  >
                    {alt.display}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div
        style={{
          display: "flex",
          flexWrap: isCompact ? "nowrap" : undefined,
          justifyContent: isCompact ? "space-between" : undefined,
          gap: isTouch ? 10 : 8,
          alignItems: "center",
          marginTop: 8,
          fontSize: isTouch ? 12 : 10.5,
          letterSpacing: "0.08em",
          color: THEME.mutedInk,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: isTouch ? 10 : 8,
          }}
        >
          <button
            type="button"
            onClick={handleUndo}
            disabled={!canUndo}
            style={toolbarButtonStyle(canUndo)}
          >
            undo
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={!canClear}
            style={toolbarButtonStyle(canClear)}
          >
            clear
          </button>
          {isCompact && totalStrokeCount > 0 && <span>{totalStrokeCount}</span>}
        </div>
        {!isCompact && totalStrokeCount > 0 && (
          <span style={{ marginLeft: "auto" }}>{totalStrokeCount}</span>
        )}
        {toolbarExtra}
      </div>

      {showPhonetics && (
        <div
          style={{
            marginTop: 7,
            fontSize: 10.5,
            lineHeight: "15px",
            letterSpacing: "0.05em",
            color: THEME.mutedInk,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            maxWidth: "100%",
            opacity: activePhoneticEntry ? 1 : 0,
            transition: "opacity 0.15s ease",
          }}
        >
          {activePhoneticEntry ? (
            <>
              <span
                style={{
                  fontFamily: THEME.serifFont,
                  fontSize: 12,
                  color: THEME.ink,
                }}
              >
                {activePhoneticEntry.display}
              </span>
              {" · /"}
              {activePhoneticEntry.entry.ipa}
              {"/ · "}
              {activePhoneticEntry.entry.exampleWord} (
              {activePhoneticEntry.entry.exampleMeaning})
            </>
          ) : (
            "\u00A0"
          )}
        </div>
      )}

      {hasOrderDeviations && isSceneSettled() && (
        <div
          style={{
            marginTop: 7,
            fontSize: 10,
            letterSpacing: "0.06em",
            color: THEME.mutedInk,
          }}
        >
          written in a different stroke order ·{" "}
          <button
            type="button"
            onClick={() => {
              const map = new Map<number, Set<number>>();
              clusters.forEach((cluster, idx) => {
                if (cluster.deviated?.length) {
                  map.set(idx, new Set(cluster.deviated));
                }
              });
              playWriteOn(true, map);
            }}
            style={{
              font: "inherit",
              letterSpacing: "inherit",
              color: "inherit",
              background: "none",
              border: "none",
              padding: 0,
              cursor: "pointer",
              textDecoration: "underline",
              textDecorationStyle: "dotted",
              textUnderlineOffset: 3,
            }}
          >
            show me
          </button>
        </div>
      )}
    </div>
  );
}
