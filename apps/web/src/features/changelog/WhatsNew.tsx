import { Link } from "@tanstack/react-router";
import { useLocale, useTranslations } from "~/shared/i18n/translations";
import { intlLocale } from "~/shared/locale";
import { useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "~/shared/ui/button";

import type { Release } from "./releases";
import { useReleases } from "./use-releases";

function Notes({ release }: { release: Release }) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <article className="space-y-4 leading-relaxed">
      <h2 className="font-semibold">
        v{release.version} ·{" "}
        <time dateTime={release.date}>
          {new Date(release.date).toLocaleDateString(intlLocale[locale], {
            dateStyle: "long",
            timeZone: "UTC",
          })}
        </time>
      </h2>
      <p>{release.summary}</p>
      {release.changes.map((note) => (
        <div key={note.title}>
          <h3 className="font-medium">
            {note.title}
            {note.organizer && (
              <span className="ml-2 text-xs text-muted-foreground">
                {t("Changelog.organizersOnly")}
              </span>
            )}
          </h3>
          <p className="text-muted-foreground">{note.description}</p>
        </div>
      ))}
    </article>
  );
}

export function Changelog({ organizer }: { organizer: boolean }) {
  const t = useTranslations();
  const locale = useLocale();
  const { history } = useReleases({ locale, organizer });
  return (
    <section className="mx-auto max-w-2xl divide-y [&>article]:py-7">
      <h1 className="py-6 text-3xl font-semibold">{t("Changelog.title")}</h1>
      {history.map((release) => (
        <Notes key={release.version} release={release} />
      ))}
    </section>
  );
}

function readVersion(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Announces the running version until this person dismisses it, and always links to the history. */
export function WhatsNew({ staffId, organizer }: { staffId: string; organizer: boolean }) {
  const t = useTranslations();
  const locale = useLocale();
  const key = `bookie:news:${staffId}:${organizer ? "organizer" : "door"}`;
  const [readUpTo, setReadUpTo] = useState(() => readVersion(key));
  const dialog = useRef<HTMLDialogElement>(null);
  const { current } = useReleases({ locale, organizer });
  const historyLink = (
    <Link className="block underline underline-offset-4" to="/changelog">
      {t("Changelog.title")}
    </Link>
  );
  if (!current) {
    return <section className="mt-4 text-sm">{historyLink}</section>;
  }
  const { version } = current;
  const seen = readUpTo === version;
  function dismiss() {
    setReadUpTo(version);
    try {
      localStorage.setItem(key, version);
    } catch {
      /* Keep dismissed for this visit. */
    }
  }
  const title = t("Changelog.whatsNew");
  return (
    <section className="mt-4 text-sm">
      <div
        className={
          seen
            ? "flex flex-wrap items-center justify-between gap-2"
            : "relative space-y-2 rounded-xl border bg-muted/30 p-4 pr-12"
        }
      >
        <button
          type="button"
          aria-haspopup="dialog"
          className="font-semibold underline underline-offset-4"
          onClick={() => {
            dialog.current?.showModal();
            dismiss();
          }}
        >
          {!seen && <span className="mr-2 inline-block size-2 rounded-full bg-primary" />}
          {title} v{version}
        </button>
        {!seen && (
          <>
            <p>{current.summary}</p>
            <Button
              variant="ghost"
              size="icon"
              className="absolute right-1 top-1"
              aria-label={t("Changelog.dismiss")}
              onClick={dismiss}
            >
              <X />
            </Button>
          </>
        )}
        {historyLink}
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="news-title"
        className="m-auto max-h-[85dvh] w-full max-w-lg space-y-5 overflow-y-auto rounded-xl border bg-background p-6 text-foreground shadow-xl backdrop:bg-black/50"
      >
        <div className="flex items-center gap-4">
          <h2 id="news-title" className="mr-auto text-xl font-semibold">
            {title}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Common.close")}
            onClick={() => dialog.current?.close()}
          >
            <X />
          </Button>
        </div>
        <Notes release={current} />
      </dialog>
    </section>
  );
}
