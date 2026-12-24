import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const photo = fileURLToPath(new URL("../../api/test/fixtures/images/photo.png", import.meta.url));

test("an Organizer adds an Event image and a poster that guests see", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/staff");
  await page.getByRole("button", { name: "Sign in as Organizer" }).click();
  await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();

  const created = await page.request.post("/api/staff/events", {
    data: {
      slug: "pictured-concert",
      title: "Pictured concert",
      summary: "An evening of choral music.",
      body: "Choral music from five centuries.",
      priceClasses: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          name: "Ordinary",
          onlinePriceMinor: 12000,
          doorPriceMinor: null,
        },
      ],
      currency: "SEK",
      venue: "Chalmers Kårhus",
      address: "Chalmersplatsen 1, Göteborg",
    },
  });
  expect(created.status()).toBe(201);
  const { id: eventId } = await created.json();
  const added = await page.request.post(`/api/staff/events/${eventId}/performances`, {
    data: {
      schedule: {
        timeZone: "Europe/Stockholm",
        startsAtLocal: `${new Date().getFullYear() + 1}-05-17T19:00`,
        bookingOpensAtLocal: null,
        bookingClosesAtLocal: null,
      },
      capacity: 40,
    },
  });
  expect(added.status()).toBe(201);

  await page.goto(`/staff/events/${eventId}/details`);
  await page.getByLabel("Upload image").setInputFiles(photo);
  await expect(page.getByRole("status")).toHaveText("Image uploaded.");
  await expect(page.getByRole("button", { name: /^Focal point/ })).toBeVisible();

  await page.goto(`/staff/events/${eventId}`);
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText(/alt text/)).toBeVisible();

  await page.goto(`/staff/events/${eventId}/details`);
  await page.getByLabel("Alt text").fill("The choir singing on a lit stage");
  await page.getByLabel("Photo credit (optional)").fill("Anna Foto");
  await page.getByRole("button", { name: /^Focal point/ }).focus();
  await page.keyboard.press("ArrowLeft");
  await page.getByRole("button", { name: "Save image details" }).click();
  await expect(page.getByRole("status")).toHaveText("Image details saved.");
  await page.getByLabel("Choose a poster").setInputFiles(photo);
  await expect(page.getByText("Poster uploaded.")).toBeVisible();

  await page.goto(`/staff/events/${eventId}`);
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  const context = await browser.newContext({ baseURL });
  const guest = await context.newPage();
  await guest.goto("/events/pictured-concert");
  const image = guest.getByRole("img", { name: "The choir singing on a lit stage" });
  await expect(image).toBeVisible();
  await expect(image).toHaveJSProperty("naturalWidth", 30);
  await expect(image).toHaveCSS("object-position", "45% 50%");
  await expect(guest.getByText("Foto: Anna Foto")).toBeVisible();
  const poster = guest.getByRole("img", { name: "Affisch för Pictured concert" });
  await poster.scrollIntoViewIfNeeded();
  await expect(poster).toHaveJSProperty("naturalWidth", 30);
  await context.close();
});
