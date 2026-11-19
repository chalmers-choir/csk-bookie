import { useQuery } from "@tanstack/react-query";
import { Link, Outlet } from "@tanstack/react-router";
import { StaffSessionControls } from "~/auth/StaffSessionControls";
import { staffSessionQuery } from "~/auth/staff-session";
import { SiteHeader } from "./SiteHeader";

export function StaffLayout() {
  const session = useQuery(staffSessionQuery);

  return (
    <>
      <SiteHeader label="Staff" home={{ to: "/staff", search: {} }} navLabel="Staff navigation">
        {session.data ? (
          <StaffSessionControls session={session.data} />
        ) : (
          <Link
            to="/"
            className="text-sm font-medium text-muted-foreground no-underline transition-colors hover:text-foreground"
          >
            Public site
          </Link>
        )}
      </SiteHeader>
      <main className="site-width pb-16">
        <Outlet />
      </main>
    </>
  );
}
