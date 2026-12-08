export type StrokeCapEntry = "pressed" | "tapered";
export type StrokeCapExit = "blunt" | "tapered";

export interface StrokePoint {
  x: number;
  y: number;
  p: number;
  v: number;
}

export interface InkPool {
  readonly t: number;
  readonly k: number;
}

export interface BrushGesture {
  readonly pts: readonly StrokePoint[];
  readonly entry: StrokeCapEntry;
  readonly exit: StrokeCapExit;
  readonly pools: readonly InkPool[];
  readonly widthF: number;
}

export interface StrokeRenderItem {
  readonly gesture: BrushGesture;
  readonly speed: number;
  readonly weight?: number;
}

export interface BrushDials {
  readonly weight: number;
  readonly wetness: number;
  readonly speed: number;
  readonly formality: number;
  readonly seed: number;
}

export type PaperSurface = "plain" | "grid" | "square" | "plaque";
export type CanvasMode = "write" | "trace";
export type GuideStyle = "outline" | "centerline";
export type LayoutOrientation = "x" | "y";
export type RenderVersion = "system" | "drawn";

export interface SurfaceOptions {
  readonly surface: PaperSurface;
  readonly mode: CanvasMode;
  readonly guide: GuideStyle;
  readonly inkOpacity: number;
}

export interface RectBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface GlyphPlacement {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

export interface PaperLayout {
  readonly W: number;
  readonly H: number;
  readonly origins: readonly { readonly x: number; readonly y: number }[];
  readonly paper: RectBox;
  readonly surface: PaperSurface;
  readonly cell: number;
  readonly places: readonly GlyphPlacement[];
  readonly cells?: readonly GlyphPlacement[];
}

export interface HandPoint {
  readonly x: number;
  readonly y: number;
  readonly t: number;
  readonly f?: number;
}

export type HandStroke = readonly HandPoint[];

export interface RenderedModel {
  readonly clusterIdx: number;
  readonly origin: { readonly x: number; readonly y: number };
  readonly strokes: readonly StrokeRenderItem[];
  readonly hw: number;
  readonly timings?: readonly number[];
}

export interface StrokeOrderMark {
  readonly mi: number;
  readonly si: number;
  readonly n: number;
  readonly r: number;
  readonly lw: number;
  readonly seal: readonly [number, number];
  readonly origin: readonly [number, number];
  readonly median: readonly (readonly [number, number])[];
}

export interface StrokeOrderOverlay {
  readonly frame: RectBox;
  readonly label: string;
  readonly marks: readonly StrokeOrderMark[];
}

export type StrokePhaseName = "idle" | "upcoming" | "current" | "done";

export interface StrokePhase {
  readonly phase: StrokePhaseName;
  readonly local: number;
}

export interface BoundingBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}
