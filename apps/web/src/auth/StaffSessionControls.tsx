import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "~/shared/i18n/translations";
import { LogOutIcon } from "lucide-react";
import { client } from "~/api/client";
import { signOutStaff } from "~/api/generated/sdk.gen";
import { Badge } from "~/shared/ui/badge";
import { Button } from "~/shared/ui/button";
import type { StaffSession } from "./staff-session";

/** The signed-in role and a sign-out button. Sign-out leaves a Volunteer sign-in code usable. */
export function StaffSessionControls({ session }: { session: StaffSession }) {
  const t = useTranslations();
  const signOut = useMutation({
    mutationFn: async () => {
      const result = await signOutStaff({ client });
      if (result.response?.status !== 204) throw new Error("Could not sign out");
    },
    retry: false,
    onSuccess: () => {
      window.location.replace("/staff?hub=manual");
    },
  });

  return (
    <div className="flex items-center gap-2">
      {signOut.isError && (
        <span role="alert" className="text-xs text-destructive sm:text-sm">
          {t("SignIn.signOutFailed")}
        </span>
      )}
      <Badge
        className="max-sm:hidden"
        variant={session.role === "organizer" ? "secondary" : "outline"}
      >
        {t(`SignIn.roles.${session.role}`)}
      </Badge>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t("SignIn.signOut")}
        disabled={signOut.isPending}
        onClick={() => signOut.mutate()}
      >
        <LogOutIcon aria-hidden="true" />
        <span className="hidden sm:inline">{t("SignIn.signOut")}</span>
      </Button>
    </div>
  );
}
