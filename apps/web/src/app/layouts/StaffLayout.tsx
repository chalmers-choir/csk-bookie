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
        <div className="flex items-center gap-4">
          <Link
            to="/"
            className="text-sm font-medium text-muted-foreground no-underline transition-colors hover:text-foreground"
          >
            Public site
          </Link>
          {session.data && <StaffSessionControls session={session.data} />}
        </div>
      </SiteHeader>
      <main className="site-width pb-16">
        <Outlet />
      </main>
    </>
  );
}
