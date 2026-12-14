import { html, raw } from "hono/html";
import type { HtmlEscapedString } from "hono/utils/html";
import { bodyParagraphs } from "~/features/events/body";
import type { PublicEvent, PublicPerformance } from "~/features/events/contracts";

const choir = "Chalmers Sångkör";

export const homeDescription = "Välkommen på konsert med Chalmers Sångkör.";

export function eventPath(slug: string) {
  return `/events/${encodeURIComponent(slug)}`;
}

function performanceTime({ startsAt, timeZone }: PublicPerformance) {
  const localTime = new Intl.DateTimeFormat("sv-SE", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone,
  }).format(new Date(startsAt));
  return html`<time datetime="${startsAt}">${localTime}</time>`;
}

export function eventContent(event: PublicEvent) {
  return html`<main class="site-width public-document">
    <p><a href="/">${choir} – konserter</a></p>
    <h1>${event.title}</h1>
    <p class="public-event-summary">${event.summary}</p>
    ${bodyParagraphs(event.body).map((paragraph) => html`<p>${paragraph}</p>`)}
    ${event.paymentNote ? html`<p class="public-event-payment-note">${event.paymentNote}</p>` : ""}
    <h2>Föreställningar</h2>
    <ul>
      ${event.performances.map(
        (performance) =>
          html`<li>
            ${performanceTime(performance)} · ${performance.venue}, ${performance.address}
          </li>`,
      )}
    </ul>
  </main>`;
}

export function pageMetadata(origin: string, event?: PublicEvent) {
  const title = `${event?.title ?? "Konserter och biljetter"} | ${choir}`;
  const description = event?.summary.trim().replace(/\s+/g, " ") || homeDescription;
  const url = new URL(event ? eventPath(event.slug) : "/", origin).href;
  const image = new URL(event?.image?.url ?? "/bookie-icon-512.png", origin).href;
  const structuredData = event
    ? JSON.stringify({
        "@context": "https://schema.org",
        "@graph": event.performances.map((performance) => ({
          "@type": "MusicEvent",
          name: event.title,
          description: event.summary,
          url,
          startDate: performance.startsAt,
          location: { "@type": "Place", name: performance.venue, address: performance.address },
          organizer: { "@type": "Organization", name: choir },
        })),
      }).replaceAll("<", "\\u003c")
    : null;

  return html`<title>${title}</title>
    <meta name="description" content="${description}" />
    <link rel="canonical" href="${url}" />
    <meta property="og:type" content="website" />
    <meta property="og:locale" content="sv_SE" />
    <meta property="og:site_name" content="${choir}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:image" content="${image}" />
    ${event?.image ? html`<meta property="og:image:alt" content="${event.image.alt}" />` : ""}
    <meta name="twitter:card" content="${event?.image ? "summary_large_image" : "summary"}" />
    ${
      structuredData
        ? html`<script type="application/ld+json">
            ${raw(structuredData)}
          </script>`
        : ""
    }`;
}

export function renderDocument(
  template: string,
  language: "sv" | "en",
  head: HtmlEscapedString | Promise<HtmlEscapedString>,
  content: HtmlEscapedString | Promise<HtmlEscapedString> = html``,
) {
  return Promise.all([head, content]).then(([headHtml, bodyHtml]) =>
    template
      .replace('<html lang="en">', `<html lang="${language}">`)
      .replace("<title>CSK Tickets</title>", () => headHtml.toString())
      .replace("<!--page-content-->", () => bodyHtml.toString()),
  );
}
