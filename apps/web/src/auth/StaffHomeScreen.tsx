import { WhatsNew } from "~/features/changelog/WhatsNew";
import { useTranslations } from "~/shared/i18n/translations";
import { useQuery } from "@tanstack/react-query";
import { StaffEventList } from "~/features/events/StaffEventList";
import { LoadingRows } from "~/shared/page";
import { StaffSignIn } from "./StaffSignIn";
import { staffSessionQuery } from "./staff-session";

export function StaffHomeScreen({
  sessionEnded,
  hubStatus,
}: {
  sessionEnded: boolean;
  hubStatus?: "denied" | "failed" | "manual";
}) {
  const t = useTranslations();
  const session = useQuery(staffSessionQuery);

  if (session.isPending) {
    return <LoadingRows label={t("SignIn.checkingAccess")} rows={2} />;
  }
  if (!session.data) return <StaffSignIn sessionEnded={sessionEnded} hubStatus={hubStatus} />;
  return (
    <>
      <WhatsNew
        key={session.data.staffId + session.data.role}
        staffId={session.data.staffId}
        organizer={session.data.role === "organizer"}
      />
      <StaffEventList role={session.data.role} />
    </>
  );
}
