import { t } from "@/i18n";
import type { ToolId } from "@/tools/registry";

export function ToolPlaceholder({ id }: { id: ToolId }) {
  return (
    <div className="flex h-full flex-col gap-4 p-8">
      <header>
        <h1 className="text-2xl font-semibold">{t(`tools.${id}.name`)}</h1>
        <p className="text-sm text-muted-foreground">{t(`tools.${id}.summary`)}</p>
      </header>
      <div className="flex flex-1 items-center justify-center rounded-xl border-2 border-dashed border-border text-muted-foreground">
        {t("placeholder.comingSoon")}
      </div>
    </div>
  );
}
