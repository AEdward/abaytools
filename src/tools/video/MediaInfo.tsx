import { useEffect, useState } from "react";
import { api, inTauri, type MediaInfo } from "@/lib/tauri";
import { t } from "@/i18n";
import { formatTime } from "./options";

const cache = new Map<string, Promise<MediaInfo>>();

function formatSize(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/** One-line ffprobe summary: "1:23 · 1920×1080 h264 30fps · aac · 12.3 MB". */
export function describeMedia(m: MediaInfo): string {
  const parts: string[] = [];
  if (m.duration) parts.push(formatTime(m.duration));
  if (m.video) parts.push(`${m.video.width}×${m.video.height} ${m.video.codec}${m.video.fps ? ` ${Math.round(m.video.fps * 100) / 100}fps` : ""}`);
  if (m.audio) parts.push(m.audio.codec);
  if (m.size) parts.push(formatSize(m.size));
  return parts.join(" · ");
}

/** Lazily probes a file (once per path) and shows its media info. */
export function MediaInfoLine({ path }: { path: string }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!inTauri()) return;
    let live = true;
    let probe = cache.get(path);
    if (!probe) {
      probe = api.probeMedia(path);
      cache.set(path, probe);
    }
    probe.then((m) => live && setText(describeMedia(m))).catch(() => live && setText(t("video.unreadable")));
    return () => {
      live = false;
    };
  }, [path]);
  return text ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{text}</span> : null;
}
