import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { PageHeader } from "~/shared/page";
import { EventDetailsPrototype } from "./EventDetailsPrototype";
import { EventDetailsForm } from "./EventDetailsForm";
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
  if (!event.data) return null;
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).has("variant")) {
    return <EventDetailsPrototype event={event.data} />;
  }
  return (
    <div className="max-w-3xl">
      <EventDetailsForm
        key={event.data.id}
        event={event.data}
        onSaved={(saved) => storeEvent(queryClient, saved)}
        onStale={() => void event.refetch()}
      />
    </div>
  );
}
