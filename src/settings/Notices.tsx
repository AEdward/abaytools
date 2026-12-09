import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Sparkles, Star, X } from "lucide-react";
import { inTauri } from "@/lib/tauri";
import { useSettings } from "@/store/settings";
import { t } from "@/i18n";
import { notesSince, REVIEW_URL, shouldAskReview } from "./noticeRules";

const btn = "rounded-md px-2.5 py-0.5 focus-visible:outline-2 focus-visible:outline-primary";

/** After an update: what changed, shown once. A fresh install just remembers its version. */
export function WhatsNew() {
  const last = useSettings((s) => s.lastSeenVersion);
  const setLast = useSettings((s) => s.setLastSeenVersion);
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    if (!inTauri()) return;
    getVersion()
      .then((v) => {
        setCurrent(v);
        if (useSettings.getState().lastSeenVersion === null) setLast(v);
      })
      .catch(() => {});
  }, [setLast]);

  if (!current) return null;
  const notes = notesSince(last, current);
  if (notes.length === 0) return null;
  return (
    <section aria-label={t("notices.whatsNew").replace("{v}", current)} className="border-b border-border bg-primary/5 px-4 py-2 text-sm">
      <div className="flex items-start gap-3">
        <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <div className="flex-1">
          <p className="font-semibold">{t("notices.whatsNew").replace("{v}", current)}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
            {notes.flatMap((n) => n.items).map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        <button type="button" onClick={() => setLast(current)} className={`${btn} bg-primary text-primary-foreground hover:bg-primary-hover`}>
          {t("notices.gotIt")}
        </button>
      </div>
    </section>
  );
}

/** After a few successful jobs, ask once for a review. "Not now" and "Leave a review" both end it. */
export function ReviewPrompt() {
  const count = useSettings((s) => s.successfulJobs);
  const asked = useSettings((s) => s.reviewAsked);
  const done = useSettings((s) => s.setReviewAsked);
  if (!shouldAskReview(count, asked)) return null;
  return (
    <div role="status" className="flex items-center gap-3 border-b border-border bg-muted px-4 py-1.5 text-sm">
      <Star className="size-4 text-amber-500" aria-hidden />
      <span>{t("notices.review")}</span>
      <button
        type="button"
        onClick={() => {
          done();
          void openUrl(REVIEW_URL);
        }}
        className={`${btn} bg-primary text-primary-foreground hover:bg-primary-hover`}
      >
        {t("notices.leaveReview")}
      </button>
      <button type="button" onClick={done} aria-label={t("notices.notNow")} className="ml-auto rounded p-1 hover:bg-background">
        <X className="size-4" />
      </button>
    </div>
  );
}
