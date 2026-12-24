import { expect, test } from "@playwright/test";

test("an Organizer saves a Venue and uses it for an Event with directions for guests", async ({
  page,
}) => {
  await page.goto("/staff");
  await page.getByRole("button", { name: "Sign in as Organizer" }).click();
  await page.getByRole("link", { name: "Venues", exact: true }).click();
  await expect(page.getByText("No venues yet")).toBeVisible();

  await page.getByRole("button", { name: "New venue" }).click();
  await page.getByRole("button", { name: "Add venue" }).click();
  await expect(page.getByText("Enter the street address.")).toBeVisible();
  await page.getByLabel("Name").fill("Annedalskyrkan");
  await page.getByLabel("Address").fill("Övre Husargatan 21, Göteborg");
  await page.getByLabel("Directions (optional)").fill("Take the stairs.");
  await page.getByRole("button", { name: "Add venue" }).click();
  const venues = page.getByRole("list", { name: "Venues" });
  await expect(venues.getByRole("listitem")).toContainText("Annedalskyrkan");

  await page.goto("/staff/events/new");
  await page.getByLabel("Title").fill("Church concert");
  await page.getByLabel("Summary").fill("An evening of choral music.");
  await page.getByLabel("Body").fill("Songs of spring.");
  await page.getByLabel("Online price (SEK)", { exact: true }).fill("120");
  await page.getByLabel("Saved venue").selectOption("Annedalskyrkan");
  await expect(page.getByLabel("Venue", { exact: true })).toHaveValue("Annedalskyrkan");
  await expect(page.getByLabel("Address")).toHaveValue("Övre Husargatan 21, Göteborg");
  await page.getByLabel("Directions (optional)").fill("Take the stairs by the tram stop.");
  await page.getByRole("button", { name: "Create Event" }).click();
  await expect(page.getByRole("heading", { name: "Church concert", level: 1 })).toBeVisible();

  const eventId = page.url().split("/").at(-1)!;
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
  const { id } = await added.json();
  expect((await page.request.post(`/api/staff/performances/${id}/publish`)).status()).toBe(200);

  // Deleting the Venue leaves the Event as it is.
  await page.goto("/staff/venues");
  await page.getByRole("button", { name: "Delete Annedalskyrkan" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("No venues yet")).toBeVisible();

  await page.goto("/events/church-concert?lang=en");
  const directions = page.getByRole("region", { name: "Getting there" });
  await expect(directions).toContainText("Annedalskyrkan");
  await expect(directions).toContainText("Take the stairs by the tram stop.");
});
