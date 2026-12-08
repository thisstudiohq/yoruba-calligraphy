"use client";

import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { RenderVersion } from "@/lib/brush/types";
import {
  buildReactComponentCode,
  buildSvgDocument,
  copyTextToClipboard,
  exportRasterImage,
  exportWriteOnVideo,
  getSupportedVideoFormats,
  triggerFileDownload,
} from "@/lib/export/exporters";
import type {
  AnimationStyle,
  CanvasExportApi,
  CodeMotion,
  ExportGround,
  ExportTab,
  ImageFormat,
  VideoFormat,
} from "@/lib/export/types";
import { THEME } from "@/lib/theme";

const TABS: readonly ExportTab[] = ["image", "svg", "video", "code"];

function SegmentedTabs({
  value,
  options,
  onChange,
  isTouch,
}: {
  readonly value: ExportTab;
  readonly options: readonly ExportTab[];
  readonly onChange: (next: ExportTab) => void;
  readonly isTouch: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        gap: 2,
        padding: 3,
        marginBottom: 15,
        background: THEME.borderTint,
        border: `1px solid ${THEME.borderSubtle}`,
        borderRadius: 999,
      }}
    >
      {options.map((tab) => {
        const isSelected = tab === value;
        return (
          <button
            key={tab}
            type="button"
            aria-pressed={isSelected}
            onClick={() => onChange(tab)}
            style={{
              flex: 1,
              font: "inherit",
              fontSize: isTouch ? 12.5 : 9.5,
              letterSpacing: "0.03em",
              color: isSelected ? THEME.ink : THEME.subtleInk,
              background: isSelected ? THEME.paper : "transparent",
              border: `1px solid ${isSelected ? THEME.borderSubtle : "transparent"}`,
              borderRadius: 999,
              padding: isTouch ? "11px 0" : "4px 0",
              minHeight: isTouch ? 44 : undefined,
              cursor: "pointer",
              boxShadow: isSelected
                ? "0 1px 2px rgba(33, 29, 24, 0.07)"
                : "none",
              transition: "background 0.15s ease, color 0.15s ease",
            }}
          >
            {tab}
          </button>
        );
      })}
    </div>
  );
}

