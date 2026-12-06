import { expect, test, type Browser, type Page } from "@playwright/test";

const performanceYear = new Date().getFullYear() + 1;
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

interface DraftDetails {
  slug: string;
  title: string;
  capacity?: number;
}

async function signInAsOrganizer(page: Page) {
  await page.goto("/staff");
  await page.getByRole("button", { name: "Sign in as Organizer" }).click();
  await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
}

/** Picks a day in the Event-local calendar for the named date-time field. */
async function pickDate(page: Page, label: string, month: number, day: number) {
  await page.getByRole("button", { name: new RegExp(`^${label} date`) }).click();
  const calendar = page.getByRole("dialog");
  await calendar.getByRole("combobox", { name: /year/i }).selectOption(String(performanceYear));
  await calendar
    .getByRole("combobox", { name: /month/i })
    .selectOption({ label: months[month - 1] });
  const monthName = new Date(2000, month - 1).toLocaleString("en-US", { month: "long" });
  await calendar
    .getByRole("button", {
      name: new RegExp(`${monthName} ${day}(st|nd|rd|th), ${performanceYear}`),
    })
    .click();
  await expect(calendar).toHaveCount(0);
}

/** Creates a draft for a performance on 17 May next year at 19:00 in Stockholm. */
async function createDraft(page: Page, { slug, title, capacity = 40 }: DraftDetails) {
  await page.goto("/staff");
  await page.getByRole("link", { name: "New Event" }).click();
  await expect(page.getByRole("heading", { name: "New Event" })).toBeVisible();
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Description").fill("An evening of choral music.");
  await page.getByLabel("Venue").fill("Chalmers Kårhus");
  await expect(page.getByLabel("Time zone")).toHaveValue("Europe/Stockholm");
  await pickDate(page, "Performance start", 5, 17);
  await page.getByLabel("Performance start time").fill("19:00");
  await page.getByLabel("Capacity").fill(String(capacity));
  await page.getByLabel("Online price").fill("120");
  await page.getByLabel("Allow guests to reserve and pay at the door").check();
  await page.getByLabel("Link name").fill(slug);
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByText(`17 May ${performanceYear}, 19:00`)).toBeVisible();
}

function status(page: Page) {
  return page.getByRole("definition");
}

async function publish(page: Page, buttonName: "Publish" | "Republish" = "Publish") {
  await page.getByRole("button", { name: buttonName, exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: buttonName }).click();
  await expect(status(page).filter({ hasText: /^Published$/ })).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
}

async function guestPage(browser: Browser, baseURL: string | undefined, slug: string) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto(`/events/${slug}`);
  return page;
}

async function book(page: Page, quantity: number) {
  await page.getByLabel("Ordinary", { exact: true }).fill(String(quantity));
  await page.getByRole("button", { name: "Fortsätt till kassan", exact: true }).click();
  await page.getByLabel("Namn").fill("Ada Lovelace");
  await page.getByLabel("E-post").fill("ada@example.com");
  await page.getByRole("button", { name: "Reservera och betala i dörren", exact: true }).click();
  await expect(page.getByRole("region", { name: "Bokningen är klar" })).toBeVisible();
}

