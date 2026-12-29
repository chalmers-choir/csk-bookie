import type { PublicRuntime } from "@chalmers-choir/runtime";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import type { HtmlEscapedString } from "hono/utils/html";
import { eventSlugPattern } from "~/features/events/contracts";
import type { PublicEventReadModel } from "~/features/events/routes";
import { eventContent, eventPath, homeDescription, pageMetadata, renderDocument } from "./document";

/** Pages load everything from Bookie itself. React and the interface components set inline styles.
 * There is no `form-action`: the staff sign-in form leads to CSK Hub, and browsers check redirects. */
const contentSecurityPolicy = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join("; ");

export interface PublicWeb {
  template: string;
  origin: string;
}

/** Staging and dev show made-up concerts, so search engines must not list them. */
function isTestSite(environment: PublicRuntime["environment"] | undefined) {
  return environment !== undefined && environment !== "production";
}

/** Bookie has no real concerts yet. When it opens for guests, remove this and the notice in the web app's `SiteNotice`. */
const notOpenYet = true;

export function publicPages(
  events: PublicEventReadModel,
  { template, origin }: PublicWeb,
  environment?: PublicRuntime["environment"],
) {
  const pages = new Hono();

  function document(
    c: Context,
    head: HtmlEscapedString | Promise<HtmlEscapedString>,
    {
      content,
      status = 200,
      privatePage = false,
      language = "sv",
    }: {
      content?: HtmlEscapedString | Promise<HtmlEscapedString>;
      status?: 200 | 404;
      privatePage?: boolean;
      language?: "sv" | "en";
    } = {},
  ) {
    c.header("Cache-Control", "no-store");
    c.header("Content-Security-Policy", contentSecurityPolicy);
    if (privatePage || status === 404 || notOpenYet || isTestSite(environment)) {
      c.header("X-Robots-Tag", "noindex");
    }
    return c.html(renderDocument(template, language, head, content), status);
  }

  pages.get("/", async (c) => {
    const publishedEvents = await events.list();
    const content = html`<main class="site-width public-document">
      <h1>Körsång live</h1>
      <p>${homeDescription}</p>
      <h2>Evenemang</h2>
      ${
        publishedEvents.length
          ? html`<ul>
              ${publishedEvents.map(
                (event) => html`<li><a href="${eventPath(event.slug)}">${event.title}</a></li>`,
              )}
            </ul>`
          : html`<p>Det finns inga publicerade evenemang just nu.</p>`
      }
    </main>`;
    return document(c, pageMetadata(origin), { content });
  });

  function unavailableEvent(c: Context) {
    return document(c, html`<title>Evenemanget är inte tillgängligt | Chalmers Sångkör</title>`, {
      content: html`<main class="site-width public-document">
        <h1>Evenemanget är inte tillgängligt</h1>
        <p><a href="/">Se publicerade evenemang</a></p>
      </main>`,
      status: 404,
    });
  }

  async function eventPage(c: Context) {
    const slug = c.req.param("slug") ?? "";
    const event = eventSlugPattern.test(slug) ? await events.get(slug, origin) : null;
    if (!event) return unavailableEvent(c);
    return document(c, pageMetadata(origin, event), { content: eventContent(event) });
  }

  function privatePage(c: Context) {
    const language = c.req.path.startsWith("/staff") || c.req.path === "/changelog" ? "en" : "sv";
    return document(c, html`<title>CSK Tickets</title>`, { privatePage: true, language });
  }

  pages.get("/events/:slug", eventPage);
  pages.get("/events/:slug/", eventPage);
  pages.get("/events/:slug/checkout/*", privatePage);
  pages.get("/events/*", unavailableEvent);
  pages.get("/changelog", privatePage);
  pages.get("/staff/*", privatePage);
  pages.get("/index.html", (c) => c.redirect("/", 301));

  pages.get("/sitemap.xml", async (c) => {
    const publishedEvents = await events.list();
    const urls = ["/", ...publishedEvents.map(({ slug }) => eventPath(slug))];
    const sitemap = html`<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        ${urls.map((path) => html`<url><loc>${new URL(path, origin).href}</loc></url>`)}
      </urlset>`;
    return c.body((await sitemap).toString(), 200, {
      "Content-Type": "application/xml; charset=UTF-8",
      "Cache-Control": "no-store",
    });
  });

  pages.get("/robots.txt", (c) => {
    return c.text(`User-agent: *\nAllow: /\nSitemap: ${new URL("/sitemap.xml", origin).href}\n`);
  });

  return pages;
}
