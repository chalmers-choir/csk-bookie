import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { MotionConfig } from "motion/react";
import { endStaffSession, watchStaffSessionRejections } from "~/auth/staff-session";
import { StaffLocaleProvider } from "~/shared/i18n/StaffLocaleProvider";
import { createAppRouter } from "./router";

const queryClient = new QueryClient();
const router = createAppRouter(queryClient);

watchStaffSessionRejections(() => {
  if (endStaffSession(queryClient)) {
    void router.navigate({ to: "/staff", search: { session: "ended" }, replace: true });
  }
});

export function AppProviders() {
  return (
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <StaffLocaleProvider>
          <RouterProvider router={router} />
        </StaffLocaleProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
