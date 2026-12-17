import { useState } from "react";
import { X } from "lucide-react";

import { Button } from "~/shared/ui/button";

const releases = [
  {
    version: "0.0.1",
    date: "18 December 2026",
    summary:
      "Find bookings, record payments and check in individual tickets for your assigned performances.",
    sections: [
      {
        heading: "At the door",
        body: "Choose a performance and find the booking. Check what is due before recording a door payment for the whole booking.",
        restricted: false,
      },
      {
        heading: "When guests arrive separately",
        body: "Check in each ticket as its holder arrives. Undo a check-in if you admit the wrong ticket.",
        restricted: false,
      },
      {
        heading: "For organizers",
        body: "Publish an event with several performances or free entry. Set booking windows, capacity, locations and prices. Pause bookings without cancelling issued tickets.",
        restricted: true,
      },
      {
        heading: "Prices and payments",
        body: "Use discount codes to unlock special prices. Enable Mollie per eligible event when configured and review payment attempts under Online payments.",
        restricted: true,
      },
      {
        heading: "Staff and listings",
        body: "Assign volunteers to selected performances. Update descriptions, images and performing choirs in Bookie for the choir website.",
        restricted: true,
      },
    ],
  },
] as const;
const current = releases[0];

function hasRead(key: string) {
  try {
    return localStorage.getItem(key) === current.version;
  } catch {
    return false;
  }
}

export function WhatsNew({ staffId, organizer }: { staffId: string; organizer: boolean }) {
  const key = `bookie:news:${staffId}:${organizer ? "organizer" : "door"}`;
  const [seen, setSeen] = useState(() => hasRead(key));
  function dismiss() {
    setSeen(true);
    try {
      localStorage.setItem(key, current.version);
    } catch {
      /* Keep the summary dismissed until the page closes. */
    }
  }
  return (
    <section
      aria-label="What’s new in Bookie"
      className="mt-4 rounded-xl border bg-muted/30 px-4 relative text-sm"
    >
      <details
        onToggle={(event) => {
          if (event.currentTarget.open) dismiss();
        }}
      >
        <summary className="cursor-pointer py-3 pr-10 font-semibold focus-visible:outline-2">
          {!seen && (
            <span className="mr-2 inline-block size-2 rounded-full bg-primary">
              <span className="sr-only">Unread</span>
            </span>
          )}
          What’s new in Bookie{" "}
          <span className="ml-1 whitespace-nowrap text-xs font-normal">
            v{current.version} · Beta
          </span>
        </summary>
        {releases.map((release) => (
          <article key={release.version} className="max-w-prose space-y-3 border-t py-4 leading-6">
            <h2 className="font-semibold">
              v{release.version} · {release.date}
            </h2>
            {release.sections.map((section) =>
              section.restricted && !organizer ? null : (
                <div key={section.heading}>
                  <h3 className="font-semibold">{section.heading}</h3>
                  <p>{section.body}</p>
                </div>
              ),
            )}
          </article>
        ))}
      </details>
      {!seen && (
        <>
          <p className="max-w-prose pb-4 leading-6">{current.summary}</p>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute top-1 right-2"
            aria-label="Dismiss release summary"
            onClick={dismiss}
          >
            <X aria-hidden="true" />
          </Button>
        </>
      )}
    </section>
  );
}
