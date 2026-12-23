import { ordinaryQuote } from "../../api/test/support/pricing-fixtures";
import { expect, type APIRequestContext, type Page, type Request, test } from "@playwright/test";

interface GuestBooking {
  name: string;
  email: string;
  quantity: number;
  unitPriceMinor?: number;
}

/** The id of the Event's first Performance, as guests reach it. */
async function performanceOf(request: APIRequestContext, slug: string) {
  const response = await request.get(`/api/events/${slug}`);
  expect(response.status()).toBe(200);
  return ((await response.json()) as { performances: { id: string }[] }).performances[0]!.id;
}

/** Books through the public API so each test owns its Booking. Returns the Booking reference. */
async function book(request: APIRequestContext, slug: string, guest: GuestBooking) {
  const performanceId = await performanceOf(request, slug);
  const response = await request.post(`/api/performances/${performanceId}/bookings`, {
    headers: { "idempotency-key": crypto.randomUUID() },
    data: {
      name: guest.name,
      email: guest.email,
      payment: "door",
      quote: ordinaryQuote(guest.quantity, guest.unitPriceMinor),
    },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { bookingReference: string }).bookingReference;
}

async function signInAsFixture(page: Page, role: "Organizer" | "Door Staff") {
  await page.goto("/staff");
  await page.getByRole("button", { name: `Sign in as ${role}` }).click();
  await expect(
    page.getByRole("heading", { name: role === "Organizer" ? "Events" : "Door", exact: true }),
  ).toBeVisible();
}

/** Opens the door list for the Event's Performance, or the only one Door Staff can work. */
async function openBookings(page: Page, slug?: string) {
  if (slug) {
    await page.goto(`/staff/performances/${await performanceOf(page.request, slug)}/bookings`);
  } else {
    await page.getByRole("link").filter({ hasText: "Open door list" }).first().click();
  }
  await expect(page.getByRole("heading", { name: "Find Booking" })).toBeVisible();
}

async function findAndOpen(page: Page, search: string, reference: string) {
  await page.getByLabel("Booking reference or contact name").fill(search);
  await page.getByRole("link", { name: new RegExp(reference) }).click();
  await expect(page.getByRole("heading", { name: `Booking ${reference}` })).toBeVisible();
}

function ticket(page: Page, number: number, count: number) {
  return page.getByRole("listitem").filter({ hasText: `Ticket ${number} of ${count}` });
}

function checkInRequests(page: Page) {
  const requests: Request[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/check-ins(\/|$)/.test(new URL(request.url()).pathname)) {
      requests.push(request);
    }
  });
  return requests;
}

test("Organizer browses pages and searches Bookings beyond the first page", async ({ page }) => {
  const slug = "door-bookings-concert";
  for (let index = 21; index >= 1; index--) {
    const number = String(index).padStart(2, "0");
    await book(page.request, slug, {
      name: `Booking Contact ${number}`,
      email: `door-bookings-${number}@example.com`,
      quantity: 1,
    });
  }

  await signInAsFixture(page, "Organizer");
  await openBookings(page, slug);
  const first = page.getByRole("link", { name: /Booking Contact 01/ });
  const last = page.getByRole("link", { name: /Booking Contact 21/ });
  await expect(first).toBeVisible();
  await expect(last).toHaveCount(0);

  await page.getByLabel("Booking reference or contact name").fill("Contact 21");
  await expect(last).toBeVisible();
  await expect(first).toHaveCount(0);

  await page.getByRole("button", { name: "Clear" }).click();
  await expect(first).toBeVisible();
  await expect(last).toHaveCount(0);
  await page.getByRole("link", { name: /Booking Contact 20/ }).scrollIntoViewIfNeeded();
  await expect(last).toBeVisible();
  await expect(page.getByRole("link", { name: "Change performance" })).toHaveCount(0);
  await page.getByRole("link", { name: "Performances", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Door bookings concert", level: 1 }),
  ).toBeVisible();
});

test("Door Staff find a Booking, record payment, admit one Ticket and undo it", async ({
  page,
}) => {
  const email = "door-party@example.com";
  const reference = await book(page.request, "winter-concert", {
    name: "Door Party Lovelace",
    email,
    quantity: 3,
  });

  await signInAsFixture(page, "Door Staff");
  await expect(page.getByRole("link", { name: "Check-in" })).toHaveCount(0);
  await openBookings(page);
  await page.getByRole("link", { name: "Door", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Door", exact: true })).toBeVisible();
  await openBookings(page);
  await expect(page.getByText("Test Concert Hall")).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(reference) })).toBeVisible();

  await page.getByLabel("Booking reference or contact name").fill("party lovelace");
  const result = page.getByRole("link", { name: new RegExp(reference) });
  await expect(result).toContainText("Door Party Lovelace");
  await expect(result).toContainText("0 of 3 checked in");
  await expect(result).toContainText(/Due SEK\s*375/);
  await result.click();

  await expect(page.getByRole("heading", { name: `Booking ${reference}` })).toBeVisible();
  await expect(page.getByText(/SEK\s*375 due for the whole Booking/)).toBeVisible();
  await expect(
    ticket(page, 1, 3).getByRole("button", { name: "Check in Ticket 1" }),
  ).toBeDisabled();

  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByRole("status")).toContainText("Payment recorded");
  await expect(page.getByText(/^Paid/)).toBeVisible();

  await ticket(page, 1, 3).getByRole("button", { name: "Check in Ticket 1" }).click();
  await expect(page.getByRole("status")).toContainText("Ticket 1 checked in");
  await expect(ticket(page, 1, 3)).toContainText("Checked in");
  await expect(ticket(page, 2, 3)).toContainText("Not checked in");

  await ticket(page, 1, 3).getByRole("button", { name: "Undo check-in for Ticket 1" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Ticket 1 of 3");
  await dialog.getByRole("button", { name: "Undo check-in" }).click();
  await expect(page.getByRole("status")).toContainText("Check-in for Ticket 1 undone");
  await expect(ticket(page, 1, 3)).toContainText("Not checked in");

  await page.reload();
  await expect(ticket(page, 1, 3)).toContainText("Not checked in");
  await expect(page.getByText(/^Paid/)).toBeVisible();

  // Door Staff never see the contact email or Ticket delivery.
  await expect(page.getByText(email)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Ticket delivery" })).toHaveCount(0);
});

test("Door Staff cannot open another Event's Bookings", async ({ page }) => {
  const otherPath = `/staff/performances/${await performanceOf(page.request, "door-concert")}/bookings`;
  await signInAsFixture(page, "Door Staff");
  await page.goto(otherPath);
  await expect(page.getByRole("heading", { name: "No access to this performance" })).toBeVisible();
});

test("an uncertain check-in retries with its original key and shows the server state", async ({
  page,
}) => {
  const reference = await book(page.request, "door-recovery-concert", {
    name: "Lost Response Hopper",
    email: "lost-response@example.com",
    quantity: 2,
  });
  await signInAsFixture(page, "Organizer");
  await openBookings(page, "door-recovery-concert");
  await findAndOpen(page, reference, reference);
  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByRole("status")).toContainText("Payment recorded");

  const requests = checkInRequests(page);
  // The server commits the check-in, but its response never reaches the browser.
  await page.route(
    "**/check-ins",
    async (route) => {
      await route.fetch();
      await route.abort("connectionreset");
    },
    { times: 1 },
  );

  await ticket(page, 2, 2).getByRole("button", { name: "Check in Ticket 2" }).click();
  const uncertain = page.getByRole("alert");
  await expect(uncertain).toContainText("couldn’t confirm the check-in for Ticket 2");
  await expect(
    ticket(page, 1, 2).getByRole("button", { name: "Check in Ticket 1" }),
  ).toBeDisabled();

  await uncertain.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("status")).toContainText("Ticket 2 checked in");
  await expect(ticket(page, 2, 2)).toContainText("Checked in");
  await expect(ticket(page, 1, 2)).toContainText("Not checked in");

  expect(requests).toHaveLength(2);
  const keys = requests.map((request) => request.headers()["idempotency-key"]);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
});

