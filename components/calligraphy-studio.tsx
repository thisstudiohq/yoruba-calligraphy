"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { buildCanonicalGestures } from "@/lib/brush/gesture";
import { computeCanvasBaseWidth } from "@/lib/brush/layout";
import type { LayoutOrientation, PaperSurface } from "@/lib/brush/types";
import type { CanvasExportApi } from "@/lib/export/types";
import { BRUSH_PRESETS, STUDIO_LIMITS, THEME } from "@/lib/theme";
import { parseYorubaInput } from "@/lib/yoruba/parser";
import { getGlyphStrokeData } from "@/lib/yoruba/strokes";
import type { YorubaCase } from "@/lib/yoruba/types";
import {
  CalligraphyCanvas,
  type CanvasStateChange,
} from "./calligraphy-canvas";
import { ControlPanel, type StudioControlsState } from "./control-panel";
import {
  OptionRow,
  PlayButton,
  RangeDial,
  ToggleDot,
} from "./controls/control-primitives";
import { ExportPopover } from "./export-popover";
import { YorubaAlphabetBar } from "./yoruba-alphabet-bar";

type ViewportKind = "desktop" | "tablet" | "phone";
type MobileTabKey = "ink" | "paper" | "teach" | "type";

const MOBILE_TABS: readonly {
  readonly key: MobileTabKey;
  readonly yoruba: string;
  readonly english: string;
}[] = [
  { key: "ink", yoruba: "Tàdáwà", english: "ink" },
  { key: "paper", yoruba: "Pépà", english: "paper" },
  { key: "teach", yoruba: "Ìkọ́ni", english: "teach" },
  { key: "type", yoruba: "Àbídí", english: "type" },
];

const INITIAL_CONTROLS: StudioControlsState = {
  weight: STUDIO_LIMITS.defaultWeight,
  wetness: STUDIO_LIMITS.defaultWetness,
  speed: STUDIO_LIMITS.defaultSpeed,
  formality: STUDIO_LIMITS.defaultFormality,
  seed: STUDIO_LIMITS.defaultSeed,
  surface: "plain",
  letterCase: "upper",
  orientation: null,
  version: "system",
  mode: "write",
  guide: "outline",
  inkOpacity: STUDIO_LIMITS.defaultInkOpacity,
  strokeOrder: false,
  showPhonetics: true,
};

function solveMaxCellSize(availWidth: number, availHeight: number): number {
  let lo = 1;
  let hi = STUDIO_LIMITS.desktopCellSize;
  let best = 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const total = computeCanvasBaseWidth(mid);
    if (total <= availWidth && total <= availHeight) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

function FloatingMinimap({
  canvasElRef,
  isActive,
}: {
  readonly canvasElRef: React.RefObject<HTMLCanvasElement | null>;
  readonly isActive: boolean;
}) {
  const thumbRef = useRef<HTMLCanvasElement | null>(null);
  const [isOffscreen, setIsOffscreen] = useState(false);

  useEffect(() => {
    const source = canvasElRef.current;
    if (!source) return;
    const observer = new IntersectionObserver(
      ([entry]) => setIsOffscreen(entry.intersectionRatio < 0.5),
      { threshold: [0, 0.5, 1] },
    );
    observer.observe(source);
    return () => observer.disconnect();
  }, [canvasElRef]);

  const isVisible = isActive && isOffscreen;

  useEffect(() => {
    if (!isVisible) return;
    const source = canvasElRef.current;
    const target = thumbRef.current;
    if (!source || !target) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    target.width = 96 * dpr;
    target.height = 96 * dpr;
    const ctx = target.getContext("2d");
    if (!ctx) return;

    const mirror = () => {
      ctx.clearRect(0, 0, target.width, target.height);
      ctx.drawImage(
        source,
        0,
        0,
        source.width,
        source.height,
        0,
        0,
        target.width,
        target.height,
      );
    };
    mirror();
    const timer = setInterval(mirror, 150);
    return () => clearInterval(timer);
  }, [canvasElRef, isVisible]);

  return (
    <button
      type="button"
      aria-label="Scroll back to calligraphy canvas"
      onClick={() =>
        canvasElRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        })
      }
      style={{
        position: "fixed",
        top: 16,
        right: 16,
        width: 96,
        height: 96,
        padding: 0,
        border: "none",
        background: THEME.backdrop,
        boxShadow: `0 0 0 1px ${THEME.hairline}`,
        zIndex: 30,
        opacity: isVisible ? 1 : 0,
        pointerEvents: isVisible ? "auto" : "none",
        transition: "opacity 0.15s ease",
        cursor: "pointer",
      }}
    >
      <canvas
        ref={thumbRef}
        style={{ width: "100%", height: "100%", display: "block" }}
      />
    </button>
  );
}

