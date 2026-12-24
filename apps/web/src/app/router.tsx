import type { QueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "~/shared/i18n/translations";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  type ErrorComponentProps,
  Link,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { Changelog } from "~/features/changelog/WhatsNew";
import { StaffHomeScreen } from "~/auth/StaffHomeScreen";
import { recheckStaffSession, StaffAccessDenied } from "~/auth/staff-session";
import { CheckoutReturnScreen } from "~/features/bookings/CheckoutReturnScreen";
import { GuestCheckoutScreen } from "~/features/bookings/GuestCheckoutScreen";
import { DiscountCodesScreen } from "~/features/discounts/DiscountCodesScreen";
import { DoorBookingScreen } from "~/features/door/DoorBookingScreen";
import { FindBookingScreen } from "~/features/door/FindBookingScreen";
import { PublicEventScreen } from "~/features/events/PublicEventScreen";
import { PublicEventsScreen } from "~/features/events/PublicEventsScreen";
import { EventPreviewScreen } from "~/features/events/EventPreviewScreen";
import { EventLayout } from "~/features/events/EventLayout";
import { EventDetailsScreen, NewEventScreen } from "~/features/events/OrganizerEventScreen";
import { PerformancesScreen } from "~/features/events/PerformancesScreen";
import { doorEventsQuery } from "~/features/events/staff-events";
import { VenuesScreen } from "~/features/venues/VenuesScreen";
import { VolunteerAccessScreen } from "~/features/volunteer-access/VolunteerAccessScreen";
import { guestLocaleFrom, parseGuestSearch, useDocumentLanguage } from "~/shared/guest-locale";
import { ScreenMessage } from "~/shared/page";
import { buttonVariants } from "~/shared/ui/button";
import { CompassIcon, LockKeyholeIcon, TriangleAlertIcon } from "lucide-react";
import { PublicLayout } from "./layouts/PublicLayout";
import { StaffLayout } from "./layouts/StaffLayout";

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Outlet,
  notFoundComponent: PageNotFound,
});

function PageNotFound() {
  const t = useTranslations();
  useDocumentLanguage(useLocale());
  return (
    <main className="site-width">
      <ScreenMessage
        icon={<CompassIcon />}
        title={t("App.notFound.title")}
        actions={
          <Link className={buttonVariants({ variant: "outline" })} to="/">
            {t("App.notFound.home")}
          </Link>
        }
      >
        {t("App.notFound.body")}
      </ScreenMessage>
    </main>
  );
}

const publicLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: "public",
  validateSearch: parseGuestSearch,
  component: function PublicShell() {
    return <PublicLayout locale={guestLocaleFrom(publicLayout.useSearch())} />;
  },
});

const homeRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: "/",
  component: function HomePage() {
    return <PublicEventsScreen locale={guestLocaleFrom(homeRoute.useSearch())} />;
  },
});

const eventRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: "events/$slug",
  component: EventPage,
});

function EventPage() {
  const { slug } = eventRoute.useParams();
  const search = eventRoute.useSearch();
  return (
    <PublicEventScreen
      slug={slug}
      performance={search.performance}
      locale={guestLocaleFrom(search)}
    />
  );
}

const checkoutRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: "events/$slug/checkout",
  component: function CheckoutPage() {
    const { slug } = checkoutRoute.useParams();
    return (
      <GuestCheckoutScreen
        key={slug}
        slug={slug}
        locale={guestLocaleFrom(checkoutRoute.useSearch())}
      />
    );
  },
});

const checkoutReturnRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: "events/$slug/checkout/$id",
  component: CheckoutReturnPage,
});

function CheckoutReturnPage() {
  const { slug, id } = checkoutReturnRoute.useParams();
  const search = checkoutReturnRoute.useSearch();
  return (
    <CheckoutReturnScreen
      slug={slug}
      id={id}
      performance={search.performance}
      locale={guestLocaleFrom(search)}
    />
  );
}

function StaffAccessError({ error }: ErrorComponentProps) {
  const t = useTranslations();
  useDocumentLanguage(useLocale());
  if (error instanceof StaffAccessDenied) {
    return (
      <ScreenMessage
        icon={<LockKeyholeIcon />}
        title={t(`App.accessDenied.${error.scope}.title`)}
        actions={
          <Link className={buttonVariants({ variant: "outline" })} to="/staff" search={{}}>
            {t("App.staffHome")}
          </Link>
        }
      >
        {t(`App.accessDenied.${error.scope}.body`)}
      </ScreenMessage>
    );
  }
  return (
    <ScreenMessage icon={<TriangleAlertIcon />} title={t("App.accessCheckFailed.title")}>
      <p role="alert">{t("App.accessCheckFailed.body")}</p>
    </ScreenMessage>
  );
}

const staffLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: "staffLayout",
  component: StaffLayout,
  // Every staff navigation rechecks the session, so an expired, revoked or replaced
  // session drops its staff data and returns to sign-in with a recovery prompt.
  beforeLoad: async ({ context }) => {
    const staffSession = await recheckStaffSession(context.queryClient);
    if (staffSession === "ended") {
      throw redirect({ to: "/staff", search: { session: "ended" }, replace: true });
    }
    return { staffSession };
  },
  errorComponent: StaffAccessError,
});

const staffRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: "staff",
});

