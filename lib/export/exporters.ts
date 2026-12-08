import type {
  AnimationStyle,
  CanvasExportApi,
  ExportedPieceAssets,
  ExportGround,
  ImageFormat,
  VideoFormat,
} from "./types";

const XML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
};

function roundHundredth(num: number): number {
  return Math.round(num * 100) / 100;
}

export function escapeXml(raw: string): string {
  return raw.replace(/[<>&]/g, (ch) => XML_ESCAPE_MAP[ch] ?? ch);
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const link = document.createElement("a");
  const objectUrl = URL.createObjectURL(blob);
  link.href = objectUrl;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      const copied = await Promise.race([
        navigator.clipboard.writeText(text).then(() => true),
        new Promise<boolean>((resolve) =>
          setTimeout(() => resolve(false), 600),
        ),
      ]);
      if (copied) return true;
    } catch {
      // Fall through to legacy textarea copy when Clipboard API is restricted.
    }
  }

  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.left = "0";
    area.style.opacity = "0";
    area.style.pointerEvents = "none";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export async function exportRasterImage(
  api: CanvasExportApi,
  options: {
    readonly scale: number;
    readonly format: ImageFormat;
    readonly ground: ExportGround;
  },
): Promise<Blob> {
  const rendered = api.still(options.scale, options.ground === "surface");
  if (!rendered) {
    throw new Error("Nothing on the paper to export.");
  }

  let target = rendered;
  if (options.format === "jpeg" && options.ground === "ink") {
    target = document.createElement("canvas");
    target.width = rendered.width;
    target.height = rendered.height;
    const ctx = target.getContext("2d");
    if (!ctx) throw new Error("Failed to create 2D canvas for JPEG export.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.drawImage(rendered, 0, 0);
  }

  return new Promise<Blob>((resolve, reject) => {
    target.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Image encoding failed."));
      },
      `image/${options.format}`,
      0.92,
    );
  });
}

export function buildSvgDocument(
  assets: ExportedPieceAssets,
  ground: ExportGround,
): string {
  const metadata = JSON.stringify({
    generator: "Tàdáwà · Yorùbá Ink",
    W: assets.W,
    H: assets.H,
    ground,
    gap: assets.gap,
    tail: assets.tail,
    strokes: assets.strokes.map((stroke) => ({
      median: stroke.median,
      dur: stroke.dur,
      box: [stroke.x, stroke.y, stroke.w, stroke.h],
    })),
  });

  const strokeLayers = assets.strokes
    .map(
      (stroke, idx) =>
        `    <image data-stroke="${idx + 1}" data-dur="${stroke.dur}" x="${roundHundredth(stroke.x)}" y="${roundHundredth(stroke.y)}" width="${roundHundredth(stroke.w)}" height="${roundHundredth(stroke.h)}" href="${stroke.url}"/>`,
    )
    .join("\n");

  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${assets.W}" height="${assets.H}" viewBox="0 0 ${assets.W} ${assets.H}">`,
    `  <metadata>${escapeXml(metadata)}</metadata>`,
    assets.bg
      ? `  <image x="0" y="0" width="${assets.W}" height="${assets.H}" href="${assets.bg}"/>`
      : "",
    '  <g style="mix-blend-mode:multiply">',
    strokeLayers,
    "  </g>",
    "</svg>",
  ];

  return lines.filter(Boolean).join("\n");
}

export function getSupportedVideoFormats(): VideoFormat[] {
  if (typeof MediaRecorder === "undefined") return [];
  const formats: VideoFormat[] = [];
  if (
    MediaRecorder.isTypeSupported("video/mp4;codecs=avc1.42E01E") ||
    MediaRecorder.isTypeSupported("video/mp4")
  ) {
    formats.push("mp4");
  }
  if (
    MediaRecorder.isTypeSupported("video/webm;codecs=vp9") ||
    MediaRecorder.isTypeSupported("video/webm")
  ) {
    formats.push("webm");
  }
  return formats;
}

function resolveVideoMimeType(format: VideoFormat): string {
  if (typeof MediaRecorder === "undefined") return "";
  if (format === "mp4") {
    if (MediaRecorder.isTypeSupported("video/mp4;codecs=avc1.42E01E")) {
      return "video/mp4;codecs=avc1.42E01E";
    }
    return MediaRecorder.isTypeSupported("video/mp4") ? "video/mp4" : "";
  }
  if (MediaRecorder.isTypeSupported("video/webm;codecs=vp9")) {
    return "video/webm;codecs=vp9";
  }
  return MediaRecorder.isTypeSupported("video/webm") ? "video/webm" : "";
}

