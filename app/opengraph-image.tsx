import { ImageResponse } from "next/og";
import { siteConfig } from "@/config/site";
import { THEME } from "@/lib/theme";
import { UPPER_YORUBA_STROKES } from "@/lib/yoruba/strokes-upper";
import type { MedianPoint, YorubaLetterId } from "@/lib/yoruba/types";

export const alt = `${siteConfig.name} — ${siteConfig.tagline}`;
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

const FEATURED_LETTERS: readonly YorubaLetterId[] = ["Ẹ", "Gb", "Ọ", "Ṣ"];

function toSvgPath(points: readonly MedianPoint[]): string {
  return points
    .map(([x, y], idx) => `${idx === 0 ? "M" : "L"} ${x} ${y}`)
    .join(" ");
}

function GlyphPreview({ letterId }: { readonly letterId: YorubaLetterId }) {
  const strokes = UPPER_YORUBA_STROKES[letterId];
  return (
    <div
      style={{
        width: 132,
        height: 132,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: THEME.backdrop,
        border: `1px solid ${THEME.hairline}`,
      }}
    >
      <svg
        aria-hidden="true"
        width="108"
        height="108"
        viewBox="0 0 1000 1000"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {strokes.map((stroke) => {
          const pathD = toSvgPath(stroke.points);
          return (
            <path
              key={pathD}
              d={pathD}
              stroke={THEME.ink}
              strokeWidth={stroke.role === "dot" ? 72 : 54}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        })}
      </svg>
    </div>
  );
}

export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        background: THEME.backdrop,
        color: THEME.ink,
        padding: "48px 64px",
      }}
    >
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "space-between",
          background: THEME.paper,
          border: `2px solid ${THEME.hairline}`,
          padding: "44px 56px",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            fontSize: 18,
            letterSpacing: "0.18em",
            textTransform: "uppercase",
            color: THEME.vermilion,
          }}
        >
          <span>ABIDI YORUBA</span>
          <span>·</span>
          <span>25 OFFICIAL LETTERS</span>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 14,
          }}
        >
          <div
            style={{
              fontSize: 70,
              fontFamily: "Georgia, serif",
              fontWeight: 400,
              letterSpacing: "-0.01em",
              color: THEME.ink,
            }}
          >
            Tadawa · Yoruba Ink
          </div>
          <div
            style={{
              fontSize: 22,
              color: THEME.mutedInk,
              textAlign: "center",
              maxWidth: 820,
            }}
          >
            Write, trace, and study the official Yoruba alphabet with a
            procedural calligraphy brush engine.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 24,
            paddingTop: 18,
            borderTop: `1px solid ${THEME.hairline}`,
            width: "100%",
          }}
        >
          {FEATURED_LETTERS.map((letterId) => (
            <GlyphPreview key={letterId} letterId={letterId} />
          ))}
        </div>
      </div>
    </div>,
    { ...size },
  );
}