test("Organizer previews a private draft, then publishes and shares its stable link", async ({
  page,
  browser,
  baseURL,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-preview-concert", title: "Preview concert" });
  await expect(status(page).filter({ hasText: /^Draft$/ })).toBeVisible();
  await expect(status(page).filter({ hasText: "Not bookable" })).toBeVisible();
  await expect(page.getByLabel("Public link")).toHaveCount(0);

  await page.getByRole("link", { name: "Preview guest page" }).click();
  await expect(page.getByText("Private preview")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Preview concert" })).toBeVisible();
  await expect(page.getByText("Chalmers Kårhus")).toBeVisible();
  await expect(page.getByText(/120\s*kr/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bokningen är stängd" })).toBeVisible();
  await page.getByRole("link", { name: "In English" }).click();
  await expect(page.getByRole("heading", { name: "Booking is closed" })).toBeVisible();

  const guest = await guestPage(browser, baseURL, "org-preview-concert");
  await expect(
    guest.getByRole("heading", { name: "Evenemanget är inte tillgängligt" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Back to the Event" }).click();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("/events/org-preview-concert");
  await expect(page.getByRole("alertdialog")).toContainText("SEK are fixed");
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await expect(status(page).filter({ hasText: /^Published$/ })).toBeVisible();
  await expect(status(page).filter({ hasText: "Booking open" })).toBeVisible();

  const link = `${new URL(page.url()).origin}/events/org-preview-concert`;
  await expect(page.getByLabel("Public link")).toHaveValue(link);
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  await guest.goto(link);
  await expect(guest.getByRole("heading", { name: "Preview concert" })).toBeVisible();
  await expect(guest.getByRole("heading", { name: "Boka biljetter" })).toBeVisible();

  await page.goto("/staff");
  const row = page.getByRole("listitem").filter({ hasText: "/events/org-preview-concert" });
  await expect(row).toContainText("Published · Booking open");
});

test("unpublish and republish before a Booking keep the same link, with link and currency fixed", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-republish-concert", title: "Republish concert" });
  await expect(page.getByLabel("Link name")).toBeEnabled();
  await publish(page);
  const guest = await guestPage(browser, baseURL, "org-republish-concert");
  await expect(guest.getByRole("heading", { name: "Republish concert" })).toBeVisible();

  await page.getByRole("button", { name: "Unpublish" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("same link");
  await page.getByRole("alertdialog").getByRole("button", { name: "Unpublish" }).click();
  await expect(status(page).filter({ hasText: "Unpublished draft" })).toBeVisible();
  await expect(page.getByLabel("Public link")).toHaveCount(0);
  await guest.reload();
  await expect(
    guest.getByRole("heading", { name: "Evenemanget är inte tillgängligt" }),
  ).toBeVisible();

  await expect(page.getByLabel("Link name")).toBeDisabled();
  await expect(page.getByLabel("Currency")).toBeDisabled();
  await expect(
    page.getByText("Fixed since the first publication, so the shared link"),
  ).toBeVisible();
  await expect(page.getByLabel("Venue")).toBeEnabled();

  await publish(page, "Republish");
  await expect(page.getByLabel("Public link")).toHaveValue(/\/events\/org-republish-concert$/);
  await guest.reload();
  await expect(guest.getByRole("heading", { name: "Republish concert" })).toBeVisible();
});

test("after the first Booking the performance is fixed, unpublish is refused and Bookings stay intact", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-booked-concert", title: "Booked concert", capacity: 5 });
  await publish(page);
  await expect(page.getByRole("button", { name: "Unpublish" })).toBeVisible();

  // A guest books while the Organizer still has the zero-Booking page open.
  const guest = await guestPage(browser, baseURL, "org-booked-concert");
  await book(guest, 2);

  await page.getByRole("button", { name: "Unpublish" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Unpublish" }).click();
  await expect(page.getByRole("alert")).toContainText("has a Booking now, so it stays public");
  await expect(page.getByRole("button", { name: "Unpublish" })).toHaveCount(0);
  await expect(page.getByText("can’t be unpublished")).toBeVisible();
  await expect(status(page).filter({ hasText: "2 of 5" })).toBeVisible();

  await expect(page.getByLabel("Venue")).toBeDisabled();
  await expect(page.getByLabel("Time zone")).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Performance start date/ })).toBeDisabled();
  await expect(page.getByLabel("Performance start time")).toBeDisabled();
  await expect(page.getByText("Fixed after the first Booking.").first()).toBeVisible();

  // Another Booking lands after this page last loaded the reserved count.
  await guest.getByRole("link", { name: "Tillbaka till evenemanget" }).click();
  await book(guest, 2);
  await page.getByLabel("Capacity").fill("3");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.getByText("Capacity can’t go below the Tickets already reserved"),
  ).toBeVisible();
  await expect(status(page).filter({ hasText: "4 of 5" })).toBeVisible();
  await page.getByLabel("Capacity").fill("2");
  await expect(
    page.getByText("Capacity can’t go below the Tickets already reserved"),
  ).toBeVisible();

  await page.getByLabel("Capacity").fill("4");
  await page.getByLabel("Title").fill("Booked concert, corrected");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved.").first()).toBeVisible();
  await expect(status(page).filter({ hasText: "4 of 4" })).toBeVisible();
  await expect(status(page).filter({ hasText: "Sold out" })).toBeVisible();

  await guest.getByRole("link", { name: "Tillbaka till evenemanget" }).click();
  await expect(guest.getByRole("heading", { name: "Booked concert, corrected" })).toBeVisible();
  await expect(guest.getByRole("heading", { name: "Slutsålt" })).toBeVisible();
});

test("rejects a booking window that closes after the performance starts", async ({ page }) => {
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-window-concert", title: "Window concert" });
  await pickDate(page, "Booking closes", 5, 18);
  await page.getByLabel("Booking closes time").fill("10:00");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.getByText("Booking must close no later than the performance start."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Booking closes date/ })).toBeFocused();

  await pickDate(page, "Booking closes", 5, 17);
  await page.getByLabel("Booking closes time").fill("18:00");
  await pickDate(page, "Booking opens", 5, 1);
  await page.getByLabel("Booking opens time").fill("09:00");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved.").first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Booking closes time")).toHaveValue("18:00");
  await expect(page.getByLabel("Booking opens time")).toHaveValue("09:00");
});

test("a Booking pause keeps the Event page public with booking closed until resumed", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-paused-concert", title: "Paused concert" });
  await publish(page);

  await page.getByRole("button", { name: "Pause bookings" }).click();
  await expect(status(page).filter({ hasText: "Bookings paused" })).toBeVisible();
  await expect(page.getByText("The Event page stays public")).toBeVisible();
  await expect(page.getByLabel("Public link")).toBeVisible();

  const guest = await guestPage(browser, baseURL, "org-paused-concert");
  await expect(guest.getByRole("heading", { name: "Paused concert" })).toBeVisible();
  await expect(guest.getByRole("heading", { name: "Bokningen är stängd" })).toBeVisible();
  await expect(
    guest.getByRole("button", { name: "Reservera och betala i dörren", exact: true }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Resume bookings" }).click();
  await expect(status(page).filter({ hasText: "Booking open" })).toBeVisible();
  await guest.reload();
  await expect(guest.getByRole("heading", { name: "Boka biljetter" })).toBeVisible();
});

test("a venue edit rejected by a first Booking resets the locked field so other edits still save", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-relocated-concert", title: "Relocated concert" });
  await publish(page);
  await expect(page.getByLabel("Venue")).toBeEnabled();

  const guest = await guestPage(browser, baseURL, "org-relocated-concert");
  await book(guest, 1);

  await page.getByLabel("Venue").fill("Another hall");
  await page.getByLabel("Title").fill("Relocated concert, corrected");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toContainText("venue are fixed");
  await expect(page.getByLabel("Venue")).toBeDisabled();
  await expect(page.getByLabel("Venue")).toHaveValue("Chalmers Kårhus");
  await expect(page.getByLabel("Title")).toHaveValue("Relocated concert, corrected");

  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved.").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Relocated concert, corrected" })).toBeVisible();
  await expect(status(page).filter({ hasText: "1 of 40" })).toBeVisible();
});

