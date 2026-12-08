import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildCanonicalGestures } from "../brush/gesture";
import { computePaperLayout } from "../brush/layout";
import {
  createSeededRandom,
  hashSeed,
  resampleStrokePoints,
} from "../brush/math";
import {
  buildReactComponentCode,
  buildSvgDocument,
  escapeXml,
} from "../export/exporters";
import type { ExportedPieceAssets } from "../export/types";
import { getGlyphStrokeData } from "../yoruba/strokes";

describe("Brush math and gesture pipeline", () => {
  test("seeded PRNG produces identical sequences for identical seeds", () => {
    const a = createSeededRandom(hashSeed(7, "stroke"));
    const b = createSeededRandom(hashSeed(7, "stroke"));
    const seqA = Array.from({ length: 8 }, () => a());
    const seqB = Array.from({ length: 8 }, () => b());
    assert.deepEqual(seqA, seqB);
  });

  test("resampleStrokePoints preserves endpoints and inserts intermediate points", () => {
    const resampled = resampleStrokePoints(
      [
        { x: 0, y: 0, p: 1, v: 1 },
        { x: 100, y: 0, p: 0.5, v: 0.8 },
      ],
      10,
    );
    assert.equal(resampled.length, 11);
    assert.equal(resampled[0].x, 0);
    assert.equal(resampled[resampled.length - 1].x, 100);
  });

  test("buildCanonicalGestures generates gestures for formal and cursive settings", () => {
    const glyph = getGlyphStrokeData("Gb", "upper", "mid");
    const formal = buildCanonicalGestures(glyph, 460, 0.95);
    const cursive = buildCanonicalGestures(glyph, 460, 0.2);
    assert.equal(formal.length, glyph.strokes.length);
    assert.ok(cursive.length >= 1 && cursive.length <= formal.length);
  });

  test("computePaperLayout produces valid dimensions for all 4 surfaces", () => {
    for (const surface of ["plain", "grid", "square", "plaque"] as const) {
      const layout = computePaperLayout(surface, 460, 2, "x");
      assert.ok(layout.W > 0);
      assert.ok(layout.H > 0);
      assert.equal(layout.places.length, 2);
      if (surface === "grid") {
        assert.equal(layout.cells?.length, 2);
      }
    }
  });
});

describe("Exporters", () => {
  const sampleAssets: ExportedPieceAssets = {
    W: 706,
    H: 706,
    bg: null,
    strokes: [
      {
        url: "data:image/png;base64,AAAA",
        x: 10,
        y: 20,
        w: 100,
        h: 120,
        median: [
          [15, 25],
          [95, 130],
        ],
        pen: 32,
        dur: 520,
      },
    ],
    gap: 90,
    tail: 900,
    teach: null,
    slotOf: { "0:0": 0 },
  };

  test("escapeXml escapes angle brackets and ampersands", () => {
    assert.equal(escapeXml("<script>&\"'"), "&lt;script&gt;&amp;\"'");
  });

  test("buildSvgDocument emits valid SVG structure with stroke layer", () => {
    const svg = buildSvgDocument(sampleAssets, "ink");
    assert.ok(svg.includes('<svg xmlns="http://www.w3.org/2000/svg"'));
    assert.ok(svg.includes('data-stroke="1"'));
    assert.ok(svg.includes("mix-blend-mode:multiply"));
    assert.ok(svg.includes("Tàdáwà · Yorùbá Ink"));
  });

  test("buildReactComponentCode outputs both static and animated components", () => {
    const staticCode = buildReactComponentCode(sampleAssets, {
      animated: false,
      speed: 1,
    });
    const animatedCode = buildReactComponentCode(sampleAssets, {
      animated: true,
      speed: 1.5,
    });
    assert.ok(staticCode.includes("export default function YorubaInkPiece"));
    assert.ok(!staticCode.includes("const SPEED ="));
    assert.ok(animatedCode.includes("const SPEED = 1.5;"));
    assert.ok(animatedCode.includes("requestAnimationFrame"));
  });
});
