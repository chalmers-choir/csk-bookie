import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "~/shared/i18n/translations";
import { Link, Outlet } from "@tanstack/react-router";
import { EyeIcon, TriangleAlertIcon } from "lucide-react";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { LoadingRows, PageHeader, ScreenMessage } from "~/shared/page";
import { buttonVariants } from "~/shared/ui/button";
import { ShareLink } from "./admin-ui";
import { organizerEventQuery } from "./staff-events";

/** Discount codes and door volunteers only apply to ticketed Events. */
const sections = [
  { to: "/staff/events/$eventId", label: "performances", exact: true, ticketed: false },
  { to: "/staff/events/$eventId/details", label: "details", exact: false, ticketed: false },
  { to: "/staff/events/$eventId/discounts", label: "discounts", exact: false, ticketed: true },
  {
    to: "/staff/events/$eventId/volunteers",
    label: "volunteers",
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
  const t = useTranslations();
  const event = useOrganizerEvent(eventId);

  if (event.isPending) return <LoadingRows label={t("EventLayout.loading")} />;
  if (event.isError || event.data === null) {
    return (
      <ScreenMessage
        icon={<TriangleAlertIcon />}
        title={event.data === null ? t("EventLayout.notFound") : t("EventLayout.loadFailed")}
        actions={
          <Link className={buttonVariants({ variant: "outline" })} to="/staff" search={{}}>
            {t("Common.allEvents")}
          </Link>
        }
      >
        <p role="alert">
          {event.data === null ? t("EventLayout.notFoundBody") : t("EventLayout.loadFailedBody")}
        </p>
      </ScreenMessage>
    );
  }

  const current = event.data;
  return (
    <section>
      <PageHeader
        back={{ label: t("Common.allEvents"), to: "/staff", search: {} }}
        title={current.title || t("Common.untitledEvent")}
        meta={<EventLinkLine event={current} />}
        actions={
          <Link
            className={buttonVariants({ variant: "outline" })}
            to="/staff/events/$eventId/preview"
            params={{ eventId }}
          >
            <EyeIcon aria-hidden="true" />
            {t("EventLayout.preview")}
          </Link>
        }
      />
      <nav aria-label={t("EventLayout.sections")} className="mb-6 border-b">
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
                  {t(`EventLayout.${label}`)}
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
  const t = useTranslations();
  if (event.publicPath) return <ShareLink path={event.publicPath} kind="event" />;
  return (
    <span>
      {t.rich("EventLayout.notPublic", {
        path: `/events/${event.slug}`,
        strong: (chunks) => <span className="font-medium">{chunks}</span>,
      })}
    </span>
  );
}
