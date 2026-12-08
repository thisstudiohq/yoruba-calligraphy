import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { HandStroke } from "../brush/types";
import {
  detectStrokeOrderDeviations,
  recognizeYorubaStrokes,
} from "../recognition/matcher";
import { getGlyphStrokeData } from "../yoruba/strokes";
import type { YorubaCase, YorubaLetterId } from "../yoruba/types";

function toSimulatedHandStrokes(
  letterId: YorubaLetterId,
  letterCase: YorubaCase,
): HandStroke[] {
  const glyph = getGlyphStrokeData(letterId, letterCase, "mid");
  return glyph.strokes.map((stroke) =>
    stroke.points.map(([x, y], idx) => ({
      x: x * 0.4 + 100,
      y: y * 0.4 + 100,
      t: idx * 20,
    })),
  );
}

describe("Yoruba handwriting recognizer", () => {
  test("recognizes key Yoruba uppercase letters including underdots and Gb", () => {
    const sampleIds: readonly YorubaLetterId[] = [
      "A",
      "E",
      "Ẹ",
      "G",
      "Gb",
      "O",
      "Ọ",
      "S",
      "Ṣ",
      "Y",
    ];

    for (const id of sampleIds) {
      const strokes = toSimulatedHandStrokes(id, "upper");
      const matches = recognizeYorubaStrokes(strokes, "upper", 5);
      assert.ok(matches.length > 0);
      assert.equal(matches[0].letterId, id);
    }
  });

  test("distinguishes lowercase underdot letters from plain vowels/consonants", () => {
    for (const id of ["E", "Ẹ", "O", "Ọ", "S", "Ṣ", "Gb"] as const) {
      const strokes = toSimulatedHandStrokes(id, "lower");
      const matches = recognizeYorubaStrokes(strokes, "lower", 5);
      assert.equal(matches[0].letterId, id);
    }
  });

  test("detects reversed stroke order via detectStrokeOrderDeviations", () => {
    const glyph = getGlyphStrokeData("A", "upper", "mid");
    const canonicalStrokes = toSimulatedHandStrokes("A", "upper");
    assert.equal(detectStrokeOrderDeviations(canonicalStrokes, glyph), null);

    const reversedStrokes = [...canonicalStrokes].reverse();
    const deviations = detectStrokeOrderDeviations(reversedStrokes, glyph);
    assert.ok(deviations !== null && deviations.length > 0);
  });
});
