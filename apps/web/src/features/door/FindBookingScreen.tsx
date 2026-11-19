import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Field, FieldLabel } from "~/shared/ui/field";
import { Input } from "~/shared/ui/input";
import { DoorAccessEnded, DoorEventSummary, useDoorEvent } from "./DoorEvent";
import { DoorAccessLost, doorBookingSearchQuery } from "./door-api";
import { paymentSummary } from "./door-copy";

/** Search the selected Event's Bookings by reference or contact name. */
export function FindBookingScreen({ eventId }: { eventId: string }) {
  const id = useId();
  const event = useDoorEvent(eventId);
  const [draft, setDraft] = useState("");
  // The search term stays in memory only. Guest names never reach the URL.
  const [search, setSearch] = useState("");
  const results = useInfiniteQuery({
    ...doorBookingSearchQuery(eventId, search),
    enabled: search.length > 0,
  });

  if (event.data === null || results.error instanceof DoorAccessLost) {
    return <DoorAccessEnded eventId={eventId} />;
  }

  const bookings = results.data?.pages.flatMap((page) => page.bookings);

  return (
    <section className="notice door">
      {event.data && <DoorEventSummary event={event.data} />}
      <h1>Find Booking</h1>
      <form
        className="mt-6 flex max-w-lg flex-wrap items-end gap-3"
        role="search"
        onSubmit={(submitEvent) => {
          submitEvent.preventDefault();
          setSearch(draft.trim());
        }}
      >
        <Field className="min-w-60 flex-1">
          <FieldLabel htmlFor={`${id}-search`}>Booking reference or contact name</FieldLabel>
          <Input
            id={`${id}-search`}
            value={draft}
            onChange={(changeEvent) => setDraft(changeEvent.target.value)}
            maxLength={100}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        <Button type="submit">Search</Button>
      </form>

      {results.isFetching && !results.isFetchingNextPage && (
        <p className="mt-4" role="status">
          Searching…
        </p>
      )}
      {results.isError && (
        <Alert className="mt-4 max-w-lg" variant="destructive">
          <AlertDescription>
            Couldn’t search Bookings.{" "}
            <Button variant="link" className="h-auto p-0" onClick={() => void results.refetch()}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {bookings?.length === 0 && <p>No Bookings match “{search}”.</p>}
      {bookings && bookings.length > 0 && (
        <ul className="door-results">
          {bookings.map((booking) => (
            <li key={booking.id}>
              <Link
                to="/staff/events/$eventId/bookings/$bookingId"
                params={{ eventId, bookingId: booking.id }}
              >
                <span className="booking-reference">{booking.reference}</span>
                <span>{booking.contactName}</span>
                <span className="text-muted-foreground">
                  {booking.checkedInCount} of {booking.ticketCount} checked in ·{" "}
                  {paymentSummary(booking.payment)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {results.hasNextPage && (
        <Button
          className="mt-4"
          variant="outline"
          disabled={results.isFetchingNextPage}
          onClick={() => void results.fetchNextPage()}
        >
          Show more
        </Button>
      )}
    </section>
  );
}
