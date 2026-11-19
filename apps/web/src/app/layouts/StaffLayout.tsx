import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import { client } from "~/api/client";
import { signOutStaff } from "~/api/generated/sdk.gen";
import { replaceStaffSession, staffSessionQuery } from "~/auth/staff-session";
import { Button } from "~/shared/ui/button";

const roleLabels = { organizer: "Organizer", door: "Door Staff" } as const;

export function StaffLayout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const session = useQuery(staffSessionQuery);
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
    <>
      <header className="site-header">
        <nav className="site-width" aria-label="Staff navigation">
          <Link className="wordmark" to="/staff" search={{}} aria-label="CSK Staff">
            CSK<span>Staff</span>
          </Link>
          {session.data ? (
            <div className="flex items-center gap-3">
              <span>{roleLabels[session.data.role]}</span>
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
          ) : (
            <Link to="/">Public site</Link>
          )}
        </nav>
      </header>
      <main className="site-width">
        <Outlet />
      </main>
    </>
  );
}
