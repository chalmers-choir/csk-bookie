import { useQuery } from "@tanstack/react-query";
import { StaffEventList } from "~/features/events/StaffEventList";
import { StaffSignIn } from "./StaffSignIn";
import { staffSessionQuery } from "./staff-session";

export function StaffHomeScreen({ sessionEnded }: { sessionEnded: boolean }) {
  const session = useQuery(staffSessionQuery);

  if (session.isPending) {
    return (
      <section className="notice">
        <p role="status">Checking staff access…</p>
      </section>
    );
  }
  if (!session.data) return <StaffSignIn sessionEnded={sessionEnded} />;
  return <StaffEventList role={session.data.role} />;
}
