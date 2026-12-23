import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "~/shared/ui/button";

import type { Locale, Release } from "./releases";
import { useReleases } from "./use-releases";

function useLanguage() {
  const [locale, setLocale] = useState<Locale>(() =>
    navigator.language.startsWith("sv") ? "sv" : "en",
  );
  const toggle = (
    <button
      type="button"
      className="text-sm underline underline-offset-4"
      lang={locale === "en" ? "sv" : "en"}
      onClick={() => setLocale(locale === "en" ? "sv" : "en")}
    >
      {locale === "en" ? "Svenska" : "English"}
    </button>
  );
  return { locale, toggle };
}

function Notes({ release }: { release: Release }) {
  const { locale } = release;
  return (
    <article className="space-y-4 leading-relaxed">
      <h2 className="font-semibold">
        v{release.version} ·{" "}
        <time dateTime={release.date}>
          {new Date(release.date).toLocaleDateString(locale, {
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
                {locale === "sv" ? "Endast arrangörer" : "Organizers only"}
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
  const { locale, toggle } = useLanguage();
  const { history } = useReleases({ locale, organizer });
  return (
    <section lang={locale} className="mx-auto max-w-2xl divide-y [&>article]:py-7">
      <div className="flex items-center justify-between py-6">
        <h1 className="text-3xl font-semibold">
          {locale === "sv" ? "Versionshistorik" : "Changelog"}
        </h1>
        {toggle}
      </div>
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
  const key = `bookie:news:${staffId}:${organizer ? "organizer" : "door"}`;
  const [readUpTo, setReadUpTo] = useState(() => readVersion(key));
  const dialog = useRef<HTMLDialogElement>(null);
  const { locale, toggle } = useLanguage();
  const { current } = useReleases({ locale, organizer });
  const sv = locale === "sv";
  const historyLink = (
    <Link className="block underline underline-offset-4" to="/changelog">
      {sv ? "Versionshistorik" : "Changelog"}
    </Link>
  );
  if (!current) {
    return (
      <section lang={locale} className="mt-4 text-sm">
        {historyLink}
      </section>
    );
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
  const title = sv ? "Nytt i Bookie" : "What’s new in Bookie";
  return (
    <section lang={locale} className="mt-4 text-sm">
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
              aria-label={sv ? "Dölj sammanfattningen" : "Dismiss release summary"}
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
          {toggle}
          <Button
            variant="ghost"
            size="icon"
            aria-label={sv ? "Stäng" : "Close"}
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
