import { expect, test, type Browser, type Page } from "@playwright/test";

const performanceYear = new Date().getFullYear() + 1;
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

interface DraftDetails {
  slug: string;
  title: string;
  capacity?: number;
  year?: number;
}

async function signInAsOrganizer(page: Page) {
  await page.goto("/staff");
  await page.getByRole("button", { name: "Sign in as Organizer" }).click();
  await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
}

/** Picks a day in the Performance-local calendar for the named date-time field. */
async function pickDate(
  page: Page,
  label: string,
  month: number,
  day: number,
  year = performanceYear,
) {
  await page.getByRole("button", { name: new RegExp(`^${label} date`) }).click();
  const calendar = page.getByRole("dialog");
  await calendar.getByRole("combobox", { name: /year/i }).selectOption(String(year));
  await calendar
    .getByRole("combobox", { name: /month/i })
    .selectOption({ label: months[month - 1] });
  const monthName = new Date(2000, month - 1).toLocaleString("en-US", { month: "long" });
  await calendar.getByRole("button", { name: `, ${day} ${monthName} ${year}` }).click();
  await expect(calendar).toHaveCount(0);
}

/** The Performances in the Event's running order. */
function performances(page: Page) {
  return page.getByRole("list", { name: "Performances in start order" }).getByRole("listitem");
}

/**
 * Creates a draft Event with one draft Performance on 17 May next year at 19:00 in Stockholm,
 * and leaves the Organizer on the Event's Performances tab.
 */
