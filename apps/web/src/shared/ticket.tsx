import { cn } from "~/shared/utils";

/**
 * A paper ticket with punched notches and a perforated tear line. `notch` places the tear line,
 * measured from the top, so it lines up with the stub above it.
 */
export function Ticket({
  className,
  notch,
  children,
  ...props
}: React.ComponentProps<"div"> & { notch?: string }) {
  return (
    <div className="ticket-shadow">
      <div
        className={cn("ticket", className)}
        style={notch ? ({ "--ticket-notch": notch } as React.CSSProperties) : undefined}
        {...props}
      >
        {children}
      </div>
    </div>
  );
}

export function TicketTear({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("ticket-tear", className)} />;
}
