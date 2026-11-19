import { Alert, AlertDescription } from "~/shared/ui/alert";
import { useQuery } from "@tanstack/react-query";
import { staffSessionQuery } from "./staff-session";

export function StaffHomeScreen() {
  const session = useQuery(staffSessionQuery);

  return (
    <section className="notice">
      <h1>Staff access</h1>
      {session.isPending && <p role="status">Checking staff access…</p>}
      {session.isError && (
        <Alert className="mt-4 max-w-lg" variant="destructive">
          <AlertDescription>Couldn’t check staff access. Try reloading this page.</AlertDescription>
        </Alert>
      )}
      {session.isSuccess && !session.data && <p>CSK Hub sign-in is currently unavailable.</p>}
      {session.data && <p>Open an event’s staff link to view its bookings or check-in page.</p>}
    </section>
  );
}
