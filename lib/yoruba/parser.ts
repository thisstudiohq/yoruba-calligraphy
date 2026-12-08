import { STUDIO_LIMITS } from "../theme";
import { NON_YORUBA_SUGGESTIONS } from "./alphabet";
import { buildGlyphKey, formatYorubaDisplay } from "./strokes";
import type {
  InvalidYorubaInput,
  ParsedYorubaToken,
  ToneMark,
  YorubaCase,
  YorubaLetterId,
  YorubaParseResult,
} from "./types";

const COMBINING_DOT_BELOW = "\u0323";
const COMBINING_VERTICAL_LINE_BELOW = "\u0329";
const COMBINING_ACUTE = "\u0301";
const COMBINING_GRAVE = "\u0300";
const COMBINING_MACRON = "\u0304";
const COMBINING_MARK_REGEX = /\p{M}/u;

const TONE_ELIGIBLE_IDS = new Set<YorubaLetterId>([
  "A",
  "E",
  "Ẹ",
  "I",
  "M",
  "N",
  "O",
  "Ọ",
  "U",
]);

const BASE_TO_LETTER_ID: Readonly<Record<string, YorubaLetterId>> = {
  a: "A",
  b: "B",
  d: "D",
  e: "E",
  f: "F",
  g: "G",
  h: "H",
  i: "I",
  j: "J",
  k: "K",
  l: "L",
  m: "M",
  n: "N",
  o: "O",
  p: "P",
  r: "R",
  s: "S",
  t: "T",
  u: "U",
  w: "W",
  y: "Y",
};

const UNDERDOT_TO_LETTER_ID: Readonly<Record<string, YorubaLetterId>> = {
  e: "Ẹ",
  o: "Ọ",
  s: "Ṣ",
};

interface GraphemeCluster {
  readonly raw: string;
  readonly baseChar: string;
  readonly marks: string;
}

function splitGraphemeClusters(input: string): GraphemeCluster[] {
  const decomposed = input.normalize("NFD");
  const clusters: GraphemeCluster[] = [];

  for (const ch of decomposed) {
    if (COMBINING_MARK_REGEX.test(ch)) {
      const previous = clusters[clusters.length - 1];
      if (previous) {
        clusters[clusters.length - 1] = {
          raw: (previous.raw + ch).normalize("NFC"),
          baseChar: previous.baseChar,
          marks: previous.marks + ch,
        };
      }
      continue;
    }
    clusters.push({ raw: ch, baseChar: ch, marks: "" });
  }
  return clusters;
}

function extractToneMark(marks: string): ToneMark {
  if (marks.includes(COMBINING_ACUTE)) return "high";
  if (marks.includes(COMBINING_GRAVE)) return "low";
  if (marks.includes(COMBINING_MACRON)) return "mid";
  return "mid";
}

function hasUnderdotMark(marks: string): boolean {
  return (
    marks.includes(COMBINING_DOT_BELOW) ||
    marks.includes(COMBINING_VERTICAL_LINE_BELOW)
  );
}

function detectCase(baseChar: string, fallbackCase: YorubaCase): YorubaCase {
  const upper = baseChar.toUpperCase();
  const lower = baseChar.toLowerCase();
  if (upper !== lower) {
    return baseChar === upper ? "upper" : "lower";
  }
  return fallbackCase;
}

export function parseYorubaInput(
  rawInput: string,
  defaultCase: YorubaCase = "upper",
  maxLetters: number = STUDIO_LIMITS.maxTypedLetters,
): YorubaParseResult {
  const clusters = splitGraphemeClusters(rawInput);
  const tokens: ParsedYorubaToken[] = [];
  const invalid: InvalidYorubaInput[] = [];
  const seenInvalid = new Set<string>();
  let wasTruncated = false;

  let index = 0;
  while (index < clusters.length) {
    const current = clusters[index];
    if (/\s/.test(current.baseChar) || current.baseChar === "-") {
      index += 1;
      continue;
    }

    const baseLower = current.baseChar.toLowerCase();
    const underdot = hasUnderdotMark(current.marks);
    const nextCluster = clusters[index + 1];

    // Check for the official Yoruba digraph "Gb" / "gb"
    if (
      baseLower === "g" &&
      !underdot &&
      nextCluster &&
      nextCluster.baseChar.toLowerCase() === "b" &&
      !hasUnderdotMark(nextCluster.marks)
    ) {
      if (tokens.length >= maxLetters) {
        wasTruncated = true;
        break;
      }
      const letterCase = detectCase(current.baseChar, defaultCase);
      tokens.push({
        display: formatYorubaDisplay("Gb", letterCase, "mid"),
        letterId: "Gb",
        letterCase,
        tone: "mid",
        glyphKey: buildGlyphKey("Gb", letterCase, "mid"),
      });
      index += 2;
      continue;
    }

    const letterId = underdot
      ? UNDERDOT_TO_LETTER_ID[baseLower]
      : BASE_TO_LETTER_ID[baseLower];

    if (!letterId) {
      if (!seenInvalid.has(current.raw)) {
        seenInvalid.add(current.raw);
        invalid.push({
          rawChar: current.raw,
          reason: "not in the official Yoruba alphabet",
          suggestion: NON_YORUBA_SUGGESTIONS[baseLower] ?? null,
        });
      }
      index += 1;
      continue;
    }

    if (tokens.length >= maxLetters) {
      wasTruncated = true;
      break;
    }

    const letterCase = detectCase(current.baseChar, defaultCase);
    const rawTone = extractToneMark(current.marks);
    const tone: ToneMark = TONE_ELIGIBLE_IDS.has(letterId) ? rawTone : "mid";

    tokens.push({
      display: formatYorubaDisplay(letterId, letterCase, tone),
      letterId,
      letterCase,
      tone,
      glyphKey: buildGlyphKey(letterId, letterCase, tone),
    });
    index += 1;
  }

  return { tokens, invalid, wasTruncated };
}