test("ending the session or losing Event access hides guest details", async ({ page }) => {
  const reference = await book(page.request, "winter-concert", {
    name: "Hidden Guest Turing",
    email: "hidden-guest@example.com",
    quantity: 1,
  });
  await signInAsFixture(page, "Door Staff");
  await openBookings(page);
  await findAndOpen(page, reference, reference);
  await expect(page.getByText("Hidden Guest Turing")).toBeVisible();

  await page.route(
    "**/door-payment",
    (route) => route.fulfill({ status: 403, json: { code: "STAFF_ACCESS_DENIED" } }),
    { times: 1 },
  );
  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByRole("heading", { name: "No access to this performance" })).toBeVisible();
  await expect(page.getByText("Hidden Guest Turing")).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("heading", { name: `Booking ${reference}` })).toBeVisible();
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByRole("heading", { name: "Staff sign-in" })).toBeVisible();
  await expect(page.getByText("Hidden Guest Turing")).toHaveCount(0);
});

test("an Organizer reviews Ticket delivery and resends the original Tickets", async ({ page }) => {
  const email = "resend-guest@example.com";
  const reference = await book(page.request, "door-concert", {
    name: "Resend Guest Noether",
    email,
    quantity: 2,
  });

  await signInAsFixture(page, "Organizer");
  await openBookings(page, "door-concert");
  await findAndOpen(page, "Noether", reference);

  const delivery = page.getByRole("region", { name: "Ticket delivery" });
  await expect(delivery).toContainText(email);
  await expect(delivery).toContainText("Swedish");
  await expect(delivery).toContainText("Accepted by mail service");
  await expect(delivery.getByRole("textbox")).toHaveCount(0);

  await delivery.getByRole("button", { name: "Resend Tickets" }).click();
  await expect(delivery.getByRole("status")).toContainText("Resend queued");
  await expect(delivery.getByRole("listitem")).toHaveCount(2);
  await expect(delivery.getByRole("listitem").first()).toContainText("Resend");

  await page.reload();
  await expect(delivery.getByRole("listitem")).toHaveCount(2);
  await expect(delivery.getByRole("listitem").first()).toContainText("Accepted by mail service");
  await expect(delivery).toContainText(email);

  await delivery.getByRole("button", { name: "Correct the address" }).click();
  await delivery.getByLabel("Correct address").fill("corrected-guest@example.com");
  await delivery.getByLabel("Reason").selectOption("The guest mistyped it");
  await delivery.getByRole("button", { name: "Save and send" }).click();
  await expect(delivery.getByRole("status")).toContainText("earlier QR codes no longer work");
  await expect(delivery).toContainText("corrected-guest@example.com");
});
