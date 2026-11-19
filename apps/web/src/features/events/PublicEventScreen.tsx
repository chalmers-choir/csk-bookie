import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { useQuery } from "@tanstack/react-query";
import { client } from "~/api/client";
import { getPublicEvent } from "~/api/generated/sdk.gen";
import type { GetPublicEventResponse } from "~/api/generated/types.gen";

interface EventScreenProps {
  slug: string;
}

async function queryPublicEvent(slug: string, signal: AbortSignal) {
  const result = await getPublicEvent({ client, path: { slug }, signal });
  if (result.response?.status === 404 && result.error?.code === "EVENT_NOT_FOUND") return null;
  if (!result.data) throw new Error("Could not load the event");
  return result.data;
}

function formatEventTime(event: GetPublicEventResponse) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: event.timeZone,
  }).format(new Date(event.startsAt));
}

function formatDoorPrice(event: GetPublicEventResponse) {
  if (event.doorPriceMinor === 0) return "Free admission";

  const formatter = new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: event.currency,
  });
  const minorUnits = 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 2);
  return formatter.format(event.doorPriceMinor / minorUnits);
}

export function PublicEventScreen({ slug }: EventScreenProps) {
  const eventQuery = useQuery({
    queryKey: ["public-event", slug],
    queryFn: ({ signal }) => queryPublicEvent(slug, signal),
    retry: false,
  });

  if (eventQuery.isPending)
    return (
      <p className="notice" role="status">
        Loading event…
      </p>
    );

  if (eventQuery.isError) {
    return (
      <section className="notice">
        <h1>Couldn’t load the event</h1>
        <Alert className="mt-4 max-w-lg" variant="destructive">
          <AlertDescription>Check your connection and try again.</AlertDescription>
        </Alert>
        <Button
          className="mt-4"
          type="button"
          disabled={eventQuery.isFetching}
          onClick={() => void eventQuery.refetch()}
        >
          {eventQuery.isFetching ? "Retrying…" : "Try again"}
        </Button>
      </section>
    );
  }

  const event = eventQuery.data;
  if (!event) {
    return (
      <section className="notice">
        <h1>Event unavailable</h1>
        <p>Check the event link you received from CSK.</p>
      </section>
    );
  }

  return (
    <article className="event">
      <div className="event-programme">
        <h1>{event.title}</h1>
        <p>{event.description}</p>
      </div>
      <dl className="event-details">
        <div>
          <dt>When</dt>
          <dd>
            <time dateTime={event.startsAt}>{formatEventTime(event)}</time>
          </dd>
        </div>
        <div>
          <dt>Where</dt>
          <dd>{event.venue}</dd>
        </div>
        <div>
          <dt>Door price</dt>
          <dd>{formatDoorPrice(event)}</dd>
        </div>
      </dl>
    </article>
  );
}
