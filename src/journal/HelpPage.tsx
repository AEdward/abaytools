// Help: short guides with search, all offline. The "?" in the top bar opens the guide for the
// page you are on (/help?topic=...).
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import { CircleHelp, Search } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { btn, focus, input } from "./ui";
import { TOPICS, matches, parseBody, topicFor, type Topic } from "./help";

const CONTACT = "https://abaytools.com/contact";

/** "?" in the top bar: the guide for the current page. */
export function HelpButton() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <button type="button" aria-label={t("journal.help.thisPage")} title={t("journal.help.thisPage")} onClick={() => navigate(`/help?topic=${topicFor(pathname)}`)} className={cn("rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground", focus)}>
      <CircleHelp className="size-5" aria-hidden />
    </button>
  );
}

function Guide({ id, open }: { id: Topic; open: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: "start" });
  }, [open]);
  return (
    <details ref={ref} open={open} className="scroll-mt-4 rounded-xl border border-border">
      <summary className={cn("cursor-pointer rounded-xl px-4 py-3 font-semibold hover:bg-muted", focus)}>{t(`journal.help.topics.${id}.title`)}</summary>
      <div className="flex max-w-prose flex-col gap-3 px-4 pb-4 text-sm leading-relaxed">
        {parseBody(t(`journal.help.topics.${id}.body`)).map((b, i) =>
          b.kind === "text" ? (
            <p key={i}>{b.lines[0]}</p>
          ) : b.kind === "steps" ? (
            <ol key={i} className="list-decimal space-y-1 pl-5">
              {b.lines.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ol>
          ) : (
            <ul key={i} className="list-disc space-y-1 pl-5">
              {b.lines.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          ),
        )}
      </div>
    </details>
  );
}

export default function HelpPage() {
  const [params] = useSearchParams();
  const topic = params.get("topic");
  const [q, setQ] = useState("");
  const found = useMemo(() => TOPICS.filter((id) => matches(q, ["title", "words", "body"].map((k) => t(`journal.help.topics.${id}.${k}`)).join(" "))), [q]);
  return (
    <div className="flex max-w-3xl flex-col gap-4 p-6">
      <div>
        <h1 className="text-xl font-semibold">{t("journal.help.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("journal.help.intro")}</p>
      </div>
      <label className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden />
        <input type="search" aria-label={t("journal.help.search")} placeholder={t("journal.help.search")} className={cn(input, "py-2 pl-8")} value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {found.map((id) => (
        // A single search result opens by itself.
        <Guide key={`${id}:${topic}:${found.length === 1}`} id={id} open={q.trim() ? found.length === 1 : id === topic} />
      ))}
      {!found.length && <p className="text-sm text-muted-foreground">{t("journal.help.none")}</p>}
      <button type="button" className={cn(btn, "w-fit")} onClick={() => void openUrl(CONTACT)}>
        {t("journal.help.contact")}
      </button>
    </div>
  );
}
