import { useQuery } from "@tanstack/react-query";
import { StaffEventList } from "~/features/events/StaffEventList";
import { LoadingRows } from "~/shared/page";
import { StaffSignIn } from "./StaffSignIn";
import { staffSessionQuery } from "./staff-session";

export function StaffHomeScreen({
  sessionEnded,
  hubProblem,
}: {
  sessionEnded: boolean;
  hubProblem?: "denied" | "failed";
}) {
  const session = useQuery(staffSessionQuery);

  if (session.isPending) {
    return <LoadingRows label="Checking staff access…" rows={2} />;
  }
  if (!session.data) return <StaffSignIn sessionEnded={sessionEnded} hubProblem={hubProblem} />;
  return <StaffEventList role={session.data.role} />;
}