test("Organizer validates, reorders and retires price classes", async ({ page }) => {
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-ticket-prices", title: "Ticket prices concert" });
  await page.getByRole("button", { name: "Add price class" }).click();

  const names = page.getByLabel("Class name", { exact: true });
  const onlinePrices = page.getByLabel("Online price", { exact: true });
  const doorPrices = page.getByLabel("Door price", { exact: true });
  await names.nth(1).fill("Student");
  await onlinePrices.nth(1).fill("90");
  await doorPrices.nth(1).fill("80");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.getByText("Leave the door price blank or enter a price higher than the online price."),
  ).toBeVisible();

  await doorPrices.nth(1).fill("100");
  await page.getByRole("button", { name: "Move up" }).nth(1).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved.").first()).toBeVisible();
  await page.reload();
  await expect(names.first()).toHaveValue("Student");
  await expect(onlinePrices.first()).toHaveValue("90");
  await expect(doorPrices.first()).toHaveValue("100");

  await page.getByRole("button", { name: "Retire", exact: true }).first().click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved.").first()).toBeVisible();
  await page.reload();
  await expect(names).toHaveCount(1);
  await expect(names.first()).toHaveValue("Ordinary");
});

test("publishes two Performances from one preview and routes guests to the chosen show", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-two-performances", title: "Two Evenings" });

  await page.getByRole("button", { name: "Duplicate Performance" }).click();
  await expect(page.getByLabel("Venue")).toHaveValue("Chalmers Kårhus");
  await expect(page.getByLabel("Capacity")).toHaveValue("40");
  await page.getByLabel("Venue").fill("Second Hall");
  await pickDate(page, "Performance start", 5, 18);
  await page.getByLabel("Performance start time").fill("19:00");
  await page.getByRole("button", { name: "Create draft" }).click();

  await page.getByRole("link", { name: "Preview guest page" }).click();
  const preview = page.getByRole("region", { name: "Preview Performances" });
  await expect(preview.getByRole("checkbox")).toHaveCount(2);
  for (const checkbox of await preview.getByRole("checkbox").all()) await checkbox.check();
  await preview.getByRole("button", { name: "Publish selected Performances" }).click();
  await expect(preview.getByRole("status")).toHaveText("Selected Performances published.");

  const guest = await guestPage(browser, baseURL, "org-two-performances?lang=en");
  await expect(guest.getByRole("heading", { name: "Two Evenings" })).toBeVisible();
  await expect(guest.getByLabel("Ordinary", { exact: true })).toHaveCount(0);
  await guest.getByRole("link", { name: /Chalmers Kårhus/ }).click();
  await guest.getByLabel("Ordinary", { exact: true }).fill("3");
  await guest.getByRole("link", { name: /Second Hall/ }).click();
  await expect(guest.getByLabel("Ordinary", { exact: true })).toHaveValue("0");
  await expect(guest).toHaveURL(/\?performance=/);
  await guest.getByLabel("Ordinary", { exact: true }).fill("2");
  await guest.getByRole("button", { name: "Continue to checkout" }).click();
  await expect(guest.getByText("Second Hall", { exact: false })).toBeVisible();

  await guest.goto("/?lang=en");
  await expect(guest.getByRole("link", { name: /Two Evenings/ })).toHaveCount(1);
});