export async function exportWriteOnVideo(
  api: CanvasExportApi,
  options: {
    readonly kind: VideoFormat;
    readonly anim: AnimationStyle;
    readonly speed: number;
    readonly ground: ExportGround;
    readonly scale: number;
    readonly fps?: number;
  },
): Promise<Blob> {
  const mimeType = resolveVideoMimeType(options.kind);
  if (!mimeType) {
    throw new Error(
      `${options.kind.toUpperCase()} recording is not supported in this browser.`,
    );
  }

  const fps = options.fps ?? 30;
  const blob = await api.withTimeline(
    {
      withGuide: options.anim === "trace",
      scale: options.scale,
      surface: options.ground === "surface",
    },
    async (timeline) => {
      const frameCanvas = document.createElement("canvas");
      frameCanvas.width = timeline.W * timeline.dpr;
      frameCanvas.height = timeline.H * timeline.dpr;
      const frameCtx = frameCanvas.getContext("2d");

      const streamCanvas = document.createElement("canvas");
      streamCanvas.width = frameCanvas.width;
      streamCanvas.height = frameCanvas.height;
      const streamCtx = streamCanvas.getContext("2d", { alpha: false });

      if (!frameCtx || !streamCtx) {
        throw new Error("Could not initialize video recording canvas.");
      }

      const recorder = new MediaRecorder(streamCanvas.captureStream(fps), {
        mimeType,
        videoBitsPerSecond: 12_000_000,
      });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      const stopped = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });

      recorder.start();
      const totalPlaybackMs = timeline.total / options.speed;
      const holdFrames = Math.round(0.4 * fps);
      const totalFrames =
        Math.ceil((totalPlaybackMs / 1000) * fps) + 1 + holdFrames;
      const startTime = performance.now();

      for (let frame = 0; frame < totalFrames; frame += 1) {
        const timelineMs = Math.min(
          timeline.total,
          (frame / fps) * 1000 * options.speed,
        );
        timeline.renderAt(frameCtx, timelineMs);
        streamCtx.fillStyle = "#ffffff";
        streamCtx.fillRect(0, 0, streamCanvas.width, streamCanvas.height);
        streamCtx.drawImage(frameCanvas, 0, 0);

        const remaining = startTime + (frame / fps) * 1000 - performance.now();
        if (remaining > 0) await delayMs(remaining);
      }

      recorder.stop();
      await stopped;
      return new Blob(chunks, { type: mimeType.split(";")[0] });
    },
  );

  if (!blob) throw new Error("Nothing on the paper to record.");
  return blob;
}

const TEACH_HELPER_LINES = [
  "type Phase = { phase: string; local: number };",
  "function paintTeach(g: CanvasRenderingContext2D, geo: typeof TEACH, phaseOf: (mi: number, si: number) => Phase) {",
  "  const RED = 'rgba(194,90,72,';",
  "  g.lineCap = 'round';",
  "  g.lineJoin = 'round';",
  "  g.textAlign = 'left';",
  "  g.textBaseline = 'alphabetic';",
  "  g.strokeStyle = RED + '0.5)';",
  "  g.lineWidth = 1.4;",
  "  g.strokeRect(geo.frame.x + 0.5, geo.frame.y + 0.5, geo.frame.w - 1, geo.frame.h - 1);",
  "  g.fillStyle = RED + '0.8)';",
  "  g.font = \"600 11px ui-monospace, 'SF Mono', Menlo, monospace\";",
  "  g.fillText(geo.label, geo.frame.x + 10, geo.frame.y + geo.frame.h - 11);",
  "  const line = (pts: readonly (readonly [number, number])[], upto: number) => {",
  "    g.beginPath();",
  "    for (let i = 0; i < upto; i++) i ? g.lineTo(pts[i][0], pts[i][1]) : g.moveTo(pts[i][0], pts[i][1]);",
  "    g.stroke();",
  "  };",
  "  for (const mk of geo.marks) {",
  "    const ph = phaseOf(mk.mi, mk.si);",
  "    const pts = mk.median;",
  "    if (ph.phase === 'upcoming') { g.strokeStyle = RED + '0.16)'; g.lineWidth = mk.lw * 0.55; }",
  "    else if (ph.phase === 'current') { g.strokeStyle = RED + '0.32)'; g.lineWidth = mk.lw; }",
  "    else { g.strokeStyle = RED + (ph.phase === 'done' ? '0.34)' : '0.5)'); g.lineWidth = ph.phase === 'done' ? mk.lw * 0.75 : mk.lw; }",
  "    line(pts, pts.length);",
  "    if (ph.phase === 'current') {",
  "      const upto = Math.max(2, Math.round(pts.length * Math.min(1, Math.max(0, ph.local))));",
  "      g.strokeStyle = RED + '0.95)';",
  "      g.lineWidth = mk.lw * 1.5;",
  "      line(pts, upto);",
  "      g.fillStyle = RED + '0.95)';",
  "      g.beginPath();",
  "      g.arc(pts[upto - 1][0], pts[upto - 1][1], mk.lw * 1.6, 0, Math.PI * 2);",
  "      g.fill();",
  "    }",
  "  }",
  "  g.textAlign = 'center';",
  "  g.textBaseline = 'middle';",
  "  for (const mk of geo.marks) {",
  "    const ph = phaseOf(mk.mi, mk.si);",
  "    const cur = ph.phase === 'current';",
  "    const r = cur ? mk.r * 1.22 : mk.r;",
  "    const a = ph.phase === 'upcoming' ? 0.32 : ph.phase === 'done' ? 0.62 : 0.95;",
  "    g.fillStyle = RED + a + ')';",
  "    g.beginPath();",
  "    g.arc(mk.seal[0], mk.seal[1], r, 0, Math.PI * 2);",
  "    g.fill();",
  "    g.fillStyle = 'rgba(246,241,229,' + Math.min(1, a + 0.05) + ')';",
  "    g.font = '700 ' + Math.round(r * 1.15) + \"px ui-monospace, 'SF Mono', Menlo, monospace\";",
  "    g.fillText(String(mk.n), mk.seal[0], mk.seal[1] + 0.5);",
  "  }",
  "}",
];

