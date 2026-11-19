import { Link, type LinkProps } from "@tanstack/react-router";

/** The slim bar on every screen: the CSK wordmark for this side of the site and its controls. */
export function SiteHeader({
  label,
  home,
  navLabel,
  children,
}: {
  label: "Tickets" | "Staff";
  home: Pick<LinkProps, "to" | "search">;
  navLabel: string;
  children: React.ReactNode;
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/80 backdrop-blur-md supports-[backdrop-filter]:bg-background/70">
      <nav
        className="site-width flex h-(--header-height) items-center justify-between gap-4"
        aria-label={navLabel}
      >
        <Link
          {...(home as LinkProps)}
          aria-label={`CSK ${label}`}
          className="group flex items-center gap-2 text-foreground no-underline"
        >
          <span
            aria-hidden="true"
            className="grid h-7 place-items-center rounded-md bg-primary px-1.5 font-display text-[0.95rem] leading-none font-semibold tracking-tight text-primary-foreground transition-transform group-hover:-rotate-3"
          >
            CSK
          </span>
          <span className="text-sm font-medium text-muted-foreground">{label}</span>
        </Link>
        {children}
      </nav>
    </header>
  );
}
