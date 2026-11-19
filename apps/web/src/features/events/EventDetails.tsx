import type { GetPublicEventResponse as PublicEvent } from "~/api/generated/types.gen";
import {
  formatEventDateTime,
  formatMoney,
  guestMessages,
  type GuestLocale,
} from "~/shared/guest-locale";

/** The guest-facing Event article, shared by the public page and the Organizer preview. */
export function EventDetails({ event, locale }: { event: PublicEvent; locale: GuestLocale }) {
  const t = guestMessages[locale];
  return (
    <article className="event">
      {/* Organizer-supplied copy is shown as entered in every UI language. */}
      <div className="event-programme">
        <h1>{event.title}</h1>
        <p>{event.description}</p>
      </div>
      <dl className="event-details">
        <div>
          <dt>{t.when}</dt>
          <dd>
            <time dateTime={event.startsAt}>
              {formatEventDateTime(locale, event.startsAt, event.timeZone)}
            </time>
          </dd>
        </div>
        <div>
          <dt>{t.where}</dt>
          <dd>{event.venue}</dd>
        </div>
        <div>
          <dt>{t.doorPrice}</dt>
          <dd>
            {event.doorPriceMinor === 0
              ? t.freeAdmission
              : formatMoney(locale, event.doorPriceMinor, event.currency)}
          </dd>
        </div>
      </dl>
    </article>
  );
}
