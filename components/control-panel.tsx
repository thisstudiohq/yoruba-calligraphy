"use client";

import type {
  CanvasMode,
  GuideStyle,
  LayoutOrientation,
  PaperSurface,
  RenderVersion,
} from "@/lib/brush/types";
import { STUDIO_LIMITS, THEME } from "@/lib/theme";
import type { YorubaCase } from "@/lib/yoruba/types";
import {
  OptionRow,
  PlayButton,
  RangeDial,
  SectionHeader,
  ToggleDot,
} from "./controls/control-primitives";

export interface StudioControlsState {
  readonly weight: number;
  readonly wetness: number;
  readonly speed: number;
  readonly formality: number;
  readonly seed: number;
  readonly surface: PaperSurface;
  readonly letterCase: YorubaCase;
  readonly orientation: LayoutOrientation | null;
  readonly version: RenderVersion;
  readonly mode: CanvasMode;
  readonly guide: GuideStyle;
  readonly inkOpacity: number;
  readonly strokeOrder: boolean;
  readonly showPhonetics: boolean;
}

const SURFACE_GROUPS: readonly (readonly PaperSurface[])[] = [
  ["plain", "grid"],
  ["square", "plaque"],
];

function SurfacePicker({
  value,
  onChange,
  isTouch,
}: {
  readonly value: PaperSurface;
  readonly onChange: (next: PaperSurface) => void;
  readonly isTouch: boolean;
}) {
  return (
    <div
      style={{ display: "flex", flexDirection: "column", gap: isTouch ? 2 : 6 }}
    >
      <span
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: isTouch ? 13 : 9.5,
          letterSpacing: "0.02em",
          color: THEME.subtleInk,
        }}
      >
        <span>surface</span>
      </span>
      <div
        style={{
          display: "flex",
          gap: isTouch ? 8 : 13,
          rowGap: isTouch ? 0 : 5,
          fontSize: isTouch ? 13 : 10,
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        {SURFACE_GROUPS.map((group) => (
          <span
            key={group.join("-")}
            style={{ display: "flex", alignItems: "center" }}
          >
            {group.map((option, idx) => {
              const isSelected = option === value;
              return (
                <span
                  key={option}
                  style={{ display: "flex", alignItems: "center" }}
                >
                  {idx > 0 && (
                    <span
                      aria-hidden="true"
                      style={{
                        color: THEME.borderSubtle,
                        margin: isTouch ? "0 4px" : "0 6px",
                      }}
                    >
                      ·
                    </span>
                  )}
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onChange(option)}
                    style={{
                      font: "inherit",
                      fontSize: isTouch ? 13 : 10,
                      color: isSelected ? THEME.ink : THEME.subtleInk,
                      background: "none",
                      border: "none",
                      borderBottom: isSelected
                        ? `1px solid ${THEME.ink}`
                        : "1px solid transparent",
                      padding: isTouch ? "12px 8px" : "0 0 1px",
                      minHeight: isTouch ? 44 : undefined,
                      cursor: "pointer",
                    }}
                  >
                    {option}
                  </button>
                </span>
              );
            })}
          </span>
        ))}
      </div>
    </div>
  );
}

