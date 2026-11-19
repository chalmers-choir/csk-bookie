import { useQuery } from "@tanstack/react-query";
import { Link, Outlet } from "@tanstack/react-router";
import { StaffSessionControls } from "~/auth/StaffSessionControls";
import { staffSessionQuery } from "~/auth/staff-session";

export function StaffLayout() {
  const session = useQuery(staffSessionQuery);

  return (
    <>
      <header className="site-header">
        <nav className="site-width" aria-label="Staff navigation">
          <Link className="wordmark" to="/staff" search={{}} aria-label="CSK Staff">
            CSK<span>Staff</span>
          </Link>
          {session.data ? (
            <StaffSessionControls session={session.data} />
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
