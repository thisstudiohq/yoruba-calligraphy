export type YorubaCase = "upper" | "lower";

export type YorubaLetterId =
  | "A"
  | "B"
  | "D"
  | "E"
  | "Ẹ"
  | "F"
  | "G"
  | "Gb"
  | "H"
  | "I"
  | "J"
  | "K"
  | "L"
  | "M"
  | "N"
  | "O"
  | "Ọ"
  | "P"
  | "R"
  | "S"
  | "Ṣ"
  | "T"
  | "U"
  | "W"
  | "Y";

export type ToneMark = "high" | "low" | "mid";

export type StrokeRole = "stem" | "curve" | "bar" | "dot" | "diacritic";

export type MedianPoint = readonly [number, number];

export interface MedianStroke {
  readonly points: readonly MedianPoint[];
  readonly role?: StrokeRole;
}

export interface GlyphStrokeData {
  readonly glyphKey: string;
  readonly letterId: YorubaLetterId;
  readonly letterCase: YorubaCase;
  readonly tone: ToneMark;
  readonly display: string;
  readonly strokes: readonly MedianStroke[];
}

export interface YorubaLetterEntry {
  readonly id: YorubaLetterId;
  readonly upper: string;
  readonly lower: string;
  readonly ipa: string;
  readonly letterName: string;
  readonly exampleWord: string;
  readonly exampleMeaning: string;
  readonly isVowel: boolean;
  readonly hasUnderdot: boolean;
  readonly isDigraph: boolean;
}

export interface ParsedYorubaToken {
  readonly display: string;
  readonly letterId: YorubaLetterId;
  readonly letterCase: YorubaCase;
  readonly tone: ToneMark;
  readonly glyphKey: string;
}

export interface InvalidYorubaInput {
  readonly rawChar: string;
  readonly reason: string;
  readonly suggestion: string | null;
}

export interface YorubaParseResult {
  readonly tokens: readonly ParsedYorubaToken[];
  readonly invalid: readonly InvalidYorubaInput[];
  readonly wasTruncated: boolean;
}
