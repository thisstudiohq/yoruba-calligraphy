import type { PaperSurface, StrokeOrderOverlay } from "../brush/types";

export interface CanvasInfoSnapshot {
  readonly W: number;
  readonly H: number;
  readonly surface: PaperSurface;
  readonly reading: string;
  readonly strokes: number;
}

export interface ExportTimeline {
  readonly W: number;
  readonly H: number;
  readonly dpr: number;
  readonly total: number;
  readonly renderAt: (ctx: CanvasRenderingContext2D, timeMs: number) => void;
}

export interface ExportedStrokeAsset {
  readonly url: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly median: readonly (readonly [number, number])[];
  readonly pen: number;
  readonly dur: number;
}

export interface ExportedPieceAssets {
  readonly W: number;
  readonly H: number;
  readonly bg: string | null;
  readonly strokes: readonly ExportedStrokeAsset[];
  readonly gap: number;
  readonly tail: number;
  readonly teach: StrokeOrderOverlay | null;
  readonly slotOf: Readonly<Record<string, number>>;
}

export interface CanvasExportApi {
  readonly info: () => CanvasInfoSnapshot | null;
  readonly still: (
    scale: number,
    includeSurface: boolean,
  ) => HTMLCanvasElement | null;
  readonly withTimeline: <T>(
    options: {
      readonly scale: number;
      readonly withGuide: boolean;
      readonly surface: boolean;
    },
    callback: (timeline: ExportTimeline) => Promise<T>,
  ) => Promise<T | null>;
  readonly assets: (
    scale: number,
    includeSurface: boolean,
    includeTeach?: boolean,
  ) => ExportedPieceAssets | null;
}

export type ExportTab = "image" | "svg" | "video" | "code";
export type ExportGround = "surface" | "ink";
export type ImageFormat = "png" | "jpeg";
export type VideoFormat = "mp4" | "webm";
export type AnimationStyle = "write-on" | "trace";
export type CodeMotion = "animated" | "static";
