import { useEffect, useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, type CaptureMonitor, type CaptureMode } from "@/lib/tauri";
import { t } from "@/i18n";
import { dragRect, isClick, toCss, toPhysical, windowAt, type Point, type Rect } from "./geometry";

/**
 * Full-screen overlay on one monitor showing its frozen picture.
 * Drag = region · click = window under the cursor · Enter = whole screen · Esc = cancel.
 */
export function Overlay({ index }: { index: number }) {
  const [info, setInfo] = useState<{ mode: CaptureMode; shot: CaptureMonitor } | null>(null);
  const [start, setStart] = useState<Point | null>(null);
  const [cursor, setCursor] = useState<Point>({ x: -1, y: -1 });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    api
      .captureInfo(index)
      .then(([mode, shot]) => setInfo({ mode, shot }))
      .catch(() => api.captureCancel());
  }, [index]);

  // Show only once the frozen picture is painted: no flash of an empty window.
  useEffect(() => {
    if (!loaded) return;
    const w = getCurrentWindow();
    w.show().then(() => w.setFocus());
  }, [loaded]);

  const scale = info ? info.shot.width / window.innerWidth : 1;
  const finish = (r: Rect) => api.captureFinish(index, r);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") api.captureCancel();
      if (e.key === "Enter" && info) finish({ x: 0, y: 0, width: info.shot.width, height: info.shot.height });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // finish only depends on index + info
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info]);

  const physicalCursor = { x: cursor.x * scale, y: cursor.y * scale };
  const hovered = useMemo(
    () => (info && !start ? windowAt(info.shot.windows, physicalCursor, info.shot.width, info.shot.height) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [info, start, cursor.x, cursor.y],
  );
  if (!info) return null;

  if (info.mode === "color") return <ColorPicker image={info.shot.image} scale={scale} cursor={cursor} onMove={setCursor} onPick={(p) => finish({ x: Math.floor(p.x * scale), y: Math.floor(p.y * scale), width: 1, height: 1 })} />;
  const sel = start ? dragRect(start, cursor) : null;
  const box = sel && !isClick(sel) ? sel : hovered ? toCss(hovered, scale) : null;
  const size = sel && !isClick(sel) ? toPhysical(sel, scale, info.shot.width, info.shot.height) : hovered;

  return (
    <div
      className="fixed inset-0 cursor-crosshair select-none overflow-hidden"
      onMouseDown={(e) => {
        if (e.button === 2) return api.captureCancel();
        setStart({ x: e.clientX, y: e.clientY });
      }}
      onMouseMove={(e) => setCursor({ x: e.clientX, y: e.clientY })}
      onMouseUp={(e) => {
        if (!start) return;
        if (info.mode === "color") {
          setStart(null);
          return finish({ x: Math.floor(e.clientX * scale), y: Math.floor(e.clientY * scale), width: 1, height: 1 });
        }
        const r = dragRect(start, { x: e.clientX, y: e.clientY });
        setStart(null);
        if (!isClick(r)) return finish(toPhysical(r, scale, info.shot.width, info.shot.height));
        if (hovered) return finish(hovered);
        finish({ x: 0, y: 0, width: info.shot.width, height: info.shot.height });
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <img src={convertFileSrc(info.shot.image)} alt="" draggable={false} onLoad={() => setLoaded(true)} className="absolute inset-0 size-full" />
      {/* Dim everything except the selection (box-shadow trick: one element, no seams). */}
      {box ? (
        <div
          className="absolute border-2 border-[#1f6feb]"
          style={{ left: box.x, top: box.y, width: box.width, height: box.height, boxShadow: "0 0 0 100vmax rgba(0,0,0,0.45)" }}
        >
          {size && (
            <span className="absolute -top-7 left-0 rounded bg-black/80 px-1.5 py-0.5 text-xs whitespace-nowrap text-white tabular-nums">
              {size.width} × {size.height}
            </span>
          )}
        </div>
      ) : (
        <div className="absolute inset-0 bg-black/45" />
      )}
      <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 rounded-full bg-black/80 px-4 py-1.5 text-sm text-white">
        {t(`capture.hints.${info.mode}`)}
      </div>
    </div>
  );
}

/** Colour mode: magnifier around the cursor; click copies the pixel's colour. */
function ColorPicker({ image, scale, cursor, onMove, onPick }: { image: string; scale: number; cursor: Point; onMove: (p: Point) => void; onPick: (p: Point) => void }) {
  const ZOOM = 10;
  const SIZE = 150;
  const src = convertFileSrc(image);
  const near = { left: cursor.x + 24 + SIZE > window.innerWidth ? cursor.x - 24 - SIZE : cursor.x + 24, top: cursor.y + 24 + SIZE > window.innerHeight ? cursor.y - 24 - SIZE : cursor.y + 24 };
  return (
    <div
      className="fixed inset-0 cursor-crosshair select-none"
      onMouseMove={(e) => onMove({ x: e.clientX, y: e.clientY })}
      onMouseDown={(e) => (e.button === 2 ? api.captureCancel() : onPick({ x: e.clientX, y: e.clientY }))}
      onContextMenu={(e) => e.preventDefault()}
    >
      <img src={src} alt="" draggable={false} onLoad={() => getCurrentWindow().show().then(() => getCurrentWindow().setFocus())} className="absolute inset-0 size-full" />
      {cursor.x >= 0 && (
        <div
          className="pointer-events-none absolute overflow-hidden rounded-full border-4 border-white shadow-xl"
          style={{
            ...near,
            width: SIZE,
            height: SIZE,
            backgroundImage: `url("${src}")`,
            backgroundRepeat: "no-repeat",
            imageRendering: "pixelated",
            backgroundSize: `${window.innerWidth * ZOOM}px ${window.innerHeight * ZOOM}px`,
            backgroundPosition: `${-cursor.x * ZOOM + SIZE / 2}px ${-cursor.y * ZOOM + SIZE / 2}px`,
          }}
        >
          <span className="absolute top-1/2 left-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 border border-black outline outline-white" />
        </div>
      )}
      <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 rounded-full bg-black/80 px-4 py-1.5 text-sm text-white">
        {t("capture.hints.color")} <span className="sr-only">{scale}</span>
      </div>
    </div>
  );
}
