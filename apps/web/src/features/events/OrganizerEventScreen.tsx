import { useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "~/shared/i18n/translations";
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
  const t = useTranslations();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        back={{ label: t("Common.allEvents"), to: "/staff", search: {} }}
        title={t("Events.new")}
        meta={t("EventForm.intro")}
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
  const t = useTranslations();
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
              {t("Common.changesSaved")}
            </p>
          )}
          <Button ref={editButton} variant="outline" onClick={() => setEditing(true)}>
            <PencilIcon aria-hidden="true" />
            {t("Common.edit")}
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
  const t = useTranslations();
  const locale = useLocale();
  return (
    <div className="grid gap-8">
      <section className="grid gap-5">
        <h2 className="text-xl font-semibold">{t("EventForm.info")}</h2>
        <dl className="grid gap-4 text-sm">
          <div className="grid gap-1">
            <dt className="font-medium">{t("EventForm.title")}</dt>
            <dd className="text-muted-foreground [overflow-wrap:anywhere]">
              {event.title || t("Common.untitledEvent")}
            </dd>
          </div>
          <div className="grid gap-1">
            <dt className="font-medium">{t("EventForm.summary")}</dt>
            <dd className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
              {event.summary || t("EventSummary.noSummary")}
            </dd>
          </div>
          <div className="grid gap-1">
            <dt className="font-medium">{t("EventForm.body")}</dt>
            <dd className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
              {event.body || t("EventSummary.noBody")}
            </dd>
          </div>
          <div className="grid gap-1">
            <dt className="font-medium">{t("EventForm.paymentNote")}</dt>
            <dd className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
              {event.paymentNote || t("EventSummary.noPaymentNote")}
            </dd>
          </div>
          <div className="grid gap-1">
            <dt className="font-medium">{t("EventForm.subchoirs")}</dt>
            <dd className="text-muted-foreground">
              {event.subchoirs.length
                ? formatSubchoirs(event.subchoirs, locale)
                : t("EventSummary.noSubchoirs")}
            </dd>
          </div>
        </dl>
      </section>
      <section className="grid gap-5 border-t pt-6">
        <h2 className="text-xl font-semibold">{t("EventForm.location")}</h2>
        <dl className="grid gap-4 text-sm">
          <div className="grid gap-1">
            <dt className="font-medium">{t("Location.venue")}</dt>
            <dd className="text-muted-foreground [overflow-wrap:anywhere]">
              {event.venue || t("EventSummary.noVenue")}
              {event.address && (
                <>
                  <br />
                  {event.address}
                </>
              )}
            </dd>
          </div>
          <div className="grid gap-1">
            <dt className="font-medium">{t("Location.directions")}</dt>
            <dd className="whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">
              {event.directions || t("EventSummary.noDirections")}
            </dd>
          </div>
        </dl>
      </section>
      <section className="grid gap-5 border-t pt-6">
        <h2 className="text-xl font-semibold">{t("Common.tickets")}</h2>
        {event.currency === null ? (
          <p className="text-sm text-muted-foreground">{t("EventSummary.freeEntry")}</p>
        ) : (
          <TicketSettings event={event} currency={event.currency} />
        )}
      </section>
    </div>
  );
}

function TicketSettings({ event, currency }: { event: OrganizerEvent; currency: string }) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">{t("EventForm.priceClass")}</TableHead>
            <TableHead scope="col">{t("EventForm.onlinePrice")}</TableHead>
            <TableHead scope="col">{t("EventForm.doorPrice")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {event.priceClasses.map(({ id, name, onlinePriceMinor, doorPriceMinor }) => (
            <TableRow key={id}>
              <TableCell className="font-medium whitespace-normal [overflow-wrap:anywhere]">
                {name}
              </TableCell>
              <TableCell>{formatMoney(locale, onlinePriceMinor, currency)}</TableCell>
              <TableCell>
                {doorPriceMinor === null
                  ? t("EventForm.sameAsOnline")
                  : formatMoney(locale, doorPriceMinor, currency)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <dl className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
        <dt className="font-medium">{t("EventSummary.onlineRequested")}</dt>
        <dd>{event.allowOnline ? t("EventSummary.yes") : t("EventSummary.no")}</dd>
        <dt className="font-medium">{t("EventSummary.doorPayment")}</dt>
        <dd className="text-muted-foreground">
          {event.allowReservations ? t("EventSummary.yes") : t("EventSummary.no")}
        </dd>
      </dl>
    </>
  );
}
