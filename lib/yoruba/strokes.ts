import { YORUBA_ALPHABET, YORUBA_LETTER_BY_ID } from "./alphabet";
import { LOWER_YORUBA_STROKES } from "./strokes-lower";
import { UPPER_YORUBA_STROKES } from "./strokes-upper";
import type {
  GlyphStrokeData,
  MedianStroke,
  ToneMark,
  YorubaCase,
  YorubaLetterId,
} from "./types";

const HIGH_TONE_UPPER: MedianStroke = {
  role: "diacritic",
  points: [
    [555, 38],
    [515, 72],
    [475, 102],
  ],
};

const LOW_TONE_UPPER: MedianStroke = {
  role: "diacritic",
  points: [
    [445, 38],
    [485, 72],
    [525, 102],
  ],
};

const HIGH_TONE_LOWER: MedianStroke = {
  role: "diacritic",
  points: [
    [558, 255],
    [516, 294],
    [474, 330],
  ],
};

const LOW_TONE_LOWER: MedianStroke = {
  role: "diacritic",
  points: [
    [442, 255],
    [484, 294],
    [526, 330],
  ],
};

const COMBINING_ACUTE = "\u0301";
const COMBINING_GRAVE = "\u0300";

export function formatYorubaDisplay(
  letterId: YorubaLetterId,
  letterCase: YorubaCase,
  tone: ToneMark = "mid",
): string {
  const entry = YORUBA_LETTER_BY_ID[letterId];
  const base = letterCase === "upper" ? entry.upper : entry.lower;
  if (tone === "mid") return base;
  const combiningMark = tone === "high" ? COMBINING_ACUTE : COMBINING_GRAVE;
  return (base + combiningMark).normalize("NFC");
}

function getToneDiacriticStroke(
  letterId: YorubaLetterId,
  letterCase: YorubaCase,
  tone: ToneMark,
): MedianStroke | null {
  if (tone === "mid") return null;
  if (letterCase === "upper" || letterId === "I") {
    return tone === "high" ? HIGH_TONE_UPPER : LOW_TONE_UPPER;
  }
  return tone === "high" ? HIGH_TONE_LOWER : LOW_TONE_LOWER;
}

export function buildGlyphKey(
  letterId: YorubaLetterId,
  letterCase: YorubaCase,
  tone: ToneMark = "mid",
): string {
  return `${letterCase}:${letterId}:${tone}`;
}

export function getGlyphStrokeData(
  letterId: YorubaLetterId,
  letterCase: YorubaCase,
  tone: ToneMark = "mid",
): GlyphStrokeData {
  const baseStrokes =
    letterCase === "upper"
      ? UPPER_YORUBA_STROKES[letterId]
      : LOWER_YORUBA_STROKES[letterId];

  // For lowercase 'i' with a tone mark, replace the tittle dot with the tone accent
  // above x-height so the mark reads clearly like standard Yoruba orthography.
  const adjustedBase =
    letterCase === "lower" && letterId === "I" && tone !== "mid"
      ? baseStrokes.slice(0, 1)
      : baseStrokes;

  const toneStroke = getToneDiacriticStroke(letterId, letterCase, tone);
  const strokes = toneStroke ? [...adjustedBase, toneStroke] : adjustedBase;

  return {
    glyphKey: buildGlyphKey(letterId, letterCase, tone),
    letterId,
    letterCase,
    tone,
    display: formatYorubaDisplay(letterId, letterCase, tone),
    strokes,
  };
}

export function getAllCaseGlyphs(
  letterCase: YorubaCase,
): readonly GlyphStrokeData[] {
  return YORUBA_ALPHABET.map((entry) =>
    getGlyphStrokeData(entry.id, letterCase, "mid"),
  );
}
