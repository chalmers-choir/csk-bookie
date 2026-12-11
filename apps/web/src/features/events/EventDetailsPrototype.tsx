// Throwaway: three Event Details layouts on the existing route, selected with ?variant=A/B/C.
import { useEffect, useState } from "react";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { Button } from "~/shared/ui/button";
import { Input } from "~/shared/ui/input";
import { Textarea } from "~/shared/ui/textarea";

const names = ["A · Split editor", "B · Continuous form", "C · Section navigator"];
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
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <section className="grid gap-5 rounded-2xl border bg-card p-5">
            {heading("Guest page", "The shared title, description and link.")}
            {copy}
          </section>
          <section className="grid gap-5 rounded-2xl border bg-card p-5">
            {heading("Tickets", "Prices apply to every performance.")}
            {tickets}
          </section>
        </div>
      )}
      {variant === 1 && (
        <div className="max-w-3xl rounded-2xl border bg-card px-5 sm:px-7">
          <section className="grid gap-5 py-6">
            {heading("Event details", "What guests see on the Event page.")}
            {copy}
          </section>
          <section className="grid gap-5 border-t py-6">
            {heading("Tickets and payment", "Existing bookings keep their quoted prices.")}
            {tickets}
          </section>
        </div>
      )}
      {variant === 2 && (
        <div className="grid gap-6 md:grid-cols-[12rem_minmax(0,1fr)]">
          <nav className="flex gap-4 text-sm font-medium md:flex-col">
            <a href="#prototype-copy">Guest page</a>
            <a href="#prototype-tickets">Tickets & payment</a>
          </nav>
          <div className="grid max-w-2xl gap-8">
            <section id="prototype-copy" className="grid gap-5">
              {heading("Guest page", "What your audience reads and shares.")}
              {copy}
            </section>
            <section id="prototype-tickets" className="grid gap-5 border-t pt-6">
              {heading("Tickets & payment", "Set prices for all performances.")}
              {tickets}
            </section>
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
