import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  type ErrorComponentProps,
  Link,
  Outlet,
  redirect,
} from "@tanstack/react-router";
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
import { NewEventScreen, OrganizerEventScreen } from "~/features/events/OrganizerEventScreen";
import { doorEventsQuery } from "~/features/events/staff-events";
import { VolunteerAccessScreen } from "~/features/volunteer-access/VolunteerAccessScreen";
import { guestLocaleFrom, parseGuestSearch } from "~/shared/guest-locale";
import { ScreenMessage } from "~/shared/page";
import { buttonVariants } from "~/shared/ui/button";
import { CompassIcon, LockKeyholeIcon, TriangleAlertIcon } from "lucide-react";
import { PublicLayout } from "./layouts/PublicLayout";
import { StaffLayout } from "./layouts/StaffLayout";

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Outlet,
  notFoundComponent: () => (
    <main className="site-width">
      <ScreenMessage
        icon={<CompassIcon />}
        title="Page not found"
        actions={
          <Link className={buttonVariants({ variant: "outline" })} to="/">
            Go to CSK Tickets
          </Link>
        }
      >
        Check the link and try again.
      </ScreenMessage>
    </main>
  ),
});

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
  return <CheckoutReturnScreen slug={slug} id={id} locale={guestLocaleFrom(search)} />;
}

function StaffAccessError({ error }: ErrorComponentProps) {
  if (error instanceof StaffAccessDenied) {
    return (
      <ScreenMessage
        icon={<LockKeyholeIcon />}
        title={error.message}
        actions={
          <Link className={buttonVariants({ variant: "outline" })} to="/staff" search={{}}>
            Choose an Event
          </Link>
        }
      >
        {error.scope === "event"
          ? "Your sign-in doesn’t cover this Event. Ask the Organizer if you expected access."
          : "Only Organizers can manage Events and volunteer access."}
      </ScreenMessage>
    );
  }
  return (
    <ScreenMessage icon={<TriangleAlertIcon />} title="Couldn’t check staff access">
      <p role="alert">Try reloading this page.</p>
    </ScreenMessage>
  );
}

const staffRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "staff",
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

const staffHome = createRoute({
  getParentRoute: () => staffRoute,
  path: "/",
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    session?: "ended";
    hub?: "denied" | "failed";
  } => ({
    session: search.session === "ended" ? "ended" : undefined,
    hub: search.hub === "denied" || search.hub === "failed" ? search.hub : undefined,
  }),
  component: StaffHomePage,
});

function StaffHomePage() {
  const { session, hub } = staffHome.useSearch();
  return <StaffHomeScreen sessionEnded={session === "ended"} hubProblem={hub} />;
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

const staffEvent = createRoute({
  getParentRoute: () => staffRoute,
  path: "events/$eventId",
  beforeLoad: async ({ context, params }) => {
    const session = context.staffSession;
    if (!session) throw redirect({ to: "/staff", search: {}, replace: true });
    if (session.role === "door") {
      const events = await context.queryClient.fetchQuery(doorEventsQuery);
      if (!events.some((event) => event.id === params.eventId)) {
        throw new StaffAccessDenied("event");
      }
    }
  },
  errorComponent: StaffAccessError,
});

const staffEventManage = createRoute({
  getParentRoute: () => staffEvent,
  path: "/",
  beforeLoad: requireOrganizer,
  errorComponent: StaffAccessError,
  component: function EventManagePage() {
    const { eventId } = staffEventManage.useParams();
    return <OrganizerEventScreen key={eventId} eventId={eventId} />;
  },
});

const staffEventPreview = createRoute({
  getParentRoute: () => staffEvent,
  path: "preview",
  validateSearch: parseGuestSearch,
  beforeLoad: requireOrganizer,
  errorComponent: StaffAccessError,
  component: function EventPreviewPage() {
    const { eventId } = staffEventPreview.useParams();
    const search = staffEventPreview.useSearch();
    return <EventPreviewScreen eventId={eventId} locale={guestLocaleFrom(search)} />;
  },
});

const staffBookings = createRoute({
  getParentRoute: () => staffEvent,
  path: "bookings",
  component: FindBookingPage,
});

function FindBookingPage() {
  const { eventId } = staffBookings.useParams();
  return <FindBookingScreen key={eventId} eventId={eventId} />;
}

const staffBooking = createRoute({
  getParentRoute: () => staffEvent,
  path: "bookings/$bookingId",
  component: DoorBookingPage,
});

function DoorBookingPage() {
  const { eventId, bookingId } = staffBooking.useParams();
  return <DoorBookingScreen key={bookingId} eventId={eventId} bookingId={bookingId} />;
}

const staffDiscounts = createRoute({
  getParentRoute: () => staffEvent,
  path: "discounts",
  beforeLoad: requireOrganizer,
  errorComponent: StaffAccessError,
  component: function DiscountsPage() {
    const { eventId } = staffDiscounts.useParams();
    return <DiscountCodesScreen key={eventId} eventId={eventId} />;
  },
});

const staffVolunteers = createRoute({
  getParentRoute: () => staffEvent,
  path: "volunteers",
  beforeLoad: requireOrganizer,
  errorComponent: StaffAccessError,
  component: VolunteersPage,
});

function VolunteersPage() {
  const { eventId } = staffVolunteers.useParams();
  return <VolunteerAccessScreen key={eventId} eventId={eventId} />;
}

const routeTree = rootRoute.addChildren([
  publicLayout.addChildren([homeRoute, eventRoute, checkoutRoute, checkoutReturnRoute]),
  staffRoute.addChildren([
    staffHome,
    staffNewEvent,
    staffEvent.addChildren([
      staffEventManage,
      staffEventPreview,
      staffBookings,
      staffBooking,
      staffVolunteers,
      staffDiscounts,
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
