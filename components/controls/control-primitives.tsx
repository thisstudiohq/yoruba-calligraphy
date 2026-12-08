"use client";

import { THEME } from "@/lib/theme";

export function SectionHeader({
  yoruba,
  english,
  isTouch = false,
}: {
  readonly yoruba: string;
  readonly english: string;
  readonly isTouch?: boolean;
}) {
  return (
    <span
      style={{
        display: "flex",
        alignItems: "baseline",
        gap: isTouch ? 9 : 7,
        color: THEME.subtleInk,
        paddingBottom: isTouch ? 12 : 9,
        borderBottom: `1px solid ${THEME.borderSubtle}`,
      }}
    >
      <span
        style={{
          fontFamily: THEME.serifFont,
          fontSize: isTouch ? 19 : 14,
          color: THEME.ink,
        }}
      >
        {yoruba}
      </span>
      <span
        style={{
          fontSize: isTouch ? 12 : 9,
          letterSpacing: "0.14em",
          textTransform: "lowercase",
        }}
      >
        {english}
      </span>
    </span>
  );
}

export function RangeDial({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format,
  isTouch = false,
  isCompact = false,
}: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly onChange: (next: number) => void;
  readonly format?: (val: number) => string;
  readonly isTouch?: boolean;
  readonly isCompact?: boolean;
}) {
  const sliderClass = isCompact
    ? "ink-range-phone"
    : isTouch
      ? "ink-range-touch"
      : "ink-range";

  return (
    <label
      style={{
        display: "flex",
        flexDirection: "column",
        gap: isTouch ? 2 : 6,
      }}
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
        <span>{label}</span>
        <span
          style={{
            color: THEME.subtleInk,
            fontVariantNumeric: "tabular-nums",
            fontSize: isTouch ? 13 : 9.5,
          }}
        >
          {format ? format(value) : value.toFixed(2)}
        </span>
      </span>
      <input
        className={sliderClass}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number.parseFloat(event.target.value))}
      />
    </label>
  );
}

export function OptionRow<T extends string>({
  label,
  value,
  options,
  onChange,
  format,
  isTouch = false,
}: {
  readonly label?: string;
  readonly value: T;
  readonly options: readonly T[];
  readonly onChange: (next: T) => void;
  readonly format?: (option: T) => string;
  readonly isTouch?: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: isTouch ? 2 : 6,
      }}
    >
      {label && (
        <span
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontSize: isTouch ? 13 : 9.5,
            letterSpacing: "0.02em",
            color: THEME.subtleInk,
          }}
        >
          <span>{label}</span>
        </span>
      )}
      <div
        style={{
          display: "flex",
          gap: 0,
          fontSize: isTouch ? 13 : 10,
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        {options.map((option, idx) => {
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
                {format ? format(option) : option}
              </button>
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function ToggleDot({
  label,
  isChecked,
  onChange,
  isTouch = false,
}: {
  readonly label: string;
  readonly isChecked: boolean;
  readonly onChange: (next: boolean) => void;
  readonly isTouch?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={isChecked}
      onClick={() => onChange(!isChecked)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: isTouch ? 12 : 9,
        font: "inherit",
        fontSize: isTouch ? 13 : 10,
        color: isChecked ? THEME.ink : THEME.subtleInk,
        background: "none",
        border: "none",
        padding: isTouch ? "11px 0" : 0,
        minHeight: isTouch ? 44 : undefined,
        cursor: "pointer",
        textAlign: "left",
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: isTouch ? 13 : 7,
          height: isTouch ? 13 : 7,
          borderRadius: "50%",
          border: `1px solid ${THEME.ink}`,
          background: isChecked ? THEME.ink : "transparent",
          flexShrink: 0,
          transition: "background 0.15s",
        }}
      />
      {label}
    </button>
  );
}

export function PlayButton({
  isEnabled,
  isTeachOn,
  onPlay,
  isTouch = false,
}: {
  readonly isEnabled: boolean;
  readonly isTeachOn: boolean;
  readonly onPlay: () => void;
  readonly isTouch?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onPlay}
      disabled={!isEnabled}
      style={{
        display: "flex",
        alignItems: "center",
        gap: isTouch ? 12 : 9,
        font: "inherit",
        fontSize: isTouch ? 13 : 10,
        color: isEnabled ? THEME.ink : THEME.subtleInk,
        background: "none",
        border: "none",
        padding: isTouch ? "11px 0" : 0,
        minHeight: isTouch ? 44 : undefined,
        cursor: isEnabled ? "pointer" : "default",
        opacity: isEnabled ? 1 : 0.45,
        textAlign: "left",
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 0,
          height: 0,
          borderTop: `${isTouch ? 6 : 4}px solid transparent`,
          borderBottom: `${isTouch ? 6 : 4}px solid transparent`,
          borderLeft: `${isTouch ? 9 : 6}px solid ${isEnabled ? THEME.ink : THEME.subtleInk}`,
          flexShrink: 0,
        }}
      />
      <span
        style={{
          borderBottom: `1px solid ${isEnabled ? THEME.borderSubtle : "transparent"}`,
          paddingBottom: 1,
        }}
      >
        {isTeachOn ? "play with guides" : "play write-on"}
      </span>
    </button>
  );
}