function buildHeaderLines(assets: ExportedPieceAssets): string[] {
  const strokeLines = assets.strokes
    .map(
      (stroke) =>
        `  { x: ${roundHundredth(stroke.x)}, y: ${roundHundredth(stroke.y)}, w: ${roundHundredth(stroke.w)}, h: ${roundHundredth(stroke.h)}, pen: ${stroke.pen}, dur: ${stroke.dur}, median: ${JSON.stringify(stroke.median)}, url: ${JSON.stringify(stroke.url)} },`,
    )
    .join("\n");

  return [
    "// Tàdáwà · Yorùbá Ink — self-contained React calligraphy component.",
    "",
    "import { useEffect, useRef } from 'react';",
    "",
    `const W = ${assets.W};`,
    `const H = ${assets.H};`,
    `const BG: string | null = ${assets.bg ? JSON.stringify(assets.bg) : "null"};`,
    "",
    "interface Stroke {",
    "  x: number; y: number; w: number; h: number;",
    "  pen: number; dur: number; median: number[][]; url: string;",
    "}",
    "",
    `const STROKES: Stroke[] = [\n${strokeLines}\n];`,
    "",
  ];
}

export function buildReactComponentCode(
  assets: ExportedPieceAssets,
  options: { readonly animated: boolean; readonly speed: number },
): string {
  const header = buildHeaderLines(assets);

  if (!options.animated) {
    return [
      ...header,
      "export default function YorubaInkPiece({ className, style }: { className?: string; style?: React.CSSProperties }) {",
      "  const ref = useRef<HTMLCanvasElement>(null);",
      "  useEffect(() => {",
      "    const cv = ref.current;",
      "    if (!cv) return;",
      "    const dpr = Math.min(2, window.devicePixelRatio || 1);",
      "    cv.width = W * dpr; cv.height = H * dpr;",
      "    const g = cv.getContext('2d');",
      "    if (!g) return;",
      "    g.setTransform(dpr, 0, 0, dpr, 0, 0);",
      "    const load = (src: string) => new Promise<HTMLImageElement>((res) => { const i = new Image(); i.onload = () => res(i); i.src = src; });",
      "    let dead = false;",
      "    Promise.all([BG ? load(BG) : null, ...STROKES.map((s) => load(s.url))]).then(([bg, ...imgs]) => {",
      "      if (dead) return;",
      "      g.clearRect(0, 0, W, H);",
      "      if (bg) g.drawImage(bg as HTMLImageElement, 0, 0, W, H);",
      "      g.globalCompositeOperation = 'multiply';",
      "      imgs.forEach((img, i) => g.drawImage(img as HTMLImageElement, STROKES[i].x, STROKES[i].y, STROKES[i].w, STROKES[i].h));",
      "      g.globalCompositeOperation = 'source-over';",
      "    });",
      "    return () => { dead = true; };",
      "  }, []);",
      "  return <canvas ref={ref} className={className} style={{ width: '100%', height: 'auto', display: 'block', ...style }} />;",
      "}",
      "",
    ].join("\n");
  }

  const teach = assets.teach;
  const teachSection = teach
    ? [
        "",
        `const TEACH = ${JSON.stringify(teach)} as const;`,
        `const SLOT_OF: Record<string, number> = ${JSON.stringify(assets.slotOf)};`,
        "",
        ...TEACH_HELPER_LINES,
      ]
    : [];

  return [
    ...header,
    `const GAP = ${assets.gap};`,
    `const TAIL = ${assets.tail};`,
    `const SPEED = ${options.speed};`,
    ...teachSection,
    "",
    "const STARTS: number[] = STROKES.reduce<number[]>((acc, _s, i) => {",
    "  acc.push(i === 0 ? 0 : acc[i - 1] + STROKES[i - 1].dur + GAP);",
    "  return acc;",
    "}, []);",
    "const TOTAL = STARTS[STARTS.length - 1] + STROKES[STROKES.length - 1].dur + TAIL;",
    "",
    "export default function YorubaInkPiece({ play = true, className, style }: { play?: boolean; className?: string; style?: React.CSSProperties }) {",
    "  const ref = useRef<HTMLCanvasElement>(null);",
    "  useEffect(() => {",
    "    const cv = ref.current;",
    "    if (!cv) return;",
    "    const dpr = Math.min(2, window.devicePixelRatio || 1);",
    "    cv.width = W * dpr; cv.height = H * dpr;",
    "    const g = cv.getContext('2d');",
    "    const mask = document.createElement('canvas');",
    "    mask.width = cv.width; mask.height = cv.height;",
    "    const mg = mask.getContext('2d');",
    "    if (!g || !mg) return;",
    "    const load = (src: string) => new Promise<HTMLImageElement>((res) => { const i = new Image(); i.onload = () => res(i); i.src = src; });",
    "    let raf = 0; let dead = false;",
    "    Promise.all([BG ? load(BG) : null, ...STROKES.map((s) => load(s.url))]).then((loaded) => {",
    "      if (dead) return;",
    "      const bg = loaded[0] as HTMLImageElement | null;",
    "      const imgs = loaded.slice(1) as HTMLImageElement[];",
    "      const partial = (i: number, local: number) => {",
    "        const s = STROKES[i];",
    "        const pts = s.median;",
    "        const upto = Math.max(2, Math.round(pts.length * Math.min(1, Math.max(0, local * 1.1))));",
    "        mg.setTransform(1, 0, 0, 1, 0, 0); mg.clearRect(0, 0, mask.width, mask.height);",
    "        mg.setTransform(dpr, 0, 0, dpr, 0, 0); mg.globalCompositeOperation = 'source-over';",
    "        mg.drawImage(imgs[i], s.x, s.y, s.w, s.h);",
    "        mg.globalCompositeOperation = 'destination-in';",
    "        mg.lineCap = 'round'; mg.lineJoin = 'round'; mg.lineWidth = s.pen; mg.strokeStyle = '#000';",
    "        mg.beginPath();",
    "        for (let k = 0; k < upto; k++) k ? mg.lineTo(pts[k][0], pts[k][1]) : mg.moveTo(pts[k][0], pts[k][1]);",
    "        mg.stroke(); mg.globalCompositeOperation = 'source-over';",
    "      };",
    "      const draw = (t: number) => {",
    "        g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, W, H);",
    "        if (bg) g.drawImage(bg, 0, 0, W, H);",
    "        g.globalCompositeOperation = 'multiply';",
    "        for (let i = 0; i < STROKES.length; i++) {",
    "          const local = (t - STARTS[i]) / STROKES[i].dur;",
    "          if (local <= 0) continue;",
    "          if (local >= 1) g.drawImage(imgs[i], STROKES[i].x, STROKES[i].y, STROKES[i].w, STROKES[i].h);",
    "          else { partial(i, local); g.drawImage(mask, 0, 0, W, H); }",
    "        }",
    "        g.globalCompositeOperation = 'source-over';",
    ...(teach
      ? [
          "        paintTeach(g, TEACH, (mi, si) => {",
          "          const idx = SLOT_OF[mi + ':' + si];",
          "          if (idx === undefined) return { phase: 'idle', local: 1 };",
          "          if (t < STARTS[idx]) return { phase: 'upcoming', local: 0 };",
          "          if (t >= STARTS[idx] + STROKES[idx].dur) return { phase: 'done', local: 1 };",
          "          return { phase: 'current', local: (t - STARTS[idx]) / STROKES[idx].dur };",
          "        });",
        ]
      : []),
    "      };",
    "      if (!play) { draw(TOTAL); return; }",
    "      const t0 = performance.now();",
    "      const tick = (now: number) => {",
    "        const t = (now - t0) * SPEED;",
    "        draw(Math.min(t, TOTAL));",
    "        if (t < TOTAL) raf = requestAnimationFrame(tick);",
    "      };",
    "      raf = requestAnimationFrame(tick);",
    "    });",
    "    return () => { dead = true; cancelAnimationFrame(raf); };",
    "  }, [play]);",
    "  return <canvas ref={ref} className={className} style={{ width: '100%', height: 'auto', display: 'block', ...style }} />;",
    "}",
    "",
  ].join("\n");
}
