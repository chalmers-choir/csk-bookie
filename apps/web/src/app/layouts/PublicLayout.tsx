import { Link, Outlet } from "@tanstack/react-router";
import { SiteHeader } from "./SiteHeader";

export function PublicLayout() {
  return (
    <>
      <SiteHeader label="Tickets" home={{ to: "/" }} navLabel="Main navigation">
        <Link
          to="/staff"
          className="text-sm font-medium text-muted-foreground no-underline transition-colors hover:text-foreground"
        >
          Staff
        </Link>
      </SiteHeader>
      <main className="site-width pb-16">
        <Outlet />
      </main>
    </>
  );
}
