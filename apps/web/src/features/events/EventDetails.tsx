import { CalendarDaysIcon, MapPinIcon, TicketIcon } from "lucide-react";
import { motion } from "motion/react";
import type { PublicEvent, PublicPerformance } from "~/api/generated/types.gen";
import { type GuestPerformance, placesWithDirections } from "./guest-performance";
import {
  formatEventDateTime,
  formatMoney,
  guestMessages,
  type GuestLocale,
} from "~/shared/guest-locale";
import { easeOut } from "~/shared/motion";
import { formatSubchoirs } from "~/shared/subchoirs";

/** The page-load sequence for a guest Event: programme first, then the facts, then the ticket. */
export const programmeEntrance = {
  hidden: { opacity: 0, y: 18 },
  show: (step: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.7, ease: easeOut, delay: 0.08 + step * 0.09 },
  }),
};

/** The body's paragraphs. Blank lines separate them. */
function bodyParagraphs(body: string) {
  return body
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

/** The guest-facing Event article, shared by the public page and the Organizer preview. */
export function EventDetails({
  event,
  locale,
  showPerformance = true,
}: {
  event: GuestPerformance;
  locale: GuestLocale;
  showPerformance?: boolean;
}) {
  const t = guestMessages[locale];
  const { currency } = event;
  const facts = [
    ...(showPerformance
      ? [
          {
            icon: CalendarDaysIcon,
            label: t.when,
            value: (
              <time dateTime={event.startsAt}>
                {formatEventDateTime(locale, event.startsAt, event.timeZone)}
              </time>
            ),
          },
          {
            icon: MapPinIcon,
            label: t.where,
            value: (
              <>
                {event.venue}
                <br />
                {event.address}
              </>
            ),
          },
        ]
      : []),
    {
      icon: TicketIcon,
      label: t.tickets,
      value:
        currency === null ? (
          t.freeAdmission
        ) : (
          <ul>
            {event.priceClasses.map(({ id, name, onlinePriceMinor, doorPriceMinor }) => (
              <li key={id}>
                {name} ·{" "}
                {onlinePriceMinor === 0
                  ? t.freeAdmission
                  : formatMoney(locale, onlinePriceMinor, currency)}
                {doorPriceMinor !== null &&
                  ` · ${t.doorPrice} ${formatMoney(locale, doorPriceMinor, currency)}`}
              </li>
            ))}
          </ul>
        ),
    },
  ];

  return (
    <article className="grid min-w-0 content-start gap-8">
      {/* Organizer-supplied copy is shown as entered in every UI language. */}
      {event.image && (
        <motion.figure className="grid gap-2" variants={programmeEntrance} custom={0}>
          <img
            src={event.image.url}
            alt={event.image.alt}
            width={event.image.width}
            height={event.image.height}
            className="aspect-[3/2] w-full rounded-2xl border object-cover"
            style={{ objectPosition: `${event.image.focalPoint.x}% ${event.image.focalPoint.y}%` }}
          />
          {event.image.credit && (
            <figcaption className="text-xs text-muted-foreground">
              {t.photoCredit}: {event.image.credit}
            </figcaption>
          )}
        </motion.figure>
      )}
      <div className="grid gap-5">
        <motion.h1
          className="display-title text-[clamp(2.6rem,8vw,5.25rem)] [font-variation-settings:'opsz'_72]"
          variants={programmeEntrance}
          custom={0}
        >
          {event.title}
        </motion.h1>
        <motion.p
          className="max-w-[60ch] text-base leading-relaxed whitespace-pre-line text-muted-foreground sm:text-lg"
          variants={programmeEntrance}
          custom={1}
        >
          {event.summary}
        </motion.p>
        {event.subchoirs.length > 0 && (
          <motion.p
            className="text-sm font-medium text-muted-foreground"
            variants={programmeEntrance}
            custom={1}
          >
            {t.performers(formatSubchoirs(event.subchoirs, locale))}
          </motion.p>
        )}
      </div>
      <motion.dl
        className={
          showPerformance
            ? "grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3"
            : "grid overflow-hidden rounded-xl border"
        }
        variants={programmeEntrance}
        custom={2}
      >
        {facts.map(({ icon: Icon, label, value }) => (
          <div key={label} className="flex gap-3 bg-card px-4 py-3.5">
            <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
            <div className="grid min-w-0 gap-0.5">
              <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
              <dd className="text-sm font-medium [overflow-wrap:anywhere]">{value}</dd>
            </div>
          </div>
        ))}
      </motion.dl>
      <motion.div
        className="grid max-w-[60ch] gap-4 leading-relaxed whitespace-pre-line"
        variants={programmeEntrance}
        custom={3}
      >
        {bodyParagraphs(event.body).map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
        {event.paymentNote && <p className="text-muted-foreground">{event.paymentNote}</p>}
      </motion.div>
    </article>
  );
}

/** How to find each place the Performances are at, when an Organizer has written it. */
export function Directions({
  performances,
  locale,
}: {
  performances: PublicPerformance[];
  locale: GuestLocale;
}) {
  const places = placesWithDirections(performances);
  if (!places.length) return null;
  return (
    <motion.section
      aria-labelledby="directions-heading"
      className="grid max-w-[60ch] gap-3"
      variants={programmeEntrance}
      custom={3}
    >
      <h2 id="directions-heading" className="display-title text-3xl">
        {guestMessages[locale].directions}
      </h2>
      {places.map(({ venue, directions }) => (
        <div key={`${venue} ${directions}`} className="grid gap-1 leading-relaxed">
          <h3 className="font-semibold">{venue}</h3>
          <p className="whitespace-pre-line [overflow-wrap:anywhere]">{directions}</p>
        </div>
      ))}
    </motion.section>
  );
}

/** The Event's poster, shown whole, with a link to it in full size. */
export function Poster({
  event: { poster, title },
  locale,
}: {
  event: Pick<PublicEvent, "poster" | "title">;
  locale: GuestLocale;
}) {
  if (!poster) return null;
  return (
    <motion.a
      href={poster.url}
      target="_blank"
      rel="noreferrer"
      className="block w-fit max-w-full"
      variants={programmeEntrance}
      custom={3}
    >
      <img
        src={poster.url}
        alt={guestMessages[locale].posterFor(title)}
        width={poster.width}
        height={poster.height}
        loading="lazy"
        className="h-auto w-full max-w-sm rounded-xl border"
      />
    </motion.a>
  );
}

/** The two-column guest page: the programme beside a ticket that stays in view on wide screens. */
export function GuestEventLayout({
  toolbar,
  programme,
  ticket,
}: {
  toolbar?: React.ReactNode;
  programme: React.ReactNode;
  ticket: React.ReactNode;
}) {
  return (
    <motion.div initial="hidden" animate="show" className="pt-8 sm:pt-10">
      {toolbar && <div className="mb-6 flex justify-end sm:mb-10">{toolbar}</div>}
      <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-16">
        {programme}
        <motion.div
          className="lg:sticky lg:top-[calc(var(--header-height)+1.5rem)]"
          variants={programmeEntrance}
          custom={3.5}
        >
          {ticket}
        </motion.div>
      </div>
    </motion.div>
  );
}
