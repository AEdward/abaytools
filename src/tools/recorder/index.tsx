import { useLimits } from "@/license/store";
import { useCallback, useState } from "react";
import { useLocation } from "react-router-dom";
import { FilmIcon, Plus } from "lucide-react";
import { api } from "@/lib/tauri";
import { baseName } from "@/components/FileList";
import { UpgradeBanner } from "@/license/UpgradeBanner";
import { t } from "@/i18n";
import { Recording } from "./Recording";
import { Editor } from "./Editor";

const link = "inline-flex items-center gap-1.5 text-sm text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary";

export default function RecorderTool() {
  const location = useLocation();
  const navEdit = (location.state as { edit?: string } | null)?.edit ?? null;
  const [editing, setEditing] = useState<string | null>(navEdit);
  // "Open in editor" from the capture preview navigates here again: follow it.
  const [seenKey, setSeenKey] = useState(location.key);
  if (seenKey !== location.key) {
    setSeenKey(location.key);
    if (navEdit) setEditing(navEdit);
  }
  const [notice, setNotice] = useState<string | null>(null);

  const onDone = useCallback((path: string) => {
    setEditing(path);
    setNotice((n) => n ?? t("recorder.saved").replace("{name}", baseName(path)));
  }, []);
  const recorderSecs = useLimits("recorder").recorderSecs;
  const onLimit = useCallback(() => setNotice(t("recorder.hitLimit").replace("{n}", String(Math.round((recorderSecs ?? 900) / 60)))), [recorderSecs]);

  const openVideo = async () => {
    const [file] = await api.pickFiles();
    if (file) {
      setNotice(null);
      setEditing(file);
    }
  };

  return (
    <div className="flex flex-col gap-4 p-8">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">{t("tools.recorder.name")}</h1>
          <p className="text-sm text-muted-foreground">{t("tools.recorder.summary")}</p>
        </div>
        <div className="flex gap-4">
          {editing && (
            <button type="button" onClick={() => setEditing(null)} className={link}>
              <Plus className="size-4" /> {t("recorder.newRecording")}
            </button>
          )}
          <button type="button" onClick={openVideo} className={link}>
            <FilmIcon className="size-4" /> {t("recorder.openVideo")}
          </button>
        </div>
      </header>
      <UpgradeBanner tool="recorder" />
      {notice && (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {notice}
        </p>
      )}
      {editing ? <Editor key={editing} path={editing} /> : <Recording onDone={onDone} onLimit={onLimit} />}
    </div>
  );
}
