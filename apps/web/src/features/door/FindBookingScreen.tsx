import { useDebouncedValue } from "@tanstack/react-pacer";
import { useLocale, useTranslations } from "~/shared/i18n/translations";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { organizerEventsQuery } from "~/features/events/staff-events";
import { BackLink } from "~/shared/page";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { Field, FieldLabel } from "~/shared/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "~/shared/ui/input-group";
import { Badge } from "~/shared/ui/badge";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "~/shared/ui/item";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "~/shared/ui/empty";
import { ChevronRightIcon, SearchIcon, SearchXIcon } from "lucide-react";
import { motion } from "motion/react";
import { DoorAccessEnded, DoorEventSummary, useDoorEvent } from "./DoorEvent";
import { DoorAccessLost, doorBookingSearchQuery } from "./door-api";
import { paymentSummary } from "./door-copy";

/** Search the selected Event's Bookings by reference or contact name. */
export function FindBookingScreen({
  eventId,
  isOrganizer,
}: {
  eventId: string;
  isOrganizer: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const id = useId();
  const event = useDoorEvent(eventId);
  const { data: organizerEventId } = useQuery({
    ...organizerEventsQuery,
    enabled: isOrganizer,
    select: (events) =>
      events.find(({ performances }) => performances.some((show) => show.id === eventId))?.id,
  });
  const searchInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  // Keep the search term out of the browser's address bar.
  const term = draft.trim();
  const [debouncedTerm] = useDebouncedValue(term, { wait: 300 });
  const search = term ? debouncedTerm : "";
  const isDebouncing = term !== search;
  const results = useInfiniteQuery({
    ...doorBookingSearchQuery(eventId, search),
    enabled: event.data !== null && !isDebouncing,
  });
  const listEnd = useRef<HTMLDivElement>(null);
  const { fetchNextPage, hasNextPage, isFetching, isError } = results;
  const accessLost = event.data === null || results.error instanceof DoorAccessLost;

  useEffect(() => {
    const sentinel = listEnd.current;
    if (!sentinel || accessLost || isDebouncing || !hasNextPage || isFetching || isError) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void fetchNextPage({ cancelRefetch: false });
      },
      { rootMargin: "0px 0px 160px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [accessLost, fetchNextPage, hasNextPage, isDebouncing, isError, isFetching, search]);

  if (accessLost) {
    return <DoorAccessEnded eventId={eventId} />;
  }

  const bookings = isDebouncing ? undefined : results.data?.pages.flatMap((page) => page.bookings);

  return (
    <section className="mx-auto grid max-w-2xl gap-5">
      <header className="grid gap-2 pt-4 sm:pt-6">
        {isOrganizer && organizerEventId ? (
          <BackLink
            label={t("Common.performances")}
            to="/staff/events/$eventId"
            params={{ eventId: organizerEventId }}
          />
        ) : (
          <BackLink
            label={isOrganizer ? t("Common.allEvents") : t("Door.title")}
            to="/staff"
            search={{}}
          />
        )}
        <h1 className="display-title text-3xl sm:text-4xl">{t("Door.findBooking")}</h1>
        {event.data && <DoorEventSummary event={event.data} />}
        {isOrganizer && (
          <a
            className="w-fit text-sm text-primary underline"
            href={`/api/staff/performances/${eventId}/admission-list`}
            download
          >
            {t("Door.outageList")}
          </a>
        )}
      </header>
      <div role="search">
        <Field>
          <FieldLabel htmlFor={`${id}-search`}>{t("Door.searchLabel")}</FieldLabel>
          <InputGroup className="h-11">
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              ref={searchInput}
              id={`${id}-search`}
              className="text-base"
              value={draft}
              onChange={(changeEvent) => setDraft(changeEvent.target.value)}
              maxLength={100}
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="search"
            />
            {draft && (
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  type="button"
                  size="sm"
                  onClick={() => {
                    setDraft("");
                    searchInput.current?.focus();
                  }}
                >
                  {t("Door.clear")}
                </InputGroupButton>
              </InputGroupAddon>
            )}
          </InputGroup>
        </Field>
      </div>

      {(isDebouncing || (results.isPending && isFetching)) && (
        <p className="text-sm text-muted-foreground" role="status">
          {term ? t("Door.searching") : t("Door.loadingBookings")}
        </p>
      )}
      {bookings?.length === 0 && (
        <Empty className="border border-dashed bg-card/60 p-8">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchXIcon />
            </EmptyMedia>
            <EmptyDescription>
              {search ? t("Door.noMatch", { search }) : t("Door.noBookings")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {bookings && bookings.length > 0 && (
        <ul className="grid gap-2">
          {bookings.map((booking, index) => (
            <motion.li
              key={booking.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, delay: Math.min(index, 8) * 0.03 }}
            >
              <Item
                variant="outline"
                className="bg-card px-4 py-3 text-foreground no-underline"
                render={
                  <Link
                    to="/staff/performances/$performanceId/bookings/$bookingId"
                    params={{ performanceId: eventId, bookingId: booking.id }}
                  />
                }
              >
                <ItemContent className="min-w-0 gap-0.5">
                  <ItemTitle className="gap-3">
                    <span className="font-semibold tracking-[0.08em] text-brass-foreground tabular">
                      {booking.reference}
                    </span>
                    <span className="truncate font-medium">{booking.contactName}</span>
                  </ItemTitle>
                  <ItemDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="tabular">
                      {t("Door.checkedInOf", {
                        checkedIn: booking.checkedInCount,
                        total: booking.ticketCount,
                      })}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="sr-only"> </span>
                    <Badge variant={booking.payment.state === "due" ? "destructive" : "secondary"}>
                      {paymentSummary(t, locale, booking.payment)}
                    </Badge>
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <ChevronRightIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                </ItemActions>
              </Item>
            </motion.li>
          ))}
        </ul>
      )}
      {!isDebouncing && isError && (
        <Alert variant="destructive">
          <AlertDescription>
            {t("Door.bookingsFailed")}{" "}
            <Button
              variant="link"
              className="h-auto p-0"
              disabled={isFetching}
              onClick={() =>
                void (results.isFetchNextPageError ? fetchNextPage() : results.refetch())
              }
            >
              {t("Common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {!isDebouncing && results.isFetchingNextPage && (
        <p className="text-sm text-muted-foreground" role="status">
          {t("Door.loadingMore")}
        </p>
      )}
      {!isDebouncing && hasNextPage && <div ref={listEnd} className="h-px" aria-hidden="true" />}
    </section>
  );
}
