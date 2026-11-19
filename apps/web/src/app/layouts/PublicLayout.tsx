import { Link, Outlet } from "@tanstack/react-router";

export function PublicLayout() {
  return (
    <>
      <header className="site-header">
        <nav className="site-width" aria-label="Main navigation">
          <Link className="wordmark" to="/" aria-label="CSK Tickets">
            CSK<span>Tickets</span>
          </Link>
          <Link to="/staff">Staff</Link>
        </nav>
      </header>
      <main className="site-width">
        <Outlet />
      </main>
    </>
  );
}
