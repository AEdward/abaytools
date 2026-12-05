import { useState } from "react";
import { ToolWorkspace } from "@/components/ToolWorkspace";
import { t } from "@/i18n";
import { DEFAULT_VIDEO_OPTIONS, toBackend, videoOptionsError, type VideoOptions } from "./options";
import { VideoOptionsPanel } from "./panel";
import { MediaInfoLine } from "./MediaInfo";

export default function VideoTool() {
  const [options, setOptions] = useState<VideoOptions>(DEFAULT_VIDEO_OPTIONS);
  return (
    <div className="flex flex-col gap-4 p-8">
      <header>
        <h1 className="text-2xl font-semibold">{t("tools.video.name")}</h1>
        <p className="text-sm text-muted-foreground">{t("tools.video.summary")}</p>
      </header>
      {/* No extension filter: anything ffprobe reads is accepted; unreadable files fail as their own job. */}
      <ToolWorkspace
        tool="video"
        options={toBackend(options)}
        canStart={videoOptionsError(options) === null}
        fileDetail={(p) => <MediaInfoLine path={p} />}
        reorderable={options.merge}
      >
        <VideoOptionsPanel value={options} onChange={setOptions} />
      </ToolWorkspace>
    </div>
  );
}