export function CalligraphyStudio() {
  const [typedText, setTypedText] = useState("");
  const [showTryHint, setShowTryHint] = useState(true);
  const [controls, setControls] =
    useState<StudioControlsState>(INITIAL_CONTROLS);
  const [playRequest, setPlayRequest] = useState<{ readonly n: number } | null>(
    null,
  );
  const [isHandPlayable, setIsHandPlayable] = useState(false);
  const [handDir, setHandDir] = useState<LayoutOrientation | null>(null);
  const [handChars, setHandChars] = useState(0);
  const [hasAcceptedHand, setHasAcceptedHand] = useState(false);
  const [viewport, setViewport] = useState<ViewportKind | null>(null);
  const [cellSize, setCellSize] = useState<number | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTabKey | null>(null);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);

  const playCounterRef = useRef(0);
  const exportApiRef = useRef<CanvasExportApi | null>(null);
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const handStateRef = useRef<{ strokeCount: number }>({ strokeCount: 0 });
  const viewportRef = useRef<ViewportKind | null>(null);
  const presetAnimRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const tabletQuery = window.matchMedia("(min-width: 768px)");
    const desktopQuery = window.matchMedia("(min-width: 1060px)");

    const updateLayoutSize = () => {
      const nextKind: ViewportKind = desktopQuery.matches
        ? "desktop"
        : tabletQuery.matches
          ? "tablet"
          : "phone";
      setViewport(nextKind);
      viewportRef.current = nextKind;

      if (nextKind === "desktop") {
        setCellSize(STUDIO_LIMITS.desktopCellSize);
        return;
      }
      if (nextKind === "tablet") {
        setCellSize(
          solveMaxCellSize(window.innerWidth - 272, window.innerHeight - 300),
        );
        return;
      }
      setCellSize(
        solveMaxCellSize(window.innerWidth - 32, window.innerHeight - 281),
      );
    };

    updateLayoutSize();
    tabletQuery.addEventListener("change", updateLayoutSize);
    desktopQuery.addEventListener("change", updateLayoutSize);
    window.addEventListener("resize", updateLayoutSize);

    return () => {
      tabletQuery.removeEventListener("change", updateLayoutSize);
      desktopQuery.removeEventListener("change", updateLayoutSize);
      window.removeEventListener("resize", updateLayoutSize);
    };
  }, []);

  const handleControlsChange = (patch: Partial<StudioControlsState>) => {
    if (patch.mode) setShowTryHint(false);
    if (
      patch.mode &&
      patch.mode !== "trace" &&
      controls.mode === "trace" &&
      handStateRef.current.strokeCount > 0
    ) {
      setTypedText("");
    }
    if (patch.letterCase && typedText.trim().length > 0) {
      const converted =
        patch.letterCase === "upper"
          ? parseYorubaInput(typedText, "upper")
              .tokens.map(
                (t) => getGlyphStrokeData(t.letterId, "upper", t.tone).display,
              )
              .join("")
          : parseYorubaInput(typedText, "lower")
              .tokens.map(
                (t) => getGlyphStrokeData(t.letterId, "lower", t.tone).display,
              )
              .join("");
      if (converted) setTypedText(converted);
    }
    setControls((prev) => ({ ...prev, ...patch }));
  };

  const parsedInput = useMemo(
    () => parseYorubaInput(typedText, controls.letterCase),
    [typedText, controls.letterCase],
  );

  const activeCell = cellSize ?? STUDIO_LIMITS.desktopCellSize;

  const typedKey = useMemo(
    () =>
      `${parsedInput.tokens.map((t) => t.glyphKey).join(",")}·f${controls.formality.toFixed(2)}·${activeCell}`,
    [activeCell, controls.formality, parsedInput.tokens],
  );

  const typedGestures = useMemo(
    () =>
      parsedInput.tokens.map((token) =>
        buildCanonicalGestures(
          getGlyphStrokeData(token.letterId, token.letterCase, token.tone),
          activeCell,
          controls.formality,
        ),
      ),
    [activeCell, controls.formality, parsedInput.tokens],
  );

  const activeLetterIds = useMemo(
    () => new Set(parsedInput.tokens.map((token) => token.letterId)),
    [parsedInput.tokens],
  );

  const canPlay = parsedInput.tokens.length > 0 || isHandPlayable;
  const effectiveOrientation: LayoutOrientation = handDir ?? "x";
  const showOrientation =
    (parsedInput.tokens.length > 1 || handChars > 1) &&
    controls.surface !== "plaque";

  const triggerPlay = () => {
    playCounterRef.current += 1;
    setPlayRequest({ n: playCounterRef.current });
  };

  const handleStateChange = (next: CanvasStateChange) => {
    handStateRef.current.strokeCount = next.strokes.length;
    if (next.strokes.length > 0) setShowTryHint(false);
    setIsHandPlayable(next.playable);
    setHandDir(next.dir);
    setHandChars(next.chars);
    setHasAcceptedHand(next.accepted !== null);
    if (!next.playable) {
      setControls((prev) => ({
        ...prev,
        orientation: null,
        version: "system",
      }));
    }
  };

  const handleInsertSpecial = (letterDisplay: string) => {
    setShowTryHint(false);
    setTypedText((prev) => {
      const currentCount = parseYorubaInput(prev, controls.letterCase).tokens
        .length;
      if (currentCount >= STUDIO_LIMITS.maxTypedLetters) {
        return letterDisplay;
      }
      return prev + letterDisplay;
    });
  };

  const handleSelectAlphabetLetter = (letterDisplay: string) => {
    setShowTryHint(false);
    setTypedText(letterDisplay);
  };

  const applyPresetSmoothly = (presetId: string) => {
    const preset = BRUSH_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    if (presetAnimRef.current !== null) {
      cancelAnimationFrame(presetAnimRef.current);
    }
    const start = {
      weight: controls.weight,
      wetness: controls.wetness,
      speed: controls.speed,
      formality: controls.formality,
    };
    let startTs: number | null = null;
    const step = (now: number) => {
      if (startTs === null) startTs = now;
      const frac = 1 - (1 - Math.min(1, (now - startTs) / 180)) ** 3;
      handleControlsChange({
        weight: start.weight + (preset.weight - start.weight) * frac,
        wetness: start.wetness + (preset.wetness - start.wetness) * frac,
        speed: start.speed + (preset.speed - start.speed) * frac,
        formality:
          start.formality + (preset.formality - start.formality) * frac,
      });
      presetAnimRef.current = frac < 1 ? requestAnimationFrame(step) : null;
    };
    setActivePresetId(presetId);
    presetAnimRef.current = requestAnimationFrame(step);
  };

  if (!viewport || cellSize === null) {
    return (
      <main
        style={{
          minHeight: "100vh",
          background: THEME.backdrop,
        }}
      />
    );
  }

  const isPhone = viewport === "phone";
  const isTablet = viewport === "tablet";
  const isTouch = viewport !== "desktop";
  const sampleLetter = controls.letterCase === "upper" ? "Ọ" : "ọ";

  const typeInputSection = (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        marginTop: isPhone ? 22 : 28,
        width: "100%",
      }}
    >
      <div
        style={{
          display: "flex",
          gap: 10,
          alignItems: "center",
          flexWrap: "wrap",
          justifyContent: "center",
        }}
      >
        <input
          type="text"
          aria-label="Type Yoruba letters to write or trace"
          value={typedText}
          onChange={(event) => {
            setShowTryHint(false);
            setTypedText(event.target.value);
          }}
          placeholder="Kọ lẹ́tà Yorùbá · or type"
          style={{
            fontFamily: "inherit",
            fontSize: isTouch ? 16 : 12.5,
            background: "none",
            border: `1px solid ${THEME.hairline}`,
            color: THEME.ink,
            padding: isTouch ? "12px 14px" : "8px 12px",
            width: 240,
            maxWidth: "100%",
            outline: "none",
            textAlign: "center",
            WebkitUserSelect: "text",
            userSelect: "text",
          }}
        />
        {showTryHint && (
          <button
            type="button"
            onClick={() => {
              setShowTryHint(false);
              setTypedText(sampleLetter);
              setControls((prev) => ({ ...prev, mode: "trace" }));
            }}
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: 6,
              font: "inherit",
              fontSize: isTouch ? 12 : 10,
              color: THEME.mutedInk,
              background: "none",
              border: "none",
              padding: isTouch ? "11px 2px" : 0,
              minHeight: isTouch ? 44 : undefined,
              cursor: "pointer",
            }}
          >
            <span
              style={{
                borderBottom: `1px solid ${THEME.hairline}`,
                paddingBottom: 1,
              }}
            >
              try
            </span>
            <span
              style={{
                fontFamily: THEME.serifFont,
                fontSize: 15,
                color: THEME.ink,
                borderBottom: `1px solid ${THEME.hairline}`,
                paddingBottom: 1,
              }}
            >
              {sampleLetter}
            </span>
          </button>
        )}
      </div>

      {parsedInput.invalid.length > 0 && (
        <output
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            justifyContent: "center",
            marginTop: 10,
          }}
        >
          {parsedInput.invalid.map((item) => (
            <span
              key={item.rawChar}
              style={{
                fontSize: 10.5,
                color: THEME.error,
                border: `1px solid ${THEME.hairline}`,
                padding: "4px 10px",
                borderRadius: 2,
              }}
            >
              {item.rawChar} — {item.reason}
              {item.suggestion ? ` (try ${item.suggestion})` : ""}
            </span>
          ))}
        </output>
      )}

      {parsedInput.wasTruncated && (
        <p
          style={{
            marginTop: 8,
            fontSize: 10,
            color: THEME.subtleInk,
            letterSpacing: "0.04em",
          }}
        >
          Showing first {STUDIO_LIMITS.maxTypedLetters} Yoruba letters on the
          sheet
        </p>
      )}

      <YorubaAlphabetBar
        letterCase={controls.letterCase}
        activeLetterIds={activeLetterIds}
        onSelectLetter={handleSelectAlphabetLetter}
        onInsertSpecial={handleInsertSpecial}
        isTouch={isTouch}
      />
    </div>
  );

  const canvasColumn = (
    <div
      style={
        isPhone
          ? { width: computeCanvasBaseWidth(cellSize), maxWidth: "100%" }
          : undefined
      }
    >
      <CalligraphyCanvas
        cell={cellSize}
        dials={{
          weight: controls.weight,
          wetness: controls.wetness,
          speed: controls.speed,
          formality: controls.formality,
          seed: controls.seed,
        }}
        surfaceOpts={{
          surface: controls.surface,
          mode: controls.mode,
          guide: controls.guide,
          inkOpacity: controls.inkOpacity,
        }}
        strokeOrder={controls.strokeOrder}
        showPhonetics={controls.showPhonetics}
        typedTokens={parsedInput.tokens}
        typedGestures={typedGestures}
        typedKey={typedKey}
        playRequest={playRequest}
        orientation={controls.orientation}
        version={controls.version}
        letterCase={controls.letterCase}
        apiRef={exportApiRef}
        canvasElRef={canvasElRef}
        isTouch={isTouch}
        isCompact={isPhone}
        toolbarExtra={
          <ExportPopover
            apiRef={exportApiRef}
            isEnabled={canPlay}
            version={controls.version}
            isSheet={isPhone}
          />
        }
        onDrawStart={() => {
          if (controls.mode !== "trace") setTypedText("");
        }}
        onStateChange={handleStateChange}
      />
      {!isPhone && typeInputSection}
    </div>
  );

  const mobilePanelContent =
    mobileTab === "ink" ? (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 16,
          width: "100%",
          maxWidth: 340,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <RangeDial
            label="weight"
            value={controls.weight}
            min={0.05}
            max={1}
            step={0.01}
            onChange={(weight) => {
              setActivePresetId(null);
              handleControlsChange({ weight });
            }}
            isTouch
            isCompact
          />
          <RangeDial
            label="wetness"
            value={controls.wetness}
            min={0}
            max={1}
            step={0.01}
            onChange={(wetness) => {
              setActivePresetId(null);
              handleControlsChange({ wetness });
            }}
            isTouch
            isCompact
          />
          <RangeDial
            label="speed"
            value={controls.speed}
            min={0}
            max={1}
            step={0.01}
            onChange={(speed) => {
              setActivePresetId(null);
              handleControlsChange({ speed });
            }}
            isTouch
            isCompact
          />
          <RangeDial
            label="formality"
            value={controls.formality}
            min={0}
            max={1}
            step={0.01}
            onChange={(formality) => {
              setActivePresetId(null);
              handleControlsChange({ formality });
            }}
            isTouch
            isCompact
          />
          <RangeDial
            label="seed"
            value={controls.seed}
            min={STUDIO_LIMITS.minSeed}
            max={STUDIO_LIMITS.maxSeed}
            step={1}
            format={(val) => String(Math.round(val))}
            onChange={(seed) => {
              setActivePresetId(null);
              handleControlsChange({ seed: Math.round(seed) });
            }}
            isTouch
            isCompact
          />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span style={{ fontSize: 13, color: THEME.mutedInk }}>presets</span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 0 }}>
            {BRUSH_PRESETS.map((preset, idx) => {
              const isSelected = activePresetId === preset.id;
              return (
                <span
                  key={preset.id}
                  style={{ display: "flex", alignItems: "center" }}
                >
                  {idx > 0 && (
                    <span
                      aria-hidden="true"
                      style={{ color: THEME.hairline, margin: "0 6px" }}
                    >
                      ·
                    </span>
                  )}
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    title={preset.description}
                    onClick={() => applyPresetSmoothly(preset.id)}
                    style={{
                      font: "inherit",
                      fontFamily: THEME.serifFont,
                      fontSize: 14,
                      color: isSelected ? THEME.ink : THEME.mutedInk,
                      background: "none",
                      border: "none",
                      borderBottom: isSelected
                        ? `1px solid ${THEME.ink}`
                        : "1px solid transparent",
                      padding: "12px 6px",
                      minHeight: 44,
                      cursor: "pointer",
                    }}
                  >
                    {preset.label}
                  </button>
                </span>
              );
            })}
          </div>
        </div>
      </div>
    ) : mobileTab === "paper" ? (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 10,
          width: "100%",
          maxWidth: 340,
        }}
      >
        {hasAcceptedHand && (
          <OptionRow
            label="version"
            value={controls.version}
            options={["system", "drawn"]}
            onChange={(version) => handleControlsChange({ version })}
            isTouch
          />
        )}
        <OptionRow<PaperSurface>
          label="surface"
          value={controls.surface === "plaque" ? "plain" : controls.surface}
          options={["plain", "grid", "square"]}
          onChange={(surface) => handleControlsChange({ surface })}
          isTouch
        />
        {showOrientation && (
          <OptionRow<LayoutOrientation>
            label="orientation"
            value={controls.orientation ?? effectiveOrientation}
            options={["x", "y"]}
            format={(dir) => (dir === "x" ? "horizontal" : "vertical")}
            onChange={(orientation) => handleControlsChange({ orientation })}
            isTouch
          />
        )}
      </div>
    ) : mobileTab === "teach" ? (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 10,
          width: "100%",
          maxWidth: 340,
        }}
      >
        <OptionRow
          label="mode"
          value={controls.mode}
          options={["write", "trace"]}
          onChange={(mode) => handleControlsChange({ mode })}
          isTouch
        />
        {controls.mode === "trace" && (
          <>
            <OptionRow
              label="guide"
              value={controls.guide}
              options={["outline", "centerline"]}
              onChange={(guide) => handleControlsChange({ guide })}
              isTouch
            />
            <RangeDial
              label="ink opacity"
              value={controls.inkOpacity}
              min={0}
              max={1}
              step={0.01}
              onChange={(inkOpacity) => handleControlsChange({ inkOpacity })}
              isTouch
              isCompact
            />
          </>
        )}
        <ToggleDot
          label="stroke order"
          isChecked={controls.strokeOrder}
          onChange={(strokeOrder) => handleControlsChange({ strokeOrder })}
          isTouch
        />
        <ToggleDot
          label="ipa & word"
          isChecked={controls.showPhonetics}
          onChange={(showPhonetics) => handleControlsChange({ showPhonetics })}
          isTouch
        />
        <PlayButton
          isEnabled={canPlay}
          isTeachOn={controls.strokeOrder}
          onPlay={triggerPlay}
          isTouch
        />
      </div>
    ) : (
      typeInputSection
    );

  return (
    <main
      style={{
        minHeight: "100vh",
        background: THEME.backdrop,
        color: THEME.ink,
        fontFamily: THEME.monoFont,
        padding: isPhone
          ? "24px 16px 32px"
          : isTablet
            ? "40px 24px 56px"
            : "72px 56px 96px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        overscrollBehaviorY: "contain",
        WebkitUserSelect: "none",
        userSelect: "none",
      }}
    >
      <header
        style={{
          marginBottom: isPhone ? 14 : 36,
          textAlign: "center",
        }}
      >
        <h1
          style={{
            fontFamily: THEME.serifFont,
            fontWeight: 400,
            fontSize: isPhone ? 22 : isTablet ? 30 : 34,
            margin: isPhone ? 0 : undefined,
          }}
        >
          <span style={{ marginRight: isPhone ? 10 : 14 }}>Tàdáwà</span>
        </h1>
        {isPhone && (
          <div
            style={{
              display: "flex",
              justifyContent: "center",
              marginTop: 2,
            }}
          >
            {(["upper", "lower"] as const satisfies readonly YorubaCase[]).map(
              (caseOpt, idx) => {
                const isSelected = controls.letterCase === caseOpt;
                return (
                  <span
                    key={caseOpt}
                    style={{ display: "flex", alignItems: "center" }}
                  >
                    {idx > 0 && (
                      <span
                        aria-hidden="true"
                        style={{ color: THEME.hairline, margin: "0 4px" }}
                      >
                        ·
                      </span>
                    )}
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() =>
                        handleControlsChange({ letterCase: caseOpt })
                      }
                      style={{
                        font: "inherit",
                        fontSize: 10,
                        letterSpacing: "0.04em",
                        color: isSelected ? THEME.ink : THEME.mutedInk,
                        background: "none",
                        border: "none",
                        borderBottom: isSelected
                          ? `1px solid ${THEME.ink}`
                          : "1px solid transparent",
                        padding: "12px 6px",
                        minHeight: 44,
                        cursor: "pointer",
                      }}
                    >
                      {caseOpt === "upper" ? "ÁBÍDÍ" : "ábídí"}
                    </button>
                  </span>
                );
              },
            )}
          </div>
        )}
      </header>

      {isPhone ? (
        canvasColumn
      ) : (
        <div
          style={{
            display: "flex",
            gap: viewport === "desktop" ? 48 : 32,
            alignItems: "flex-start",
            justifyContent: "center",
          }}
        >
          {canvasColumn}
          <ControlPanel
            state={controls}
            onChange={handleControlsChange}
            canPlay={canPlay}
            writtenDir={effectiveOrientation}
            showOrientation={showOrientation}
            showVersion={hasAcceptedHand}
            onPlay={triggerPlay}
            isTouch={isTablet}
            panelWidth={viewport === "desktop" ? 176 : 200}
          />
        </div>
      )}

      {isPhone && (
        <div
          style={{ width: "100%", display: "flex", flexDirection: "column" }}
        >
          <div
            style={{
              marginTop: 22,
              display: "flex",
              justifyContent: "flex-start",
              gap: 2,
              flexWrap: "wrap",
            }}
          >
            {MOBILE_TABS.map((tabItem, idx) => {
              const isSelected = mobileTab === tabItem.key;
              return (
                <span
                  key={tabItem.key}
                  style={{ display: "flex", alignItems: "center" }}
                >
                  {idx > 0 && (
                    <span
                      aria-hidden="true"
                      style={{ color: THEME.hairline, margin: "0 4px" }}
                    >
                      ·
                    </span>
                  )}
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() =>
                      setMobileTab(isSelected ? null : tabItem.key)
                    }
                    style={{
                      display: "flex",
                      alignItems: "baseline",
                      gap: 4,
                      font: "inherit",
                      fontSize: 11,
                      letterSpacing: "0.04em",
                      color: isSelected ? THEME.ink : THEME.mutedInk,
                      background: "none",
                      border: "none",
                      borderBottom: isSelected
                        ? `1px solid ${THEME.ink}`
                        : "1px solid transparent",
                      padding: "15px 8px",
                      minHeight: 44,
                      cursor: "pointer",
                    }}
                  >
                    <span style={{ fontFamily: THEME.serifFont, fontSize: 14 }}>
                      {tabItem.yoruba}
                    </span>
                    {tabItem.english}
                  </button>
                </span>
              );
            })}
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateRows: mobileTab ? "1fr" : "0fr",
              transition: "grid-template-rows 0.18s ease-out",
            }}
          >
            <div style={{ overflow: "hidden" }}>
              <div
                style={{
                  marginTop: 18,
                  display: "flex",
                  justifyContent: "flex-start",
                }}
              >
                {mobilePanelContent}
              </div>
            </div>
          </div>
          <FloatingMinimap
            canvasElRef={canvasElRef}
            isActive={mobileTab !== null}
          />
        </div>
      )}
    </main>
  );
}