function ExportOptionRow<T extends string>({
  label,
  value,
  options,
  onChange,
  format,
  hint,
  disabledOptions,
  isTouch,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly T[];
  readonly onChange: (next: T) => void;
  readonly format?: (opt: T) => string;
  readonly hint?: string;
  readonly disabledOptions?: readonly T[];
  readonly isTouch: boolean;
}) {
  const labelSize = isTouch ? 13 : 9.5;
  return (
    <div style={{ marginBottom: 12 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          marginBottom: 6,
        }}
      >
        <span
          style={{
            fontSize: labelSize,
            letterSpacing: "0.02em",
            color: THEME.subtleInk,
          }}
        >
          {label}
        </span>
        {hint && (
          <span
            style={{
              fontSize: labelSize,
              letterSpacing: "0.02em",
              color: THEME.subtleInk,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {hint}
          </span>
        )}
      </div>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          fontSize: isTouch ? 13 : 10,
          alignItems: "center",
        }}
      >
        {options.map((opt, idx) => {
          const isDisabled = disabledOptions?.includes(opt) ?? false;
          const isSelected = opt === value && !isDisabled;
          return (
            <span key={opt} style={{ display: "flex", alignItems: "center" }}>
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
                disabled={isDisabled}
                aria-pressed={isSelected}
                onClick={() => !isDisabled && onChange(opt)}
                style={{
                  font: "inherit",
                  fontSize: isTouch ? 13 : 10,
                  color: isSelected ? THEME.ink : THEME.subtleInk,
                  background: "none",
                  border: "none",
                  borderBottom: isSelected
                    ? `1px solid ${THEME.ink}`
                    : "1px solid transparent",
                  padding: isTouch ? "11px 8px" : "0 0 1px",
                  minHeight: isTouch ? 44 : undefined,
                  opacity: isDisabled ? 0.35 : 1,
                  cursor: isDisabled ? "default" : "pointer",
                }}
              >
                {format ? format(opt) : opt}
              </button>
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function ExportPopover({
  apiRef,
  isEnabled,
  version,
  isSheet = false,
}: {
  readonly apiRef: RefObject<CanvasExportApi | null>;
  readonly isEnabled: boolean;
  readonly version: RenderVersion;
  readonly isSheet?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [tab, setTab] = useState<ExportTab>("image");
  const [ground, setGround] = useState<ExportGround>("surface");
  const [imageFormat, setImageFormat] = useState<ImageFormat>("png");
  const [imageScale, setImageScale] = useState<number>(2);
  const [videoFormat, setVideoFormat] = useState<VideoFormat>("mp4");
  const [codeMotion, setCodeMotion] = useState<CodeMotion>("animated");
  const [animStyle, setAnimStyle] = useState<AnimationStyle>("write-on");
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [busyTask, setBusyTask] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [copiedTab, setCopiedTab] = useState<ExportTab | null>(null);
  const [shouldFlipDown, setShouldFlipDown] = useState(false);

  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const supportedVideoFormats = getSupportedVideoFormats();
  const activeVideoFormat: VideoFormat | null = supportedVideoFormats.includes(
    videoFormat,
  )
    ? videoFormat
    : (supportedVideoFormats[0] ?? null);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (!isOpen || isSheet) return;
    const updatePosition = () => {
      const trigger = triggerRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const spaceAbove = trigger.getBoundingClientRect().top - 8;
      setShouldFlipDown(panel.offsetHeight + 12 > spaceAbove);
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
  }, [isOpen, isSheet]);

  const showStatus = (message: string) => {
    setStatusMessage(message);
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    statusTimerRef.current = setTimeout(() => setStatusMessage(null), 3200);
  };

  const info = isOpen && apiRef.current ? apiRef.current.info() : null;
  const safeBaseName =
    [...(info?.reading ?? "")]
      .filter((ch) => ch !== "·" && ch !== "□" && ch.trim().length > 0)
      .join("") || "yoruba-ink";

  const effectiveAnim: AnimationStyle =
    version === "drawn" ? "write-on" : animStyle;

  const runExport = async (taskName: string, action: () => Promise<void>) => {
    if (busyTask) return;
    setBusyTask(taskName);
    setStatusMessage(null);
    try {
      await action();
      showStatus("exported");
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "export failed");
    } finally {
      setBusyTask(null);
    }
  };

  const handlePrimaryDownload = () => {
    const api = apiRef.current;
    if (!api) return;

    if (tab === "image") {
      void runExport("image", async () => {
        const blob = await exportRasterImage(api, {
          scale: imageScale,
          format: imageFormat,
          ground,
        });
        const ext = imageFormat === "jpeg" ? "jpg" : "png";
        const pxWidth = Math.round((info?.W ?? 0) * imageScale);
        triggerFileDownload(blob, `${safeBaseName}-${pxWidth}px.${ext}`);
      });
      return;
    }

    if (tab === "svg") {
      void runExport("svg", async () => {
        const assets = api.assets(3, ground === "surface");
        if (!assets) throw new Error("Nothing on the paper to export.");
        const svg = buildSvgDocument(assets, ground);
        triggerFileDownload(
          new Blob([svg], { type: "image/svg+xml" }),
          `${safeBaseName}.svg`,
        );
      });
      return;
    }

    if (tab === "video") {
      if (!activeVideoFormat) {
        showStatus("Video recording is unavailable in this browser.");
        return;
      }
      void runExport("video", async () => {
        const blob = await exportWriteOnVideo(api, {
          kind: activeVideoFormat,
          anim: effectiveAnim,
          speed: playbackSpeed,
          ground,
          scale: 2,
        });
        triggerFileDownload(
          blob,
          `${safeBaseName}-${effectiveAnim}-${playbackSpeed}x.${activeVideoFormat}`,
        );
      });
      return;
    }

    void runExport("code", async () => {
      const assets = api.assets(
        2,
        ground === "surface",
        effectiveAnim === "trace",
      );
      if (!assets) throw new Error("Nothing on the paper to export.");
      const code = buildReactComponentCode(assets, {
        animated: codeMotion === "animated",
        speed: playbackSpeed,
      });
      triggerFileDownload(
        new Blob([code], { type: "text/plain" }),
        "yoruba-ink-piece.tsx",
      );
    });
  };

  const handleCopy = async () => {
    const api = apiRef.current;
    if (!api || busyTask) return;

    let text: string | null = null;
    if (tab === "svg") {
      const assets = api.assets(3, ground === "surface");
      if (assets) text = buildSvgDocument(assets, ground);
    } else if (tab === "code") {
      const assets = api.assets(
        2,
        ground === "surface",
        effectiveAnim === "trace",
      );
      if (assets) {
        text = buildReactComponentCode(assets, {
          animated: codeMotion === "animated",
          speed: playbackSpeed,
        });
      }
    }

    if (!text) {
      showStatus("Nothing on the paper to copy.");
      return;
    }

    const copied = await copyTextToClipboard(text);
    if (!copied) {
      showStatus("clipboard blocked");
      return;
    }

    setCopiedTab(tab);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedTab(null), 1600);
  };

  const downloadLabel = busyTask
    ? busyTask === "video"
      ? "recording write-on…"
      : "preparing ink…"
    : tab === "image"
      ? `export ${imageFormat === "jpeg" ? "jpg" : "png"}`
      : tab === "svg"
        ? "export svg"
        : tab === "video"
          ? activeVideoFormat
            ? `export ${activeVideoFormat}`
            : "video unavailable"
          : "download .tsx";

  const copyLabel =
    copiedTab === tab ? "copied" : tab === "svg" ? "copy svg" : "copy code";
  const isCodePrimaryCopy = tab === "code";
  const hasCopyAction = tab === "svg" || tab === "code";

  const containerStyle = isSheet
    ? ({
        position: "fixed",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 51,
        maxHeight: "82vh",
        overflowY: "auto",
        width: "auto",
        background: THEME.paper,
        borderTop: `1px solid ${THEME.borderSubtle}`,
        borderTopLeftRadius: 16,
        borderTopRightRadius: 16,
        boxShadow: "0 -18px 44px -22px rgba(33, 29, 24, 0.45)",
        padding: "14px 20px calc(24px + env(safe-area-inset-bottom, 0px))",
        fontFamily: THEME.monoFont,
        color: THEME.ink,
        textAlign: "left",
        letterSpacing: "normal",
        animation: "ink-sheet-in 0.26s cubic-bezier(0.215, 0.61, 0.355, 1)",
      } as const)
    : ({
        position: "absolute",
        right: 0,
        ...(shouldFlipDown
          ? { top: "calc(100% + 8px)" }
          : { bottom: "calc(100% + 8px)" }),
        transform: "translate(16px, -4px)",
        zIndex: 41,
        width: 268,
        background: THEME.paper,
        border: `1px solid ${THEME.borderSubtle}`,
        boxShadow: "0 18px 44px -22px rgba(33, 29, 24, 0.45)",
        padding: "15px 16px",
        fontFamily: THEME.monoFont,
        color: THEME.ink,
        textAlign: "left",
        letterSpacing: "normal",
      } as const);

  return (
    <div
      style={{ position: "relative", marginLeft: isSheet ? undefined : "auto" }}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        disabled={!isEnabled}
        aria-expanded={isOpen}
        style={{
          font: "inherit",
          letterSpacing: "inherit",
          color: "inherit",
          background: "none",
          border: isSheet
            ? "none"
            : `1px solid ${isEnabled ? THEME.borderSubtle : "transparent"}`,
          borderRadius: isSheet ? undefined : 999,
          cursor: isEnabled ? "pointer" : "default",
          padding: isSheet ? "11px 8px" : "5px 12px",
          minHeight: isSheet ? 44 : undefined,
          opacity: isEnabled ? 1 : 0.3,
        }}
      >
        export
      </button>

      {isOpen && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setIsOpen(false)}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: isSheet ? 50 : 40,
              background: isSheet ? "rgba(33, 29, 24, 0.32)" : "transparent",
            }}
          />
          <div
            ref={panelRef}
            role="dialog"
            aria-label="Export calligraphy piece"
            style={containerStyle}
          >
            <div
              style={{
                display: "flex",
                alignItems: "baseline",
                gap: 7,
                color: THEME.subtleInk,
                paddingBottom: 9,
                borderBottom: `1px solid ${THEME.borderSubtle}`,
                marginBottom: 13,
              }}
            >
              <span
                style={{
                  fontFamily: THEME.serifFont,
                  fontSize: isSheet ? 17 : 14,
                  color: THEME.ink,
                }}
              >
                Ìtẹ̀jáde
              </span>
              <span
                style={{ fontSize: isSheet ? 11 : 9, letterSpacing: "0.14em" }}
              >
                export
              </span>
              {info && (
                <span
                  style={{
                    marginLeft: "auto",
                    fontSize: isSheet ? 11 : 9,
                    letterSpacing: "0.06em",
                  }}
                >
                  {info.reading || "—"} · {info.strokes} strokes
                </span>
              )}
            </div>

            <SegmentedTabs
              value={tab}
              options={TABS}
              onChange={setTab}
              isTouch={isSheet}
            />

            {tab === "code" && (
              <div
                style={{
                  fontSize: isSheet ? 13 : 9.5,
                  color: THEME.subtleInk,
                  marginTop: -8,
                  marginBottom: 13,
                }}
              >
                React component · .tsx
              </div>
            )}

            <ExportOptionRow<ExportGround>
              label="canvas"
              value={ground}
              options={["surface", "ink"]}
              format={(opt) =>
                opt === "surface" ? "with surface" : "ink only"
              }
              onChange={setGround}
              isTouch={isSheet}
            />

            {(tab === "video" ||
              (tab === "code" && codeMotion === "animated")) && (
              <>
                <ExportOptionRow<AnimationStyle>
                  label="animation"
                  value={effectiveAnim}
                  options={["write-on", "trace"]}
                  onChange={setAnimStyle}
                  disabledOptions={version === "drawn" ? ["trace"] : undefined}
                  isTouch={isSheet}
                />
                <ExportOptionRow<string>
                  label="speed"
                  value={String(playbackSpeed)}
                  options={["1", "1.5", "2"]}
                  format={(opt) => `${opt}×`}
                  onChange={(opt) => setPlaybackSpeed(Number(opt))}
                  isTouch={isSheet}
                />
              </>
            )}

            {tab === "image" && (
              <>
                <ExportOptionRow<ImageFormat>
                  label="format"
                  value={imageFormat}
                  options={["png", "jpeg"]}
                  format={(opt) => (opt === "jpeg" ? "jpg" : "png")}
                  onChange={setImageFormat}
                  isTouch={isSheet}
                />
                <ExportOptionRow<string>
                  label="size"
                  value={String(imageScale)}
                  options={["1", "2", "3", "4"]}
                  format={(opt) => `${opt}×`}
                  hint={
                    info
                      ? `${Math.round(info.W * imageScale)} × ${Math.round(info.H * imageScale)}`
                      : undefined
                  }
                  onChange={(opt) => setImageScale(Number(opt))}
                  isTouch={isSheet}
                />
              </>
            )}

            {tab === "video" &&
              supportedVideoFormats.length > 0 &&
              activeVideoFormat && (
                <ExportOptionRow<VideoFormat>
                  label="format"
                  value={activeVideoFormat}
                  options={supportedVideoFormats}
                  onChange={setVideoFormat}
                  isTouch={isSheet}
                />
              )}

            {tab === "code" && (
              <ExportOptionRow<CodeMotion>
                label="motion"
                value={codeMotion}
                options={["animated", "static"]}
                onChange={setCodeMotion}
                isTouch={isSheet}
              />
            )}

            {statusMessage && (
              <output
                style={{
                  display: "block",
                  fontSize: isSheet ? 12.5 : 9.5,
                  letterSpacing: "0.02em",
                  marginBottom: 7,
                  color:
                    statusMessage === "exported"
                      ? THEME.subtleInk
                      : THEME.error,
                }}
              >
                {statusMessage}
              </output>
            )}

            <button
              type="button"
              onClick={
                isCodePrimaryCopy
                  ? () => void handleCopy()
                  : handlePrimaryDownload
              }
              disabled={
                Boolean(busyTask) || (tab === "video" && !activeVideoFormat)
              }
              style={{
                marginTop: statusMessage ? 0 : 4,
                width: "100%",
                display: "block",
                font: "inherit",
                fontSize: isSheet ? 13 : 10.5,
                letterSpacing: "0.08em",
                color: THEME.paper,
                background: busyTask ? THEME.subtleInk : THEME.ink,
                border: "none",
                borderRadius: 999,
                padding: isSheet ? "13px 12px" : "8px 12px",
                minHeight: isSheet ? 44 : undefined,
                cursor: busyTask ? "progress" : "pointer",
              }}
            >
              {isCodePrimaryCopy ? copyLabel : downloadLabel}
            </button>

            {hasCopyAction && (
              <button
                type="button"
                onClick={
                  isCodePrimaryCopy
                    ? handlePrimaryDownload
                    : () => void handleCopy()
                }
                disabled={Boolean(busyTask)}
                style={{
                  marginTop: 7,
                  width: "100%",
                  display: "block",
                  font: "inherit",
                  fontSize: isSheet ? 12.5 : 10,
                  letterSpacing: "0.06em",
                  color:
                    !isCodePrimaryCopy && copiedTab === tab
                      ? THEME.ink
                      : THEME.subtleInk,
                  background: "none",
                  border: `1px solid ${THEME.borderSubtle}`,
                  borderRadius: 999,
                  padding: isSheet ? "12px 12px" : "7px 12px",
                  minHeight: isSheet ? 44 : undefined,
                  cursor: busyTask ? "default" : "pointer",
                  transition: "color 0.15s ease",
                }}
              >
                {isCodePrimaryCopy ? downloadLabel : copyLabel}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
