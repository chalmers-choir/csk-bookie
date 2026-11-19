import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronLeftIcon } from "lucide-react";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia } from "~/shared/ui/empty";
import { Skeleton } from "~/shared/ui/skeleton";
import { cn } from "~/shared/utils";

/** The top of a staff screen: a way back, the title, a short context line and actions. */
export function PageHeader({
  back,
  title,
  meta,
  actions,
  children,
  className,
}: {
  back?: { label: string } & Pick<LinkProps, "to" | "params" | "search">;
  title: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("grid gap-3 pt-6 pb-5 sm:pt-10", className)}>
      {back && <BackLink {...back} />}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="grid min-w-0 gap-1.5">
          <h1 className="display-title text-3xl sm:text-4xl">{title}</h1>
          {meta && <div className="text-sm text-muted-foreground">{meta}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </header>
  );
}

export function BackLink({
  label,
  ...link
}: { label: string } & Pick<LinkProps, "to" | "params" | "search">) {
  return (
    <Link
      {...(link as LinkProps)}
      className="-ml-1 inline-flex w-fit items-center gap-0.5 rounded-md px-1 text-sm font-medium text-muted-foreground no-underline transition-colors hover:text-foreground"
    >
      <ChevronLeftIcon aria-hidden="true" className="size-4" />
      {label}
    </Link>
  );
}

/** A heading for one part of a staff screen, with optional actions on the right. */
export function SectionHeading({
  id,
  children,
  description,
  actions,
  className,
}: {
  id?: string;
  children: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-x-4 gap-y-2", className)}>
      <div className="grid gap-0.5">
        <h2 id={id} className="text-base font-semibold tracking-tight">
          {children}
        </h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

/** Placeholder rows while a staff screen loads, with the loading message for screen readers. */
export function LoadingRows({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div className="grid gap-2 py-6">
      <p role="status" className="sr-only">
        {label}
      </p>
      <Skeleton className="h-9 w-2/3 max-w-sm" />
      <Skeleton className="h-4 w-1/2 max-w-xs" />
      <div className="mt-4 grid gap-2">
        {Array.from({ length: rows }, (_, index) => (
          <Skeleton key={index} className="h-16 w-full" />
        ))}
      </div>
    </div>
  );
}

/** A whole-screen message, such as a missing page or ended access, with what to do next. */
export function ScreenMessage({
  icon,
  title,
  children,
  actions,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  children?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <Empty className="my-10 border border-dashed bg-card/60 px-6 py-12 sm:my-16">
      <EmptyHeader className="max-w-md">
        {icon && <EmptyMedia variant="icon">{icon}</EmptyMedia>}
        <h1 className="display-title text-3xl">{title}</h1>
        {children && <EmptyDescription className="text-[0.9375rem]">{children}</EmptyDescription>}
      </EmptyHeader>
      {actions && (
        <EmptyContent className="flex-row flex-wrap justify-center">{actions}</EmptyContent>
      )}
    </Empty>
  );
}
