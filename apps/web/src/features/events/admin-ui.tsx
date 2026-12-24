import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useLocale, useTranslations } from "~/shared/i18n/translations";
import { formatInEventTime } from "~/shared/event-time";
import { intlLocale, type Locale } from "~/shared/locale";
import { motion } from "motion/react";
import { useState } from "react";
import type { OrganizerPerformance } from "~/api/generated/types.gen";
import { easeOut } from "~/shared/motion";
import { buttonVariants } from "~/shared/ui/button";
import { cn } from "~/shared/utils";
import { type PerformanceTone, performanceStatus } from "./event-status";

const toneStyles: Record<PerformanceTone, string> = {
  draft: "border-dashed border-muted-foreground/50 text-muted-foreground",
  live: "border-success/25 bg-success/10 text-success",
  paused: "border-destructive/25 bg-destructive/10 text-destructive",
  held: "border-primary/20 bg-accent text-accent-foreground",
  full: "border-foreground bg-foreground text-background",
  over: "border-border bg-muted text-muted-foreground",
};

/** Where a Performance stands, worded the same on every Organizer screen. */
export function StatusChip({
  show,
  className,
}: {
  show: OrganizerPerformance;
  className?: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const { state, tone } = performanceStatus(show);
  return (
    <span
      className={cn(
        "inline-flex h-6 w-fit items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold whitespace-nowrap",
        toneStyles[tone],
        className,
      )}
    >
      {tone === "live" && (
        <span
          aria-hidden="true"
          className="size-1.5 rounded-full bg-current motion-safe:animate-pulse"
        />
      )}
      {state === "notOpenYet" && show.bookingOpensAt
        ? t("PerformanceOpens", {
            date: formatInEventTime(locale, show.bookingOpensAt, show.timeZone),
          })
        : t(`PerformanceState.${state}`)}
    </span>
  );
}

/**
 * How full the house is: reserved tickets against places. The bar grows when the number
 * changes, so an Organizer sees a sale or a capacity change land.
 */
export function HouseFill({
  reserved,
  capacity,
  muted = false,
  className,
}: {
  reserved: number;
  capacity: number;
  muted?: boolean;
  className?: string;
}) {
  const t = useTranslations();
  const share = capacity > 0 ? Math.min(1, reserved / capacity) : 0;
  return (
    <div className={cn("grid gap-1.5", className)}>
      <p className="flex items-baseline justify-between gap-2 text-sm">
        <span>
          {t.rich("Events.reservedOf", {
            reserved,
            capacity,
            strong: (chunks) => <span className="font-semibold tabular">{chunks}</span>,
            muted: (chunks) => <span className="text-muted-foreground">{chunks}</span>,
          })}
        </span>
        {capacity > 0 && (
          <span className="text-xs text-muted-foreground tabular">{Math.round(share * 100)}%</span>
        )}
      </p>
      <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-full bg-muted">
        <motion.span
          className={cn(
            "block h-full origin-left rounded-full",
            muted ? "bg-muted-foreground/40" : "bg-primary",
          )}
          initial={false}
          animate={{ scaleX: share }}
          transition={{ duration: 0.6, ease: easeOut }}
        />
      </span>
    </div>
  );
}

function dateParts(locale: Locale, iso: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat(intlLocale[locale], {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  })
    .formatToParts(new Date(iso))
    .reduce<Record<string, string>>((all, part) => ({ ...all, [part.type]: part.value }), {});
  return parts;
}

/** The date of a Performance set like a programme: weekday, a large day and the month. */
export function DateStub({
  startsAt,
  timeZone,
  draft = false,
  className,
}: {
  startsAt: string;
  timeZone: string;
  draft?: boolean;
  className?: string;
}) {
  const locale = useLocale();
  const { weekday, day, month } = dateParts(locale, startsAt, timeZone);
  return (
    <div
      aria-hidden="true"
      className={cn(
        "grid h-[4.25rem] w-16 shrink-0 place-content-center justify-items-center rounded-xl border text-center leading-none",
        draft
          ? "border-dashed border-muted-foreground/40 bg-transparent"
          : "bg-accent text-accent-foreground",
        className,
      )}
    >
      <span className="text-[0.6875rem] font-semibold">{weekday}</span>
      <span className="font-display text-[1.75rem] font-medium tabular [font-variation-settings:'opsz'_36]">
        {day}
      </span>
      <span className="text-[0.6875rem] font-semibold">{month}</span>
    </div>
  );
}

/** The time of day and the zone abbreviation, such as `19:00 CET`. */
export function formatShowTime(locale: Locale, iso: string, timeZone: string) {
  return new Intl.DateTimeFormat(intlLocale[locale], {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(new Date(iso));
}

/** A full date for sentences and labels, such as `Fri 2 Apr 2027, 19:00`. */
export function formatShowDate(locale: Locale, iso: string, timeZone: string) {
  return new Intl.DateTimeFormat(intlLocale[locale], {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(new Date(iso));
}

/** A public link with copy and open buttons. */
export function ShareLink({ path, kind }: { path: string; kind: "event" | "performance" }) {
  const t = useTranslations();
  const url = `${window.location.origin}${path}`;
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
      <a
        href={path}
        target="_blank"
        rel="noreferrer"
        className="min-w-0 truncate text-sm font-medium text-foreground decoration-muted-foreground/50"
        aria-label={t(`ShareLink.${kind}.open`, { url })}
      >
        {url.replace(/^https?:\/\//, "")}
        <ExternalLinkIcon
          aria-hidden="true"
          className="ml-1 inline size-3.5 text-muted-foreground"
        />
      </a>
      <button
        type="button"
        className={buttonVariants({ variant: "ghost", size: "sm", className: "h-7" })}
        onClick={() =>
          navigator.clipboard.writeText(url).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
        {copied ? t("ShareLink.copied") : t(`ShareLink.${kind}.copy`)}
      </button>
      <span role="status" className="sr-only">
        {copied === true && t("ShareLink.done")}
        {copied === false && t("ShareLink.failed")}
      </span>
    </div>
  );
}
