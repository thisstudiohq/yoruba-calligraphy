export const THEME = {
  backdrop: "#f2ede1",
  paper: "#f6f1e5",
  ink: "#211d18",
  mutedInk: "#6b645a",
  subtleInk: "#8f887c",
  hairline: "#d8d0be",
  borderSubtle: "rgba(33, 29, 24, 0.12)",
  borderTint: "rgba(33, 29, 24, 0.045)",
  vermilion: "#c25a48",
  error: "#b03a2e",
  plaqueFrame: "#3d3126",
  plaqueInnerBorder: "#5a4a37",
  squareMount: "#cbc3b2",
  squareBorder: "#a49f93",
  serifFont: "Georgia, 'Times New Roman', serif",
  monoFont: "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, monospace",
} as const;

export const STUDIO_LIMITS = {
  maxTypedLetters: 4,
  maxDrawnClusters: 4,
  desktopCellSize: 460,
  minSeed: 1,
  maxSeed: 99,
  defaultWeight: 0.55,
  defaultWetness: 0.42,
  defaultSpeed: 0.38,
  defaultFormality: 0.88,
  defaultSeed: 7,
  defaultInkOpacity: 0.18,
} as const;

export interface BrushPreset {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly weight: number;
  readonly wetness: number;
  readonly speed: number;
  readonly formality: number;
}

export const BRUSH_PRESETS: readonly BrushPreset[] = [
  {
    id: "bold",
    label: "Kíkún",
    description: "Bold, saturated ink",
    weight: 0.72,
    wetness: 0.3,
    speed: 0.35,
    formality: 0.85,
  },
  {
    id: "light",
    label: "Fẹ́lẹ́",
    description: "Fine, delicate strokes",
    weight: 0.38,
    wetness: 0.25,
    speed: 0.4,
    formality: 0.85,
  },
  {
    id: "dry",
    label: "Gbígbẹ",
    description: "Dry-brush bristle texture",
    weight: 0.5,
    wetness: 0.08,
    speed: 0.55,
    formality: 0.7,
  },
  {
    id: "wet",
    label: "Tútù",
    description: "Wet ink with soft halos",
    weight: 0.55,
    wetness: 0.78,
    speed: 0.3,
    formality: 0.85,
  },
  {
    id: "formal",
    label: "Ìbílẹ̀",
    description: "Crisp formal script",
    weight: 0.55,
    wetness: 0.42,
    speed: 0.25,
    formality: 1.0,
  },
] as const;
