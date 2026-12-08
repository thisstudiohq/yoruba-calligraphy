import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { YORUBA_ALPHABET } from "../yoruba/alphabet";
import { parseYorubaInput } from "../yoruba/parser";
import { getAllCaseGlyphs, getGlyphStrokeData } from "../yoruba/strokes";

const EXPECTED_UPPER = [
  "A",
  "B",
  "D",
  "E",
  "Ẹ",
  "F",
  "G",
  "Gb",
  "H",
  "I",
  "J",
  "K",
  "L",
  "M",
  "N",
  "O",
  "Ọ",
  "P",
  "R",
  "S",
  "Ṣ",
  "T",
  "U",
  "W",
  "Y",
];

const EXPECTED_LOWER = EXPECTED_UPPER.map((letter) => letter.toLowerCase());

describe("Official Yoruba alphabet", () => {
  test("contains all 25 official Nigerian Yoruba letters in order", () => {
    assert.equal(YORUBA_ALPHABET.length, 25);
    assert.deepEqual(
      YORUBA_ALPHABET.map((entry) => entry.upper),
      EXPECTED_UPPER,
    );
    assert.deepEqual(
      YORUBA_ALPHABET.map((entry) => entry.lower),
      EXPECTED_LOWER,
    );
  });

  test("provides valid multi-point stroke geometry for all 50 upper and lower glyphs", () => {
    for (const letterCase of ["upper", "lower"] as const) {
      const glyphs = getAllCaseGlyphs(letterCase);
      assert.equal(glyphs.length, 25);
      for (const glyph of glyphs) {
        assert.ok(glyph.strokes.length >= 1);
        for (const stroke of glyph.strokes) {
          assert.ok(stroke.points.length >= 2);
          for (const [x, y] of stroke.points) {
            assert.ok(x >= 0 && x <= 1000);
            assert.ok(y >= 0 && y <= 1000);
          }
        }
      }
    }
  });

  test("adds tone diacritic stroke when tone-marked vowel is requested", () => {
    const plainUpper = getGlyphStrokeData("Ọ", "upper", "mid");
    const highUpper = getGlyphStrokeData("Ọ", "upper", "high");
    const plainLower = getGlyphStrokeData("Ọ", "lower", "mid");
    const lowLower = getGlyphStrokeData("Ọ", "lower", "low");
    assert.equal(highUpper.strokes.length, plainUpper.strokes.length + 1);
    assert.equal(lowLower.strokes.length, plainLower.strokes.length + 1);
  });
});

describe("parseYorubaInput", () => {
  test("tokenizes Gb and gb as a single Yoruba digraph letter", () => {
    const upperResult = parseYorubaInput("Gbà", "upper");
    assert.equal(upperResult.invalid.length, 0);
    assert.deepEqual(
      upperResult.tokens.map((t) => t.letterId),
      ["Gb", "A"],
    );
    assert.equal(upperResult.tokens[0].display, "Gb");
    assert.equal(upperResult.tokens[1].tone, "low");

    const lowerResult = parseYorubaInput("gba", "lower");
    assert.deepEqual(
      lowerResult.tokens.map((t) => t.display),
      ["gb", "a"],
    );
  });

  test("handles both NFC and NFD underdot letters (Ẹ, Ọ, Ṣ)", () => {
    const nfc = parseYorubaInput("ẸỌṢ", "upper");
    const nfd = parseYorubaInput("ẸỌṢ".normalize("NFD"), "upper");
    assert.deepEqual(
      nfc.tokens.map((t) => t.letterId),
      ["Ẹ", "Ọ", "Ṣ"],
    );
    assert.deepEqual(
      nfd.tokens.map((t) => t.letterId),
      ["Ẹ", "Ọ", "Ṣ"],
    );
  });

  test("flags non-Yoruba letters with helpful suggestions", () => {
    const parsed = parseYorubaInput("cqvxz", "lower");
    assert.equal(parsed.tokens.length, 0);
    assert.deepEqual(
      parsed.invalid.map((item) => item.rawChar),
      ["c", "q", "v", "x", "z"],
    );
    assert.equal(parsed.invalid[0].suggestion, "K or Ṣ");
  });

  test("truncates input beyond maxLetters", () => {
    const parsed = parseYorubaInput("Yorùbá", "upper", 4);
    assert.equal(parsed.tokens.length, 4);
    assert.equal(parsed.wasTruncated, true);
  });
});
