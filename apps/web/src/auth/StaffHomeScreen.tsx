import { useQuery } from "@tanstack/react-query";
import { StaffEventList } from "~/features/events/StaffEventList";
import { LoadingRows } from "~/shared/page";
import { StaffSignIn } from "./StaffSignIn";
import { staffSessionQuery } from "./staff-session";

export function StaffHomeScreen({ sessionEnded }: { sessionEnded: boolean }) {
  const session = useQuery(staffSessionQuery);

  if (session.isPending) {
    return <LoadingRows label="Checking staff access…" rows={2} />;
  }
  if (!session.data) return <StaffSignIn sessionEnded={sessionEnded} />;
  return <StaffEventList role={session.data.role} />;
}
