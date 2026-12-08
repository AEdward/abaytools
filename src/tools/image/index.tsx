import { useState } from "react";
import { ToolWorkspace } from "@/components/ToolWorkspace";
import { t } from "@/i18n";
import { DEFAULT_IMAGE_OPTIONS, IMAGE_INPUT_EXTS, type ImageOptions } from "./presets";
import { ImageOptionsPanel, imageOptionsValid } from "./options";

export default function ImageTool() {
  const [options, setOptions] = useState<ImageOptions>(DEFAULT_IMAGE_OPTIONS);
  const [files, setFiles] = useState<string[]>([]);
  return (
    <div className="flex flex-col gap-4 p-8">
      <header>
        <h1 className="text-2xl font-semibold">{t("tools.image.name")}</h1>
        <p className="text-sm text-muted-foreground">{t("tools.image.summary")}</p>
      </header>
      <ToolWorkspace tool="image" options={options} accept={IMAGE_INPUT_EXTS} canStart={imageOptionsValid(options)} onFilesChange={setFiles}>
        <ImageOptionsPanel value={options} onChange={setOptions} file={files[0] ?? null} />
      </ToolWorkspace>
    </div>
  );
}
