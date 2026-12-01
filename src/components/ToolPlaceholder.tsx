import { t } from "@/i18n";
import type { ToolId } from "@/tools/registry";
import { ToolWorkspace } from "./ToolWorkspace";

/** Tool screen used until each tool gets its real options (phases 2-8). Runs a demo job. */
export function ToolPlaceholder({ id }: { id: ToolId }) {
  return (
    <div className="flex flex-col gap-4 p-8">
      <header>
        <h1 className="text-2xl font-semibold">{t(`tools.${id}.name`)}</h1>
        <p className="text-sm text-muted-foreground">{t(`tools.${id}.summary`)}</p>
      </header>
      <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">{t("placeholder.demo")}</p>
      <ToolWorkspace tool={id} />
    </div>
  );
}
