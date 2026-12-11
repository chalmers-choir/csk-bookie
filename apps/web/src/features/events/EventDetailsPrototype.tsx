// Throwaway: three Event Details layouts on the existing route, selected with ?variant=A/B/C.
import { useEffect, useState } from "react";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { Button } from "~/shared/ui/button";
import { Input } from "~/shared/ui/input";
import { Textarea } from "~/shared/ui/textarea";

const names = ["A · Guest-first", "B · Settings desk", "C · Guided editor"];
export function EventDetailsPrototype({ event }: { event: OrganizerEvent }) {
  const [variant, setVariant] = useState(() =>
    Math.max(
      0,
      ["A", "B", "C"].indexOf(new URLSearchParams(location.search).get("variant") ?? "A"),
    ),
  );
  const [title, setTitle] = useState(event.title);
  const [description, setDescription] = useState(event.description);
  const [slug, setSlug] = useState(event.slug);
  const [currency, setCurrency] = useState(event.currency);
  const [prices, setPrices] = useState(event.priceClasses);
  const [allow, setAllow] = useState(event.allowReservations);
  const [section, setSection] = useState<"copy" | "tickets" | null>(null);
  const [step, setStep] = useState(0);
  function select(next: number) {
    const index = (next + 3) % 3;
    setVariant(index);
    const url = new URL(location.href);
    url.searchParams.set("variant", ["A", "B", "C"][index]!);
    history.replaceState(null, "", url);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.target instanceof HTMLElement &&
        (e.target.matches("input, textarea, select") || e.target.isContentEditable)
      )
        return;
      if (e.key === "ArrowLeft") select(variant - 1);
      if (e.key === "ArrowRight") select(variant + 1);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [variant]);
  const field = (label: string, child: React.ReactNode) => (
    <label className="grid gap-1.5 text-sm font-medium">
      {label}
      {child}
    </label>
  );
  const copy = (
    <div className="grid gap-4">
      {field("Title", <Input value={title} onChange={(e) => setTitle(e.target.value)} />)}
      {field(
        "Description",
        <Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />,
      )}
      {field(
        "Event link",
        <Input
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          disabled={event.hasBeenPublished}
        />,
      )}
      <p className="text-xs text-muted-foreground">
        /events/{slug} {event.hasBeenPublished && "· Link fixed after publication"}
      </p>
    </div>
  );
  const tickets = (
    <div className="grid gap-4">
      {field(
        "Currency",
        <Input
          className="max-w-28"
          value={currency}
          disabled={event.hasBeenPublished}
          onChange={(e) => setCurrency(e.target.value)}
        />,
      )}
      <div className="grid gap-2">
        <span className="text-sm font-medium">Price classes</span>
        {prices.map((p, i) => (
          <div key={p.id} className="grid grid-cols-[minmax(0,2fr)_1fr_1fr] gap-2">
            <Input
              aria-label="Class name"
              value={p.name}
              onChange={(e) =>
                setPrices(prices.map((x, n) => (n === i ? { ...x, name: e.target.value } : x)))
              }
            />
            <Input
              aria-label="Online price"
              type="number"
              value={p.onlinePriceMinor / 100}
              onChange={(e) =>
                setPrices(
                  prices.map((x, n) =>
                    n === i ? { ...x, onlinePriceMinor: Number(e.target.value) * 100 } : x,
                  ),
                )
              }
            />
            <Input
              aria-label="Door price"
              type="number"
              placeholder="Same"
              value={p.doorPriceMinor === null ? "" : p.doorPriceMinor / 100}
              onChange={(e) =>
                setPrices(
                  prices.map((x, n) =>
                    n === i
                      ? {
                          ...x,
                          doorPriceMinor:
                            e.target.value === "" ? null : Number(e.target.value) * 100,
                        }
                      : x,
                  ),
                )
              }
            />
          </div>
        ))}
        <p className="text-xs text-muted-foreground">Class name · Online price · Door price</p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={allow} onChange={(e) => setAllow(e.target.checked)} /> Allow
        payment at the door
      </label>
    </div>
  );
  const heading = (title: string, detail: string) => (
    <div className="grid gap-1">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">{detail}</p>
    </div>
  );
  return (
    <div className="pb-28">
      <p className="mb-4 text-sm text-muted-foreground">
        Prototype · edits are kept in memory only
      </p>
      {variant === 0 && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(19rem,0.85fr)]">
          <div className="grid gap-5">
            <div className="flex items-baseline justify-between border-b pb-3">
              <h2 className="text-xl font-semibold">Shape your event</h2>
              <span className="text-xs text-muted-foreground">Guest page & tickets</span>
            </div>
            <section className="grid gap-4">
              {heading("The essentials", "Write what your guests need to know.")}
              {copy}
            </section>
            <section className="grid gap-4 border-t pt-5">
              {heading("Ticket options", "Available across all performances.")}
              {tickets}
            </section>
          </div>
          <aside className="overflow-hidden rounded-2xl border bg-card lg:sticky lg:top-6">
            <div className="flex justify-between border-b px-5 py-3 text-xs font-medium text-muted-foreground">
              <span>Guest page preview</span>
              <span>Live preview</span>
            </div>
            <div className="grid min-h-72 content-end gap-4 bg-primary px-6 py-8 text-primary-foreground">
              <p className="text-sm opacity-75">Chalmers Sångkör</p>
              <h2 className="display-title text-4xl leading-tight">
                {title || "Your Event title"}
              </h2>
              <p className="whitespace-pre-wrap text-sm leading-relaxed opacity-90">
                {description || "Your description appears here."}
              </p>
            </div>
            <div className="grid gap-3 p-5">
              <span className="text-sm font-semibold">Tickets</span>
              {prices.map((p) => (
                <div key={p.id} className="flex justify-between border-b pb-2 text-sm">
                  <span>{p.name || "New price class"}</span>
                  <span>
                    {p.onlinePriceMinor / 100} {currency}
                  </span>
                </div>
              ))}
              <p className="text-xs text-muted-foreground">
                {allow ? "Pay online or at the door" : "Pay online"}
              </p>
            </div>
          </aside>
        </div>
      )}
      {variant === 1 && (
        <div className="max-w-4xl">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="display-title text-3xl">Event settings</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Everything shared across your performances.
              </p>
            </div>
            <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium">
              {event.hasBeenPublished ? "Published event" : "Draft event"}
            </span>
          </div>
          <div className="overflow-hidden rounded-2xl border bg-card">
            <button
              type="button"
              onClick={() => setSection(section === "copy" ? null : "copy")}
              aria-expanded={section === "copy"}
              className="flex w-full items-center gap-4 p-5 text-left hover:bg-muted/40"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-lg text-primary">
                ✎
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">Guest page</span>
                <span className="block truncate text-sm text-muted-foreground">
                  {title} · /events/{slug}
                </span>
              </span>
              <span className="text-sm font-medium">{section === "copy" ? "Close" : "Edit"}</span>
            </button>
            {section === "copy" && <div className="border-t bg-muted/20 p-5 sm:pl-19">{copy}</div>}
            <button
              type="button"
              onClick={() => setSection(section === "tickets" ? null : "tickets")}
              aria-expanded={section === "tickets"}
              className="flex w-full items-center gap-4 border-t p-5 text-left hover:bg-muted/40"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-lg text-primary">
                ◈
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">Tickets & payment</span>
                <span className="block text-sm text-muted-foreground">
                  {prices.length} price classes · {currency} ·{" "}
                  {allow ? "Door payment enabled" : "Online payment"}
                </span>
              </span>
              <span className="text-sm font-medium">
                {section === "tickets" ? "Close" : "Edit"}
              </span>
            </button>
            {section === "tickets" && (
              <div className="border-t bg-muted/20 p-5 sm:pl-19">{tickets}</div>
            )}
          </div>
          <div className="mt-5 grid gap-1 px-1">
            <h3 className="text-sm font-semibold">Shared across your event</h3>
            <p className="text-sm text-muted-foreground">
              Changes apply to every performance. Existing bookings keep their quoted price.
            </p>
          </div>
        </div>
      )}
      {variant === 2 && (
        <div className="max-w-4xl overflow-hidden rounded-2xl border bg-card md:grid md:grid-cols-[14rem_minmax(0,1fr)]">
          <aside className="bg-primary p-6 text-primary-foreground">
            <p className="text-sm opacity-75">Event setup</p>
            <h2 className="display-title mt-2 text-3xl leading-tight">Make it ready for guests.</h2>
            <div className="mt-8 flex gap-3 md:flex-col">
              {["Guest page", "Tickets", "Review"].map((label, i) => (
                <button
                  type="button"
                  key={label}
                  onClick={() => setStep(i)}
                  className={
                    "flex items-center gap-3 text-left text-sm " +
                    (step === i ? "font-semibold" : "opacity-60")
                  }
                >
                  <span className="grid size-7 shrink-0 place-items-center rounded-full border border-current">
                    {i + 1}
                  </span>
                  {label}
                </button>
              ))}
            </div>
          </aside>
          <div className="grid content-start gap-6 p-6 sm:p-8">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Step {step + 1} of 3</p>
              <h2 className="display-title mt-1 text-3xl">
                {["Tell your story", "Set ticket prices", "Ready to review"][step]}
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {
                  [
                    "This is what guests will read before booking.",
                    "Choose the options available at every performance.",
                    "Check the shared details before saving.",
                  ][step]
                }
              </p>
            </div>
            {step === 0 && copy}
            {step === 1 && tickets}
            {step === 2 && (
              <div className="grid gap-4 text-sm">
                <div className="border-t pt-4">
                  <span className="text-muted-foreground">Guest page</span>
                  <p className="mt-1 font-semibold">{title}</p>
                  <p className="mt-1 whitespace-pre-wrap">{description}</p>
                  <p className="mt-2 text-muted-foreground">/events/{slug}</p>
                </div>
                <div className="border-t pt-4">
                  <span className="text-muted-foreground">Tickets</span>
                  {prices.map((p) => (
                    <p key={p.id} className="mt-1">
                      {p.name}: {p.onlinePriceMinor / 100} {currency}
                    </p>
                  ))}
                  <p className="mt-2 text-muted-foreground">
                    {allow ? "Door payment enabled" : "Online payment only"}
                  </p>
                </div>
              </div>
            )}
            <div className="flex justify-between border-t pt-5">
              <Button
                type="button"
                variant="outline"
                disabled={step === 0}
                onClick={() => setStep(step - 1)}
              >
                Back
              </Button>
              {step < 2 ? (
                <Button type="button" onClick={() => setStep(step + 1)}>
                  Continue
                </Button>
              ) : (
                <span className="text-sm text-muted-foreground">Ready to save below</span>
              )}
            </div>
          </div>
        </div>
      )}
      <div className="mt-6 flex items-center gap-3">
        <Button type="button">Save changes</Button>
        <span className="text-xs text-muted-foreground">Preview only — nothing is saved.</span>
      </div>
      <details className="mt-4 max-w-3xl text-xs text-muted-foreground">
        <summary>Prototype state</summary>
        <pre className="overflow-auto">
          {JSON.stringify({ title, description, slug, currency, prices, allow }, null, 2)}
        </pre>
      </details>
      <div className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-4 rounded-full bg-foreground px-4 py-2 text-sm text-background shadow-lg">
        <button type="button" aria-label="Previous variant" onClick={() => select(variant - 1)}>
          ←
        </button>
        <span className="min-w-40 text-center">{names[variant]}</span>
        <button type="button" aria-label="Next variant" onClick={() => select(variant + 1)}>
          →
        </button>
      </div>
    </div>
  );
}
