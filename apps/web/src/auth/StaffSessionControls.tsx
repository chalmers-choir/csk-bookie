import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { client } from "~/api/client";
import { signOutStaff } from "~/api/generated/sdk.gen";
import { Button } from "~/shared/ui/button";
import { replaceStaffSession, type StaffSession } from "./staff-session";

const roleLabels = { organizer: "Organizer", door: "Door Staff" } as const;

/** The signed-in role and a sign-out button. Sign-out leaves a Volunteer sign-in code usable. */
export function StaffSessionControls({ session }: { session: StaffSession }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const signOut = useMutation({
    mutationFn: async () => {
      const result = await signOutStaff({ client });
      if (result.response?.status !== 204) throw new Error("Could not sign out");
    },
    retry: false,
    onSuccess: () => {
      replaceStaffSession(queryClient, null);
      void navigate({ to: "/staff", search: {}, replace: true });
    },
  });

  return (
    <div className="flex items-center gap-3">
      <span>{roleLabels[session.role]}</span>
      <Button
        variant="outline"
        size="sm"
        disabled={signOut.isPending}
        onClick={() => signOut.mutate()}
      >
        Sign out
      </Button>
      {signOut.isError && (
        <span role="alert" className="text-destructive">
          Couldn’t sign out. Try again.
        </span>
      )}
    </div>
  );
}
