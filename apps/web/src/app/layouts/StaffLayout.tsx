import { Link, Outlet } from "@tanstack/react-router";

export function StaffLayout() {
  return (
    <>
      <header className="site-header">
        <nav className="site-width" aria-label="Staff navigation">
          <Link className="wordmark" to="/staff" aria-label="CSK Staff">
            CSK<span>Staff</span>
          </Link>
          <Link to="/">Public site</Link>
        </nav>
      </header>
      <main className="site-width">
        <Outlet />
      </main>
    </>
  );
}
