import { Link, type LinkProps } from "@tanstack/react-router";
import { EnvironmentBadge } from "./EnvironmentBadge";

/** The slim bar on every screen: the CSK wordmark for this side of the site and its controls. */
export function SiteHeader({
  label,
  home,
  navLabel,
  children,
}: {
  label: string;
  home: Pick<LinkProps, "to" | "search">;
  navLabel: string;
  children: React.ReactNode;
}) {
  return (
    <header className="sticky top-[env(safe-area-inset-top)] z-40 border-b border-border/70 bg-background/80 backdrop-blur-md supports-[backdrop-filter]:bg-background/70">
      <nav
        className="site-width flex h-(--header-height) items-center justify-between gap-4"
        aria-label={navLabel}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Link
            {...(home as LinkProps)}
            aria-label={`CSK ${label}`}
            className="group flex min-w-0 items-center gap-2 text-foreground no-underline"
          >
            <img
              src={`${import.meta.env.BASE_URL}bookie-icon-192.png`}
              alt=""
              width={28}
              height={28}
              className="shrink-0 rounded-md motion-safe:transition-transform motion-safe:group-hover:-rotate-3"
            />
            <span className="font-display text-base font-semibold tracking-tight">CSK</span>
            <span className="truncate text-sm font-medium text-muted-foreground">{label}</span>
          </Link>
          <EnvironmentBadge />
        </div>
        {children}
      </nav>
    </header>
  );
}