async function createDraft(
  page: Page,
  { slug, title, capacity = 40, year = performanceYear }: DraftDetails,
) {
  await page.goto("/staff");
  await page.getByRole("link", { name: "New Event" }).click();
  await expect(page.getByRole("heading", { name: "New Event" })).toBeVisible();
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Summary").fill("An evening of choral music.");
  await page
    .getByLabel("Body")
    .fill("The choir sings songs of spring.\n\nStay for coffee in the interval.");
  await page
    .getByLabel("Payment note")
    .fill("Biljetter kan också köpas i dörren med Swish eller kontanter.");
  await page.getByLabel("Venue", { exact: true }).fill("Chalmers Kårhus");
  await page.getByLabel("Address").fill("Götabergsgatan 17, Göteborg");
  await page.getByLabel("Link", { exact: true }).fill(slug);
  await page.getByLabel("Online price (SEK)", { exact: true }).fill("120");
  await expect(page.getByRole("checkbox", { name: /Accept online payments/ })).not.toBeChecked();
  await page.getByRole("checkbox", { name: "Let guests pay at the door" }).check();
  await page.getByRole("button", { name: "Create Event" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();

  await expect(page.getByRole("heading", { name: "Add the first performance" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Different location" })).not.toBeChecked();
  await expect(page.getByLabel("Time zone")).toHaveCount(0);
  await pickDate(page, "Starts", 5, 17, year);
  await page.getByLabel("Starts time").fill("19:00");
  await page.getByLabel("Seats").fill(String(capacity));
  await page.getByRole("button", { name: "Add performance" }).click();
  await expect(performances(page)).toHaveCount(1);
  // The animated add form can still be mounted when the new row is ready to edit.
  await expect(
    page.getByRole("heading", { name: /^Add (the first|a) performance$/, includeHidden: true }),
  ).toHaveCount(0);
  await expect(performances(page).first()).toContainText("Draft");
  await expect(performances(page).first()).toContainText("Chalmers Kårhus");
}

async function publish(page: Page, buttonName: "Publish" | "Republish" = "Publish") {
  await performances(page).first().getByRole("button", { name: buttonName, exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: buttonName }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(performances(page).first()).toContainText("On sale");
}

async function edit(page: Page) {
  await performances(page).first().getByRole("button", { name: "Edit" }).click();
  await expect(page.getByRole("button", { name: "Save performance" })).toBeVisible();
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
  await expect(page.getByText("Not public yet.")).toBeVisible();

  await page.getByRole("link", { name: "Preview guest page" }).click();
  await expect(page.getByText("Private preview")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Preview concert" })).toBeVisible();
  await expect(page.getByText("An evening of choral music.")).toBeVisible();
  await expect(page.getByText("The choir sings songs of spring.", { exact: true })).toBeVisible();
  await expect(page.getByText("Stay for coffee in the interval.", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Biljetter kan också köpas i dörren med Swish eller kontanter."),
  ).toBeVisible();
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
  await performances(page).first().getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("/events/org-preview-concert");
  await expect(page.getByRole("alertdialog")).toContainText("SEK are fixed");
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await expect(performances(page).first()).toContainText("On sale");

  const link = `${new URL(page.url()).origin}/events/org-preview-concert`;
  await page.getByRole("button", { name: "Copy event link" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  await guest.goto(link);
  await expect(guest.getByRole("heading", { name: "Preview concert" })).toBeVisible();
  await expect(guest.getByRole("heading", { name: "Boka biljetter" })).toBeVisible();

  await page.goto("/staff");
  const row = page.getByRole("listitem").filter({ hasText: "Preview concert" });
  await expect(row).toContainText("0 of 40 reserved");
});

test("Organizer publishes a historical Event and guests see no booking controls", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsOrganizer(page);
  await createDraft(page, {
    slug: "org-historical-concert",
    title: "Historical concert",
    year: 2000,
  });
  await performances(page).first().getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Bookings remain closed.");
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(performances(page).first()).toContainText("Started");
  await expect(
    performances(page).first().getByRole("button", { name: "Resume bookings" }),
  ).toHaveCount(0);

  const guest = await guestPage(browser, baseURL, "org-historical-concert");
  await expect(guest.getByRole("heading", { name: "Historical concert" })).toBeVisible();
  await expect(guest.getByText("Evenemanget har ägt rum")).toBeVisible();
  await expect(guest.getByRole("heading", { name: "Boka biljetter" })).toHaveCount(0);
  await expect(guest.getByRole("button", { name: "Fortsätt till kassan" })).toHaveCount(0);

  await edit(page);
  await pickDate(page, "Starts", 5, 18, 2000);
  await page.getByRole("button", { name: "Save performance" }).click();
  await expect(page.getByText("Changes saved.").first()).toBeVisible();
  await guest.reload();
  await expect(guest.getByText("Evenemanget har ägt rum")).toBeVisible();
});

test("unpublish and republish before a Booking keep the same link", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-republish-concert", title: "Republish concert" });
  await publish(page);
  const guest = await guestPage(browser, baseURL, "org-republish-concert");
  await expect(guest.getByRole("heading", { name: "Republish concert" })).toBeVisible();

  await edit(page);
  await page.getByRole("button", { name: "Unpublish" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("republish it later");
  await page.getByRole("alertdialog").getByRole("button", { name: "Unpublish" }).click();
  await expect(performances(page).first()).toContainText("Unpublished");
  await guest.reload();
  await expect(
    guest.getByRole("heading", { name: "Evenemanget är inte tillgängligt" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Event details" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByLabel("Link", { exact: true })).toHaveCount(0);

  await page.getByRole("link", { name: /^Performances/ }).click();
  await publish(page, "Republish");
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
  await edit(page);
  await expect(page.getByRole("button", { name: "Unpublish" })).toBeVisible();

  // A guest books while the Organizer still has the zero-Booking page open.
  const guest = await guestPage(browser, baseURL, "org-booked-concert");
  await book(guest, 2);

  await page.getByRole("button", { name: "Unpublish" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Unpublish" }).click();
  await expect(page.getByRole("alert")).toContainText("has bookings, so it stays public");
  await expect(page.getByRole("button", { name: "Unpublish" })).toHaveCount(0);
  await expect(performances(page).first()).toContainText("2 of 5 reserved");

  await expect(page.getByRole("checkbox", { name: "Different location" })).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Starts date/ })).toBeDisabled();
  await expect(page.getByLabel("Starts time")).toBeDisabled();
  await expect(page.getByText("Fixed after the first booking.").first()).toBeVisible();

  // Another Booking lands after this page last loaded the reserved count.
  await guest.getByRole("link", { name: "Tillbaka till evenemanget" }).click();
  await book(guest, 2);
  await page.getByLabel("Seats").fill("3");
  await page.getByRole("button", { name: "Save performance" }).click();
  await expect(
    page.getByText("Capacity can’t go below the tickets already reserved"),
  ).toBeVisible();
  await expect(performances(page).first()).toContainText("4 of 5 reserved");

  await page.getByLabel("Seats").fill("4");
  await page.getByRole("button", { name: "Save performance" }).click();
  await expect(page.getByText("Changes saved.").first()).toBeVisible();
  await expect(performances(page).first()).toContainText("4 of 4 reserved");
  await expect(performances(page).first()).toContainText("Sold out");

  await page.getByRole("link", { name: "Event details" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Title").fill("Booked concert, corrected");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved.").first()).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Booked concert, corrected", level: 1 }),
  ).toBeVisible();

  await guest.getByRole("link", { name: "Tillbaka till evenemanget" }).click();
  await expect(guest.getByRole("heading", { name: "Booked concert, corrected" })).toBeVisible();
  await expect(guest.getByRole("heading", { name: "Slutsålt" })).toBeVisible();
});

test("rejects a booking window that closes after the performance starts", async ({ page }) => {
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-window-concert", title: "Window concert" });
  await edit(page);
  const opensWarning = page.getByText(
    "Upcoming performances can be booked as soon as you publish.",
    { exact: true },
  );
  const closesHint = page.getByText("Booking closes when the performance starts.", { exact: true });
  await expect(opensWarning).toBeVisible();
  await expect(closesHint).toBeVisible();
  await pickDate(page, "Booking closes", 5, 18);
  await page.getByLabel("Booking closes time").fill("10:00");
  await expect(closesHint).toBeHidden();
  await page.getByRole("button", { name: "Save performance" }).click();
  await expect(
    page.getByText("Booking must close no later than the performance start."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Booking closes date/ })).toBeFocused();

  await pickDate(page, "Booking closes", 5, 17);
  await page.getByLabel("Booking closes time").fill("18:00");
  await pickDate(page, "Booking opens", 5, 1);
  await page.getByLabel("Booking opens time").fill("09:00");
  await expect(opensWarning).toBeHidden();
  await page.getByRole("button", { name: "Save performance" }).click();
  await expect(page.getByText("Changes saved.").first()).toBeVisible();
  await page.reload();
  await edit(page);
  await expect(page.getByLabel("Booking closes time")).toHaveValue("18:00");
  await expect(page.getByLabel("Booking opens time")).toHaveValue("09:00");
  await page.getByRole("button", { name: "Open on publish", exact: true }).click();
  await expect(opensWarning).toBeVisible();
  await page.getByRole("button", { name: "Close at start", exact: true }).click();
  await expect(closesHint).toBeVisible();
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
  await expect(performances(page).first()).toContainText("Paused");
  await expect(page.getByText("Bookings paused. Existing tickets stay valid.")).toBeVisible();

  const guest = await guestPage(browser, baseURL, "org-paused-concert");
  await expect(guest.getByRole("heading", { name: "Paused concert" })).toBeVisible();
  await expect(guest.getByRole("heading", { name: "Bokningen är stängd" })).toBeVisible();
  await expect(
    guest.getByRole("button", { name: "Reservera och betala i dörren", exact: true }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Resume bookings" }).click();
  await expect(performances(page).first()).toContainText("On sale");
  await guest.reload();
  await expect(guest.getByRole("heading", { name: "Boka biljetter" })).toBeVisible();
});

test("a location edit rejected by a first Booking resets the locked fields", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-relocated-concert", title: "Relocated concert" });
  await publish(page);
  await edit(page);
  const differentLocation = page.getByRole("checkbox", { name: "Different location" });
  await expect(differentLocation).toBeEnabled();

  const guest = await guestPage(browser, baseURL, "org-relocated-concert");
  await book(guest, 1);

  await differentLocation.check();
  await page.getByLabel("Venue", { exact: true }).fill("Another hall");
  await page.getByLabel("Address").fill("Annan gata 1, Göteborg");
  await page.getByRole("button", { name: "Save performance" }).click();
  await expect(page.getByRole("alert")).toContainText("location are fixed");
  await expect(differentLocation).toBeDisabled();
  await expect(differentLocation).not.toBeChecked();
  await expect(performances(page).first()).toContainText("Chalmers Kårhus");
  await expect(performances(page).first()).toContainText("1 of 40 reserved");
});

test("Organizer validates, reorders and removes price classes", async ({ page }) => {
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-ticket-prices", title: "Ticket prices concert" });
  await page.getByRole("link", { name: "Event details" }).click();
  const editDetails = page.getByRole("button", { name: "Edit", exact: true });
  const saveDetails = page.getByRole("button", { name: "Save changes", exact: true });
  await expect(page.getByRole("table").getByText("Ordinary", { exact: true })).toBeVisible();
  await expect(saveDetails).toBeHidden();
  await editDetails.click();
  await expect(page.getByLabel("Title", { exact: true })).toBeFocused();
  await page.getByLabel("Summary", { exact: true }).fill("Unsaved summary");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(editDetails).toBeFocused();
  await expect(page.getByText("An evening of choral music.", { exact: true })).toBeVisible();
  await editDetails.click();
  await expect(page.getByLabel("Summary", { exact: true })).toHaveValue(
    "An evening of choral music.",
  );
  await page.getByRole("button", { name: "Add price class" }).click();

  const names = page.getByLabel("Class name", { exact: true });
  const onlinePrices = page.getByLabel("Online price (SEK)", { exact: true });
  const doorPrices = page.getByLabel("Door price (SEK)", { exact: true });
  await names.nth(1).fill("Student");
  await onlinePrices.nth(1).fill("90");
  await doorPrices.nth(1).fill("80");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.getByText("Leave the door price blank or enter a price higher than the online price."),
  ).toBeVisible();

  await doorPrices.nth(1).fill("100");
  await page.getByRole("button", { name: "Move Student up" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved.").first()).toBeVisible();
  await expect(saveDetails).toBeHidden();
  await page.reload();
  await editDetails.click();
  await expect(names.first()).toHaveValue("Student");
  await expect(onlinePrices.first()).toHaveValue("90");
  await expect(doorPrices.first()).toHaveValue("100");

  await page.getByRole("button", { name: "Remove Student" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved.").first()).toBeVisible();
  await page.reload();
  await editDetails.click();
  await expect(names).toHaveCount(1);
  await expect(names.first()).toHaveValue("Ordinary");
});

test("publishes two Performances together and routes guests to the chosen show", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsOrganizer(page);
  await createDraft(page, { slug: "org-two-performances", title: "Two Evenings" });

  await expect(page.getByRole("region", { name: "Add the first performance" })).toHaveCount(0);
  await page.getByRole("button", { name: "Add performance" }).click();
  await expect(page.getByLabel("Seats")).toHaveValue("40");
  await page.getByRole("checkbox", { name: "Different location" }).check();
  await page.getByLabel("Venue", { exact: true }).fill("Second Hall");
  await page.getByLabel("Address").fill("Andra gatan 2, Göteborg");
  await pickDate(page, "Starts", 5, 18);
  await page.getByLabel("Starts time").fill("19:00");
  await page
    .getByRole("region", { name: "Add a performance" })
    .getByRole("button", { name: "Add performance" })
    .click();
  await expect(performances(page)).toHaveCount(2);

  await page.getByRole("button", { name: "Publish all 2" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Publish 2 performances" })
    .click();
  await expect(performances(page).nth(0)).toContainText("On sale");
  await expect(performances(page).nth(1)).toContainText("On sale");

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
  await expect(page.getByText("No discount codes yet.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add discount", exact: true }).click();
  await page.getByLabel("Ticket name").fill("Friends");
  await page.getByLabel("Price in SEK").fill("70");
  await page.getByRole("button", { name: "Add discounted price", exact: true }).click();
  await page.getByRole("button", { name: "Edit Price class", exact: true }).click();
  await page.getByLabel("Price in SEK").fill("75");
  await page.getByRole("button", { name: "Save Price class" }).click();
  await page.getByRole("button", { name: "Create code", exact: true }).click();
  await page.getByLabel("Code", { exact: true }).fill("FRIENDS");
  await page.getByLabel("Note", { exact: true }).fill("Choir alumni");
  const limit = page.getByLabel("Ticket limit");
  await limit.fill("1");
  await page.getByText("Unlimited usage", { exact: true }).click();
  await expect(limit).toBeDisabled();
  await page.getByRole("checkbox", { name: "Unlimited usage" }).press("Space");
  await expect(limit).toBeEnabled();
  await expect(limit).toHaveValue("1");
  await page.getByRole("button", { name: "Create discount code" }).click();
  await expect(page.getByText("Choir alumni")).toBeVisible();
  await expect(page.getByRole("img", { name: "Code is active" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit Price class", exact: true })).toHaveCount(0);

  const editCode = page.getByRole("button", { name: "Edit", exact: true });
  const note = page.getByLabel("Note", { exact: true });
  await editCode.click();
  await note.fill("Unsaved note");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(note).toBeHidden();
  await editCode.click();
  await expect(note).toHaveValue("Choir alumni");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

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
    const statistics = page.getByRole("button", { name: "Statistics", exact: true });
    await statistics.click();
    const dialog = page.getByRole("dialog", { name: "Statistics" });
    await expect(dialog.getByText("Used", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Remaining", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Expires", { exact: true })).toBeVisible();
    await expect(dialog.getByText("1 used", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("link", { name: /^[A-Z0-9]{10}$/ })).toBeVisible();
    await dialog.getByRole("button", { name: "Close statistics" }).click();
    await expect(dialog).toBeHidden();
    await expect(statistics).toBeFocused();
    await page.getByRole("button", { name: "Disable", exact: true }).click();
    await expect(page.getByRole("img", { name: "Code is disabled" })).toBeVisible();
    await page.getByRole("button", { name: "Enable", exact: true }).click();
    await expect(page.getByRole("img", { name: "Code is active" })).toBeVisible();
  } finally {
    await lateGuest.context().close();
    await firstGuest.context().close();
  }
});

test("a Free-entry Event publishes with its schedule and no booking path", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsOrganizer(page);
  await page.getByRole("link", { name: "New Event" }).click();
  await page.getByLabel("Title").fill("Open rehearsal");
  await page.getByLabel("Summary").fill("Come and listen to us rehearse.");
  await page.getByLabel("Body").fill("We rehearse for the spring concert.");
  await page.getByLabel("Venue", { exact: true }).fill("Chalmers Kårhus");
  await page.getByLabel("Address").fill("Götabergsgatan 17, Göteborg");
  await page.getByLabel("Link", { exact: true }).fill("org-open-rehearsal");
  await page.getByRole("checkbox", { name: "Free entry" }).check();
  await expect(page.getByLabel("Online price (SEK)", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Create Event" }).click();
  await expect(page.getByRole("heading", { name: "Open rehearsal", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Discount codes" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Door volunteers" })).toHaveCount(0);

  await pickDate(page, "Starts", 5, 17);
  await page.getByLabel("Starts time").fill("19:00");
  await expect(page.getByLabel("Seats")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Booking opens date/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Add performance" }).click();
  await expect(performances(page)).toHaveCount(1);

  await performances(page).first().getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await expect(performances(page).first()).toContainText("Free entry");

  const guest = await guestPage(browser, baseURL, "org-open-rehearsal");
  await expect(guest.getByRole("heading", { name: "Open rehearsal" })).toBeVisible();
  await expect(guest.getByText("Chalmers Kårhus")).toBeVisible();
  await expect(guest.getByRole("heading", { name: "Fri entré" })).toBeVisible();
  await expect(guest.getByRole("button", { name: "Fortsätt till kassan" })).toHaveCount(0);
});

test("Organizer can run a priced simulation from Payments without publishing an Event", async ({
  page,
}) => {
  await signInAsOrganizer(page);
  await page.route("**/api/staff/payments?*", (route) =>
    route.fulfill({
      json: {
        liveEnabled: false,
        demoEnabled: true,
        hasMore: false,
        payments: [],
        demos: [],
        exceptions: { checkoutsNeedingReview: 0, deliveriesNeedingAttention: 0, bookings: [] },
      },
    }),
  );
  await page.route("**/api/staff/payments/demo", (route) =>
    route.fulfill({ json: { checkoutUrl: "https://checkout.example/demo" } }),
  );
  await page.route("https://checkout.example/demo", (route) => route.fulfill({ body: "Demo" }));
  await page.getByRole("button", { name: /Online payments/ }).click();
  await page.getByLabel("Price per ticket (SEK)").fill("95,50");
  await page.getByLabel("Tickets", { exact: true }).fill("3");
  const sent = page.waitForRequest("**/api/staff/payments/demo");
  await page.getByRole("button", { name: /Test payment.*286/ }).click();
  expect((await sent).postDataJSON()).toEqual({ unitMinor: 9550, quantity: 3 });
  await expect(page).toHaveURL("https://checkout.example/demo");
});