export function ControlPanel({
  state,
  onChange,
  onPlay,
  canPlay,
  writtenDir,
  showOrientation,
  showVersion,
  isTouch = false,
  panelWidth = 176,
}: {
  readonly state: StudioControlsState;
  readonly onChange: (patch: Partial<StudioControlsState>) => void;
  readonly onPlay: () => void;
  readonly canPlay: boolean;
  readonly writtenDir: LayoutOrientation;
  readonly showOrientation: boolean;
  readonly showVersion: boolean;
  readonly isTouch?: boolean;
  readonly panelWidth?: number;
}) {
  const sectionStyle = {
    display: "flex",
    flexDirection: "column" as const,
    gap: isTouch ? 22 : 15,
  };

  return (
    <aside
      aria-label="Calligraphy brush and surface controls"
      style={{
        width: panelWidth,
        fontFamily: THEME.monoFont,
        color: THEME.ink,
        display: "flex",
        flexDirection: "column",
        gap: isTouch ? 34 : 30,
      }}
    >
      <div style={sectionStyle}>
        <SectionHeader yoruba="Àbídí" english="case" isTouch={isTouch} />
        <OptionRow<YorubaCase>
          value={state.letterCase}
          options={["upper", "lower"]}
          format={(opt) => (opt === "upper" ? "ÁBÍDÍ" : "ábídí")}
          onChange={(letterCase) => onChange({ letterCase })}
          isTouch={isTouch}
        />
      </div>

      <div style={sectionStyle}>
        <SectionHeader yoruba="Tàdáwà" english="ink" isTouch={isTouch} />
        <RangeDial
          label="weight"
          value={state.weight}
          min={0.05}
          max={1}
          step={0.01}
          onChange={(weight) => onChange({ weight })}
          isTouch={isTouch}
        />
        <RangeDial
          label="wetness"
          value={state.wetness}
          min={0}
          max={1}
          step={0.01}
          onChange={(wetness) => onChange({ wetness })}
          isTouch={isTouch}
        />
        <RangeDial
          label="speed"
          value={state.speed}
          min={0}
          max={1}
          step={0.01}
          onChange={(speed) => onChange({ speed })}
          isTouch={isTouch}
        />
        <RangeDial
          label="formality"
          value={state.formality}
          min={0}
          max={1}
          step={0.01}
          onChange={(formality) => onChange({ formality })}
          isTouch={isTouch}
        />
        <RangeDial
          label="seed"
          value={state.seed}
          min={STUDIO_LIMITS.minSeed}
          max={STUDIO_LIMITS.maxSeed}
          step={1}
          format={(val) => String(Math.round(val))}
          onChange={(seed) => onChange({ seed: Math.round(seed) })}
          isTouch={isTouch}
        />
      </div>

      <div style={sectionStyle}>
        <SectionHeader yoruba="Pépà" english="surface" isTouch={isTouch} />
        {showVersion && (
          <OptionRow<RenderVersion>
            label="version"
            value={state.version}
            options={["system", "drawn"]}
            onChange={(version) => onChange({ version })}
            isTouch={isTouch}
          />
        )}
        <SurfacePicker
          value={state.surface}
          onChange={(surface) => onChange({ surface })}
          isTouch={isTouch}
        />
        {showOrientation && (
          <OptionRow<LayoutOrientation>
            label="orientation"
            value={state.orientation ?? writtenDir}
            options={["x", "y"]}
            format={(dir) => (dir === "x" ? "horizontal" : "vertical")}
            onChange={(orientation) => onChange({ orientation })}
            isTouch={isTouch}
          />
        )}
        <OptionRow<CanvasMode>
          label="mode"
          value={state.mode}
          options={["write", "trace"]}
          onChange={(mode) => onChange({ mode })}
          isTouch={isTouch}
        />
        {state.mode === "trace" && (
          <>
            <OptionRow<GuideStyle>
              label="guide"
              value={state.guide}
              options={["outline", "centerline"]}
              onChange={(guide) => onChange({ guide })}
              isTouch={isTouch}
            />
            <RangeDial
              label="ink opacity"
              value={state.inkOpacity}
              min={0}
              max={1}
              step={0.01}
              onChange={(inkOpacity) => onChange({ inkOpacity })}
              isTouch={isTouch}
            />
          </>
        )}
      </div>

      <div style={sectionStyle}>
        <SectionHeader yoruba="Ìkọ́ni" english="teach" isTouch={isTouch} />
        <ToggleDot
          label="stroke order"
          isChecked={state.strokeOrder}
          onChange={(strokeOrder) => onChange({ strokeOrder })}
          isTouch={isTouch}
        />
        <ToggleDot
          label="ipa & word"
          isChecked={state.showPhonetics}
          onChange={(showPhonetics) => onChange({ showPhonetics })}
          isTouch={isTouch}
        />
        <PlayButton
          isEnabled={canPlay}
          isTeachOn={state.strokeOrder}
          onPlay={onPlay}
          isTouch={isTouch}
        />
      </div>
    </aside>
  );
}
