import { useQuery } from "@tanstack/react-query";
import { Link, Outlet } from "@tanstack/react-router";
import { EyeIcon, TriangleAlertIcon } from "lucide-react";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { LoadingRows, PageHeader, ScreenMessage } from "~/shared/page";
import { buttonVariants } from "~/shared/ui/button";
import { ShareLink } from "./admin-ui";
import { organizerEventQuery } from "./staff-events";

/** Discount codes and door volunteers only apply to ticketed Events. */
const sections = [
  { to: "/staff/events/$eventId", label: "Performances", exact: true, ticketed: false },
  { to: "/staff/events/$eventId/details", label: "Event details", exact: false, ticketed: false },
  { to: "/staff/events/$eventId/discounts", label: "Discount codes", exact: false, ticketed: true },
  {
    to: "/staff/events/$eventId/volunteers",
    label: "Door volunteers",
    exact: false,
    ticketed: true,
  },
] as const;

/** Loads the Event for every Organizer screen under it. `null` means it no longer exists. */
export function useOrganizerEvent(eventId: string) {
  return useQuery(organizerEventQuery(eventId));
}

/**
 * The Event workspace: its title and public link above one tab per part of the Event. Every
 * Performance, ticket setting, code and volunteer lives under its Event.
 */
export function EventLayout({ eventId }: { eventId: string }) {
  const event = useOrganizerEvent(eventId);

  if (event.isPending) return <LoadingRows label="Loading Event…" />;
  if (event.isError || event.data === null) {
    return (
      <ScreenMessage
        icon={<TriangleAlertIcon />}
        title={event.data === null ? "Event not found" : "Couldn’t load the Event"}
        actions={
          <Link className={buttonVariants({ variant: "outline" })} to="/staff" search={{}}>
            All Events
          </Link>
        }
      >
        <p role="alert">
          {event.data === null
            ? "It may have been removed. Choose another Event."
            : "Check your connection and reload the page."}
        </p>
      </ScreenMessage>
    );
  }

  const current = event.data;
  return (
    <section>
      <PageHeader
        back={{ label: "All Events", to: "/staff", search: {} }}
        title={current.title || "Untitled Event"}
        meta={<EventLinkLine event={current} />}
        actions={
          <Link
            className={buttonVariants({ variant: "outline" })}
            to="/staff/events/$eventId/preview"
            params={{ eventId }}
          >
            <EyeIcon aria-hidden="true" />
            Preview guest page
          </Link>
        }
      />
      <nav aria-label="Event sections" className="mb-6 border-b">
        <ul className="flex flex-wrap gap-x-1">
          {sections
            .filter(({ ticketed }) => !ticketed || !current.freeEntry)
            .map(({ to, label, exact }) => (
              <li key={to}>
                <Link
                  to={to}
                  params={{ eventId }}
                  activeOptions={{ exact }}
                  className="relative -mb-px inline-flex h-11 items-center border-b-2 border-transparent px-3 text-sm font-medium text-muted-foreground no-underline transition-colors hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground"
                >
                  {label}
                  {to === "/staff/events/$eventId" && (
                    <span className="ml-1.5 rounded-full bg-muted px-1.5 text-xs tabular text-muted-foreground">
                      {current.performances.length}
                    </span>
                  )}
                </Link>
              </li>
            ))}
        </ul>
      </nav>
      <Outlet />
    </section>
  );
}

function EventLinkLine({ event }: { event: OrganizerEvent }) {
  if (event.publicPath) return <ShareLink path={event.publicPath} label="Event link" />;
  return (
    <span>
      Not public yet. Guests can open <span className="font-medium">/events/{event.slug}</span> once
      you publish a performance.
    </span>
  );
}
