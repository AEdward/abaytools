import { useState } from "react";
import { ToolWorkspace } from "@/components/ToolWorkspace";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { MediaInfoLine } from "@/tools/video/MediaInfo";
import { Editor } from "./Editor";
import { Join } from "./Join";
import { TagEditor } from "./TagEditor";
import { DEFAULT_AUDIO_OPTIONS, toBackend, type AudioOptions } from "./options";
import { AudioOptionsPanel } from "./panel";

const MODES = ["convert", "edit", "join", "tags"] as const;
type Mode = (typeof MODES)[number];

export default function AudioTool() {
  const [mode, setMode] = useState<Mode>("convert");
  const [options, setOptions] = useState<AudioOptions>(DEFAULT_AUDIO_OPTIONS);
  return (
    <div className="flex flex-col gap-4 p-8">
      <header>
        <h1 className="text-2xl font-semibold">{t("tools.audio.name")}</h1>
        <p className="text-sm text-muted-foreground">{t("tools.audio.summary")}</p>
      </header>
      <div role="tablist" aria-label={t("audio.modes")} className="flex gap-1 border-b border-border">
        {MODES.map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            className={cn("-mb-px border-b-2 px-3 py-1.5 text-sm", mode === m ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {t(`audio.mode.${m}`)}
          </button>
        ))}
      </div>
      {/* Both stay mounted, so switching tabs never loses an edit or the file list. */}
      <div role="tabpanel" hidden={mode !== "convert"}>
        {/* Any file ffmpeg reads is accepted, videos too; files without sound fail as their own job. */}
        <ToolWorkspace tool="audio" options={toBackend(options)} fileDetail={(p) => <MediaInfoLine path={p} />}>
          <AudioOptionsPanel value={options} onChange={setOptions} />
        </ToolWorkspace>
      </div>
      <div role="tabpanel" hidden={mode !== "edit"}>
        <Editor />
      </div>
      <div role="tabpanel" hidden={mode !== "join"}>
        <Join />
      </div>
      <div role="tabpanel" hidden={mode !== "tags"}>
        <TagEditor />
      </div>
    </div>
  );
}
