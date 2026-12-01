import { useState } from "react";
import { ToolWorkspace } from "@/components/ToolWorkspace";
import { t } from "@/i18n";
import { DEFAULT_COMPRESS_OPTIONS, compressOptionsError, type CompressOptions } from "./options";
import { CompressOptionsPanel } from "./panel";
import { SavedLine, SizeEstimate } from "./sizes";

export default function CompressTool() {
  const [options, setOptions] = useState<CompressOptions>(DEFAULT_COMPRESS_OPTIONS);
  return (
    <div className="flex flex-col gap-4 p-8">
      <header>
        <h1 className="text-2xl font-semibold">{t("tools.compress.name")}</h1>
        <p className="text-sm text-muted-foreground">{t("tools.compress.summary")}</p>
      </header>
      <ToolWorkspace
        tool="compress"
        options={options}
        canStart={compressOptionsError(options) === null}
        fileDetail={(p) => <SizeEstimate path={p} options={options} />}
        jobDetail={(j) => <SavedLine job={j} />}
      >
        <CompressOptionsPanel value={options} onChange={setOptions} />
      </ToolWorkspace>
    </div>
  );
}
