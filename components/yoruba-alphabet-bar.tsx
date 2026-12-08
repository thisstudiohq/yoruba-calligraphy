"use client";

import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type Variants,
} from "motion/react";
import { useState } from "react";
import { THEME } from "@/lib/theme";
import {
  SPECIAL_YORUBA_IDS,
  YORUBA_ALPHABET,
  YORUBA_LETTER_BY_ID,
} from "@/lib/yoruba/alphabet";
import type { YorubaCase, YorubaLetterId } from "@/lib/yoruba/types";

const SMOOTH_EASE = [0.22, 1, 0.36, 1] as const;

const DRAWER_TRANSITION = {
  duration: 0.32,
  ease: SMOOTH_EASE,
};

const GRID_VARIANTS: Variants = {
  hidden: {
    opacity: 0,
    transition: {
      duration: 0.18,
      ease: SMOOTH_EASE,
      staggerChildren: 0.005,
      staggerDirection: -1,
    },
  },
  visible: {
    opacity: 1,
    transition: {
      duration: 0.24,
      ease: SMOOTH_EASE,
      delayChildren: 0.04,
      staggerChildren: 0.014,
    },
  },
};

const TILE_VARIANTS: Variants = {
  hidden: {
    opacity: 0,
    y: 6,
    scale: 0.96,
    transition: { duration: 0.14, ease: SMOOTH_EASE },
  },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.22, ease: SMOOTH_EASE },
  },
};

const REDUCED_TILE_VARIANTS: Variants = {
  hidden: { opacity: 0, transition: { duration: 0.12 } },
  visible: { opacity: 1, transition: { duration: 0.15 } },
};

export function YorubaAlphabetBar({
  letterCase,
  activeLetterIds,
  onSelectLetter,
  onInsertSpecial,
  isTouch = false,
}: {
  readonly letterCase: YorubaCase;
  readonly activeLetterIds: ReadonlySet<YorubaLetterId>;
  readonly onSelectLetter: (display: string) => void;
  readonly onInsertSpecial: (display: string) => void;
  readonly isTouch?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const prefersReducedMotion = useReducedMotion();
  const tileVariants = prefersReducedMotion
    ? REDUCED_TILE_VARIANTS
    : TILE_VARIANTS;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        marginTop: 14,
        width: "100%",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: isTouch ? 8 : 6,
          flexWrap: "wrap",
          justifyContent: "center",
          fontSize: isTouch ? 12 : 10,
          color: THEME.mutedInk,
        }}
      >
        <span style={{ color: THEME.subtleInk, letterSpacing: "0.06em" }}>
          quick
        </span>
        {SPECIAL_YORUBA_IDS.map((id) => {
          const entry = YORUBA_LETTER_BY_ID[id];
          const label = letterCase === "upper" ? entry.upper : entry.lower;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onInsertSpecial(label)}
              title={`Insert ${label} (/${entry.ipa}/)`}
              style={{
                fontFamily: THEME.serifFont,
                fontSize: isTouch ? 16 : 13,
                color: THEME.ink,
                background: "none",
                border: `1px solid ${THEME.hairline}`,
                borderRadius: 999,
                padding: isTouch ? "6px 12px" : "2px 9px",
                minHeight: isTouch ? 38 : undefined,
                cursor: "pointer",
              }}
            >
              {label}
            </button>
          );
        })}
        <span aria-hidden="true" style={{ color: THEME.hairline }}>
          ·
        </span>
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((prev) => !prev)}
          style={{
            font: "inherit",
            fontSize: isTouch ? 12 : 10,
            letterSpacing: "0.06em",
            color: isOpen ? THEME.ink : THEME.mutedInk,
            background: "none",
            border: "none",
            borderBottom: `1px solid ${isOpen ? THEME.ink : THEME.hairline}`,
            padding: isTouch ? "8px 2px" : "1px 0",
            cursor: "pointer",
          }}
        >
          {isOpen ? "hide alphabet" : "all 25 letters"}
        </button>
      </div>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            key="yoruba-alphabet-drawer"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={
              prefersReducedMotion ? { duration: 0.15 } : DRAWER_TRANSITION
            }
            style={{
              width: "100%",
              maxWidth: 706,
              overflow: "hidden",
            }}
          >
            <motion.section
              aria-label="Official 25-letter Yoruba alphabet"
              variants={GRID_VARIANTS}
              initial="hidden"
              animate="visible"
              exit="hidden"
              style={{
                marginTop: 14,
                width: "100%",
                padding: "12px 10px",
                background: THEME.paper,
                border: `1px solid ${THEME.hairline}`,
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(52px, 1fr))",
                gap: 4,
              }}
            >
              {YORUBA_ALPHABET.map((entry) => {
                const label =
                  letterCase === "upper" ? entry.upper : entry.lower;
                const isActive = activeLetterIds.has(entry.id);
                return (
                  <motion.button
                    key={entry.id}
                    type="button"
                    aria-pressed={isActive}
                    variants={tileVariants}
                    whileHover={prefersReducedMotion ? undefined : { y: -1 }}
                    whileTap={
                      prefersReducedMotion ? undefined : { scale: 0.96 }
                    }
                    onClick={() => onSelectLetter(label)}
                    title={`${entry.upper} / ${entry.lower} — IPA /${entry.ipa}/ — ${entry.exampleWord} (${entry.exampleMeaning})`}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 2,
                      padding: isTouch ? "8px 4px" : "6px 4px",
                      minHeight: isTouch ? 48 : 44,
                      background: isActive ? THEME.backdrop : "transparent",
                      border: `1px solid ${isActive ? THEME.ink : "transparent"}`,
                      color: THEME.ink,
                      cursor: "pointer",
                      transition: "border-color 0.12s, background 0.12s",
                    }}
                  >
                    <span
                      style={{
                        fontFamily: THEME.serifFont,
                        fontSize: 16,
                        lineHeight: 1.1,
                      }}
                    >
                      {label}
                    </span>
                    <span
                      style={{
                        fontFamily: THEME.monoFont,
                        fontSize: 9,
                        color: THEME.subtleInk,
                        lineHeight: 1.1,
                      }}
                    >
                      /{entry.ipa}/
                    </span>
                  </motion.button>
                );
              })}
            </motion.section>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
