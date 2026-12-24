import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { PencilIcon } from "lucide-react";
import { useRef, useState } from "react";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { formatMoney } from "~/shared/guest-locale";
import { PageHeader } from "~/shared/page";
import { formatSubchoirs } from "~/shared/subchoirs";
import { Button } from "~/shared/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "~/shared/ui/table";
import { EventDetailsForm } from "./EventDetailsForm";
import { EventImagePanel } from "./EventImagePanel";
import { EventPosterPanel } from "./EventPosterPanel";
import { useOrganizerEvent } from "./EventLayout";
import { storeEvent } from "./staff-events";

/**
 * The first step of a new Event: what guests read and what tickets cost. Its Performances are
 * added next, on the Event's own page.
 */
export function NewEventScreen() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        back={{ label: "All Events", to: "/staff", search: {} }}
        title="New Event"
        meta="Start with what every performance shares. You’ll add dates next. Nothing is public until you publish a performance."
      />
      <EventDetailsForm
        event={null}
        onSaved={(event) => {
          storeEvent(queryClient, event);
          void navigate({ to: "/staff/events/$eventId", params: { eventId: event.id } });
        }}
      />
    </section>
  );
}

/** The Event's copy, link and ticket settings, shared by every Performance. */
export function EventDetailsScreen({ eventId }: { eventId: string }) {
  const event = useOrganizerEvent(eventId);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  if (!event.data) return null;

  function finishEditing(didSave: boolean) {
    setSaved(didSave);
    setEditing(false);
    requestAnimationFrame(() => editButton.current?.focus());
  }

  return (
    <div className="grid gap-6">
      {!editing && (
        <div className="flex items-center justify-end gap-3">
          {saved && (
            <p role="status" className="text-sm font-medium text-success">
              Changes saved.
            </p>
          )}
          <Button ref={editButton} variant="outline" onClick={() => setEditing(true)}>
            <PencilIcon aria-hidden="true" />
            Edit
          </Button>
        </div>
      )}
      <div className="min-w-0 max-w-3xl rounded-2xl border bg-card p-4 sm:p-6">
        {editing ? (
          <EventDetailsForm
            key={event.data.id}
            event={event.data}
            onSaved={(updated) => {
              storeEvent(queryClient, updated);
              finishEditing(true);
            }}
            onCancel={() => finishEditing(false)}
            onStale={() => void event.refetch()}
          />
        ) : (
          <EventDetailsSummary event={event.data} />
        )}
      </div>
      <div className="min-w-0 max-w-3xl">
        <EventImagePanel
          key={event.data.id}
          event={event.data}
          onSaved={(updated) => storeEvent(queryClient, updated)}
        />
      </div>
      <div className="min-w-0 max-w-3xl">
        <EventPosterPanel
          key={event.data.id}
          event={event.data}
          onSaved={(updated) => storeEvent(queryClient, updated)}
        />
      </div>
    </div>
  );
}

function EventDetailsSummary({ event }: { event: OrganizerEvent }) {
  return (
    <div className="grid gap-8">
      <section className="grid gap-5">
        <h2 className="text-xl font-semibold">Concert Info</h2>
        <dl className="grid gap-4 text-sm">
          <div className="grid gap-1">
            <dt className="font-medium">Title</dt>
            <dd className="text-muted-foreground [overflow-wrap:anywhere]">
              {event.title || "Untitled Event"}
            </dd>
          </div>
          <div className="grid gap-1">
            <dt className="font-medium">Summary</dt>
            <dd className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
              {event.summary || "No summary"}
            </dd>
          </div>
          <div className="grid gap-1">
            <dt className="font-medium">Body</dt>
            <dd className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
              {event.body || "No body"}
            </dd>
          </div>
          <div className="grid gap-1">
            <dt className="font-medium">Payment note</dt>
            <dd className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
              {event.paymentNote || "No payment note"}
            </dd>
          </div>
          <div className="grid gap-1">
            <dt className="font-medium">Performing subchoirs</dt>
            <dd className="text-muted-foreground">
              {event.subchoirs.length ? formatSubchoirs(event.subchoirs, "en") : "None named"}
            </dd>
          </div>
        </dl>
      </section>
      <section className="grid gap-5 border-t pt-6">
        <h2 className="text-xl font-semibold">Location</h2>
        <dl className="grid gap-4 text-sm">
          <div className="grid gap-1">
            <dt className="font-medium">Venue</dt>
            <dd className="text-muted-foreground [overflow-wrap:anywhere]">
              {event.venue || "No venue"}
              {event.address && (
                <>
                  <br />
                  {event.address}
                </>
              )}
            </dd>
          </div>
          <div className="grid gap-1">
            <dt className="font-medium">Directions</dt>
            <dd className="whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">
              {event.directions || "No directions"}
            </dd>
          </div>
        </dl>
      </section>
      <section className="grid gap-5 border-t pt-6">
        <h2 className="text-xl font-semibold">Tickets</h2>
        {event.currency === null ? (
          <p className="text-sm text-muted-foreground">
            Free entry. Guests come without booking, so there are no prices, seats or door list.
          </p>
        ) : (
          <TicketSettings event={event} currency={event.currency} />
        )}
      </section>
    </div>
  );
}

function TicketSettings({ event, currency }: { event: OrganizerEvent; currency: string }) {
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Price class</TableHead>
            <TableHead scope="col">Online price</TableHead>
            <TableHead scope="col">Door price</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {event.priceClasses.map(({ id, name, onlinePriceMinor, doorPriceMinor }) => (
            <TableRow key={id}>
              <TableCell className="font-medium whitespace-normal [overflow-wrap:anywhere]">
                {name}
              </TableCell>
              <TableCell>{formatMoney("en", onlinePriceMinor, currency)}</TableCell>
              <TableCell>
                {doorPriceMinor === null
                  ? "Same as online"
                  : formatMoney("en", doorPriceMinor, currency)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <dl className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
        <dt className="font-medium">Online payment requested</dt>
        <dd>{event.allowOnline ? "Yes" : "No"}</dd>
        <dt className="font-medium">Guests can pay at the door</dt>
        <dd className="text-muted-foreground">{event.allowReservations ? "Yes" : "No"}</dd>
      </dl>
    </>
  );
}
