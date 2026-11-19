import { Alert, AlertDescription } from "~/shared/ui/alert";
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { StaffHomeScreen } from "~/auth/StaffHomeScreen";
import { staffSessionQuery } from "~/auth/staff-session";
import { BookingsScreen } from "~/features/bookings/BookingsScreen";
import { CheckInScreen } from "~/features/check-in/CheckInScreen";
import { PublicEventScreen } from "~/features/events/PublicEventScreen";
import { guestLocaleFrom, parseGuestSearch } from "~/features/events/guest-locale";
import { PublicLayout } from "./layouts/PublicLayout";
import { StaffLayout } from "./layouts/StaffLayout";

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Outlet,
  notFoundComponent: () => (
    <main className="site-width notice">
      <h1>Page not found</h1>
    </main>
  ),
});

const publicLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: "public",
  component: PublicLayout,
});

const homeRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: "/",
  component: () => (
    <section className="notice">
      <h1>CSK Tickets</h1>
      <p>Use the event link shared by Chalmers Sångkör to view a performance.</p>
    </section>
  ),
});

const eventRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: "events/$slug",
  validateSearch: parseGuestSearch,
  component: EventPage,
});

function EventPage() {
  const { slug } = eventRoute.useParams();
  const search = eventRoute.useSearch();
  return <PublicEventScreen slug={slug} locale={guestLocaleFrom(search)} />;
}

const staffRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "staff",
  component: StaffLayout,
});

const staffHome = createRoute({
  getParentRoute: () => staffRoute,
  path: "/",
  component: StaffHomeScreen,
});

const staffEvent = createRoute({
  getParentRoute: () => staffRoute,
  path: "events/$eventId",
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.fetchQuery(staffSessionQuery);
    if (!session) throw redirect({ to: "/staff", replace: true });
  },
  errorComponent: () => (
    <section className="notice">
      <h1>Couldn’t check staff access</h1>
      <Alert className="mt-4 max-w-lg" variant="destructive">
        <AlertDescription>Try reloading this page.</AlertDescription>
      </Alert>
    </section>
  ),
});

const staffBookings = createRoute({
  getParentRoute: () => staffEvent,
  path: "bookings",
  component: BookingsScreen,
});

const staffCheckIn = createRoute({
  getParentRoute: () => staffEvent,
  path: "check-in",
  component: CheckInScreen,
});

const routeTree = rootRoute.addChildren([
  publicLayout.addChildren([homeRoute, eventRoute]),
  staffRoute.addChildren([staffHome, staffEvent.addChildren([staffBookings, staffCheckIn])]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({ routeTree, context: { queryClient } });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