test("an Organizer creates a Friends code and a guest can revise their selection when quota is taken", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-friends-discount", title: "Friends discount concert" });
  await publish(page);
  await page.getByRole("link", { name: "Discount codes" }).click();
  await page.getByRole("button", { name: "Add code-only Price class" }).click();
  await page.getByLabel("Ticket name").fill("Friends");
  await page.getByLabel("Price in SEK").fill("70");
  await page.getByRole("button", { name: "Add Price class", exact: true }).click();
  await page.getByRole("button", { name: "Edit Price class", exact: true }).click();
  await page.getByLabel("Price in SEK").fill("75");
  await page.getByRole("button", { name: "Save Price class" }).click();
  await page.getByRole("button", { name: "Create code", exact: true }).click();
  await page.getByLabel("Code", { exact: true }).fill("FRIENDS");
  await page.getByLabel("Private note").fill("Choir alumni");
  await page.getByLabel("Ticket limit").fill("1");
  await page.getByRole("button", { name: "Create discount code" }).click();
  await expect(page.getByText("Choir alumni")).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit Price class", exact: true })).toHaveCount(0);

  const lateGuest = await guestPage(browser, baseURL, "org-friends-discount?lang=en");
  const firstGuest = await guestPage(browser, baseURL, "org-friends-discount?lang=en");
  try {
    for (const guest of [lateGuest, firstGuest]) {
      await expect(guest.getByLabel("Friends", { exact: true })).toHaveCount(0);
      await guest.getByText("Have a discount code?").click();
      await guest.getByLabel("Discount code", { exact: true }).fill("friends");
      await guest.getByRole("button", { name: "Apply code" }).click();
      await guest.getByLabel("Friends", { exact: true }).fill("1");
      await guest.getByRole("button", { name: "Continue to checkout" }).click();
      await guest.getByLabel("Name", { exact: true }).fill("Guest Example");
      await guest.getByLabel("Email", { exact: true }).fill("guest@example.test");
    }

    await firstGuest.getByRole("button", { name: "Reserve and pay at the door" }).click();
    await expect(firstGuest.getByRole("region", { name: "You’re booked" })).toBeVisible();

    await lateGuest.getByRole("button", { name: "Reserve and pay at the door" }).click();
    await expect(lateGuest.getByText(/discount code is no longer available/)).toBeVisible();
    await lateGuest.getByRole("link", { name: "Change ticket selection" }).click();
    await lateGuest.getByRole("button", { name: "Remove code" }).click();
    await lateGuest.getByRole("button", { name: "Continue to checkout" }).click();
    await expect(lateGuest.getByText(/1 × Ordinary/)).toBeVisible();
    await expect(lateGuest.getByText(/1 × Friends/)).toHaveCount(0);

    await page.reload();
    await page.getByText("Performance usage and Bookings").click();
    await expect(page.getByText("1 confirmed · 0 held")).toBeVisible();
    await expect(page.getByRole("link", { name: /^[A-Z0-9]{10}$/ })).toBeVisible();
  } finally {
    await lateGuest.context().close();
    await firstGuest.context().close();
  }
});