const changelog = createRoute({
  getParentRoute: () => staffLayout,
  path: "changelog",
  beforeLoad: ({ context }) => {
    if (!context.staffSession) throw redirect({ to: "/staff", search: {} });
  },
  component: function ChangelogPage() {
    const { staffSession } = changelog.useRouteContext();
    return <Changelog organizer={staffSession?.role === "organizer"} />;
  },
});

const staffHome = createRoute({
  getParentRoute: () => staffRoute,
  path: "/",
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    session?: "ended";
    hub?: "denied" | "failed" | "manual";
  } => ({
    session: search.session === "ended" ? "ended" : undefined,
    hub:
      search.hub === "denied" || search.hub === "failed" || search.hub === "manual"
        ? search.hub
        : undefined,
  }),
  component: StaffHomePage,
});

function StaffHomePage() {
  const { session, hub } = staffHome.useSearch();
  return <StaffHomeScreen sessionEnded={session === "ended"} hubStatus={hub} />;
}

function requireOrganizer({ context }: { context: { staffSession?: { role: string } | null } }) {
  if (context.staffSession?.role !== "organizer") throw new StaffAccessDenied("organizer");
}

const staffNewEvent = createRoute({
  getParentRoute: () => staffRoute,
  path: "events/new",
  beforeLoad: requireOrganizer,
  errorComponent: StaffAccessError,
  component: NewEventScreen,
});

const staffVenues = createRoute({
  getParentRoute: () => staffRoute,
  path: "venues",
  beforeLoad: requireOrganizer,
  errorComponent: StaffAccessError,
  component: VenuesScreen,
});

/** One Event and everything under it. Organizer only. */
const staffEvent = createRoute({
  getParentRoute: () => staffRoute,
  path: "events/$eventId",
  beforeLoad: requireOrganizer,
  errorComponent: StaffAccessError,
  component: function EventPage() {
    const { eventId } = staffEvent.useParams();
    return <EventLayout key={eventId} eventId={eventId} />;
  },
});

const staffEventPerformances = createRoute({
  getParentRoute: () => staffEvent,
  path: "/",
  component: function PerformancesPage() {
    const { eventId } = staffEventPerformances.useParams();
    return <PerformancesScreen eventId={eventId} />;
  },
});

const staffEventDetails = createRoute({
  getParentRoute: () => staffEvent,
  path: "details",
  component: function DetailsPage() {
    const { eventId } = staffEventDetails.useParams();
    return <EventDetailsScreen eventId={eventId} />;
  },
});

const staffDiscounts = createRoute({
  getParentRoute: () => staffEvent,
  path: "discounts",
  component: function DiscountsPage() {
    const { eventId } = staffDiscounts.useParams();
    return <DiscountCodesScreen key={eventId} eventId={eventId} />;
  },
});

const staffVolunteers = createRoute({
  getParentRoute: () => staffEvent,
  path: "volunteers",
  component: function VolunteersPage() {
    const { eventId } = staffVolunteers.useParams();
    return <VolunteerAccessScreen key={eventId} eventId={eventId} />;
  },
});

/** The guest page as guests will see it, outside the Event tabs. */
const staffEventPreview = createRoute({
  getParentRoute: () => staffRoute,
  path: "events/$eventId/preview",
  validateSearch: parseGuestSearch,
  beforeLoad: requireOrganizer,
  errorComponent: StaffAccessError,
  component: function EventPreviewPage() {
    const { eventId } = staffEventPreview.useParams();
    const search = staffEventPreview.useSearch();
    return <EventPreviewScreen eventId={eventId} locale={guestLocaleFrom(search)} />;
  },
});

/** Door work for one Performance, for Organizers and the Door Staff assigned to it. */
const staffPerformance = createRoute({
  getParentRoute: () => staffRoute,
  path: "performances/$performanceId",
  beforeLoad: async ({ context, params }) => {
    const session = context.staffSession;
    if (!session) throw redirect({ to: "/staff", search: {}, replace: true });
    if (session.role === "door") {
      const performances = await context.queryClient.fetchQuery(doorEventsQuery);
      if (!performances.some((show) => show.id === params.performanceId)) {
        throw new StaffAccessDenied("event");
      }
    }
  },
  errorComponent: StaffAccessError,
});

const staffBookings = createRoute({
  getParentRoute: () => staffPerformance,
  path: "bookings",
  component: function FindBookingPage() {
    const { performanceId } = staffBookings.useParams();
    const { staffSession } = staffBookings.useRouteContext();
    return (
      <FindBookingScreen
        key={performanceId}
        eventId={performanceId}
        isOrganizer={staffSession?.role === "organizer"}
      />
    );
  },
});

const staffBooking = createRoute({
  getParentRoute: () => staffPerformance,
  path: "bookings/$bookingId",
  component: function DoorBookingPage() {
    const { performanceId, bookingId } = staffBooking.useParams();
    return <DoorBookingScreen key={bookingId} eventId={performanceId} bookingId={bookingId} />;
  },
});

const routeTree = rootRoute.addChildren([
  publicLayout.addChildren([homeRoute, eventRoute, checkoutRoute, checkoutReturnRoute]),
  staffLayout.addChildren([
    changelog,
    staffRoute.addChildren([
      staffHome,
      staffNewEvent,
      staffVenues,
      staffEventPreview,
      staffEvent.addChildren([
        staffEventPerformances,
        staffEventDetails,
        staffDiscounts,
        staffVolunteers,
      ]),
      staffPerformance.addChildren([staffBookings, staffBooking]),
    ]),
  ]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({ routeTree, context: { queryClient } });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
