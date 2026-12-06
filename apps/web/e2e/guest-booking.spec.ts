import { ordinaryQuote } from "../../api/test/support/pricing-fixtures";
import { expect, test, type Page, type Request } from "@playwright/test";

const eventTitle = "Choral evening from the test database";
const eventDescription = "A choral performance.";

function bookingRequests(page: Page) {
  const requests: Request[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/bookings")) requests.push(request);
  });
  return requests;
}

const sv = {
  name: "Namn",
  email: "E-post",
  quantity: "Ordinary",
  continue: "Fortsätt till kassan",
};
const en = {
  name: "Name",
  email: "Email",
  quantity: "Ordinary",
  continue: "Continue to checkout",
};

async function chooseTickets(page: Page, labels: typeof en, quantity = 3) {
  await page.getByLabel(labels.quantity, { exact: true }).fill(String(quantity));
  await page.getByRole("button", { name: labels.continue }).click();
}

async function fillBooking(page: Page, labels: typeof en, quantity = 3) {
  await chooseTickets(page, labels, quantity);
  await page.getByLabel(labels.name).fill("Ada Lovelace");
  await page.getByLabel(labels.email).fill("ada@example.com");
}

test("defaults to Swedish and books a paid party with a Swedish receipt", async ({ page }) => {
  const requests = bookingRequests(page);
  await page.goto("/events/spring-concert");

  await expect(page.locator("html")).toHaveAttribute("lang", "sv");
  await expect(page.getByRole("heading", { name: eventTitle })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Boka biljetter" })).toBeVisible();
  await expect(page.getByLabel(sv.name)).toHaveCount(0);
  await fillBooking(page, sv);
  await expect(page).toHaveURL(/\/events\/spring-concert\/checkout$/);
  expect(requests).toHaveLength(0);
  await expect(page.getByRole("status").filter({ hasText: "i dörren" })).toContainText(/375\s*kr/);
  await page.getByRole("button", { name: "Reservera och betala i dörren", exact: true }).click();

  const receipt = page.getByRole("region", { name: "Bokningen är klar" });
  await expect(receipt).toBeVisible();
  await expect(receipt).toContainText(/[A-Z0-9]{4,}/);
  await expect(receipt).toContainText("Test Concert Hall");
  await expect(receipt).toContainText("3");
  await expect(receipt).toContainText(/375\s*kr/);
  await expect(receipt).toContainText("ada@example.com");
  await expect(receipt).toContainText("QR-biljetter");
  const receiptText = await receipt.innerText();
  await page.reload();
  await expect(receipt).toHaveText(receiptText, { useInnerText: true });
  expect(requests).toHaveLength(1);
  expect(requests[0]?.postDataJSON()).toMatchObject({
    name: "Ada Lovelace",
    email: "ada@example.com",
    payment: "door",
    quote: ordinaryQuote(3),
    deliveryLocale: "sv",
  });
});

test("switches to English on the same Event link without changing Event copy", async ({ page }) => {
  const requests = bookingRequests(page);
  await page.goto("/events/spring-concert");
  await expect(page.getByText(eventDescription)).toBeVisible();
  await page.getByLabel(sv.quantity, { exact: true }).fill("2");

  await page.getByRole("link", { name: "In English" }).click();

  await expect(page).toHaveURL(/\/events\/spring-concert\?lang=en$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { name: eventTitle })).toBeVisible();
  await expect(page.getByText(eventDescription)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Book tickets" })).toBeVisible();
  await expect(page.getByLabel(en.quantity, { exact: true })).toHaveValue("2");
  await page.getByRole("button", { name: en.continue }).click();
  await page.getByLabel(en.name).fill("Grace Hopper");
  await page.getByLabel(en.email).fill("grace@example.com");
  await expect(page.getByRole("status").filter({ hasText: "at the door" })).toContainText(
    "SEK 250",
  );
  await page.getByRole("button", { name: "Reserve and pay at the door", exact: true }).click();

  const receipt = page.getByRole("region", { name: "You’re booked" });
  await expect(receipt).toContainText("grace@example.com");
  await expect(receipt).toContainText("QR tickets");
  expect(requests[0]?.postDataJSON()).toMatchObject({ deliveryLocale: "en" });

  await page.getByRole("link", { name: "På svenska" }).click();
  await expect(page.getByRole("region", { name: "Bokningen är klar" })).toContainText(
    "grace@example.com",
  );
});

test("shows and books free admission", async ({ page }) => {
  await page.goto("/events/free-open-rehearsal?lang=en");
  await expect(page.getByRole("heading", { name: "Open rehearsal" })).toBeVisible();
  await fillBooking(page, en);
  await expect(page.getByRole("status").filter({ hasText: "Free admission" })).toBeVisible();
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect(page.getByRole("region", { name: "You’re booked" })).toContainText("Free admission");
});

test("shows closed, sold-out and upcoming states without a form or ticket count", async ({
  page,
}) => {
  await page.goto("/events/sold-out-concert");
  await expect(page.getByRole("heading", { name: "Slutsålt" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Boka", exact: true })).toHaveCount(0);

  await page.goto("/events/paused-concert?lang=en");
  await expect(page.getByRole("heading", { name: "Booking is closed" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Reserve and pay at the door", exact: true }),
  ).toHaveCount(0);

  await page.goto("/events/upcoming-concert?lang=en");
  await expect(page.getByRole("heading", { name: "Booking opens soon" })).toBeVisible();
  await expect(page.getByText("15 January 2027")).toBeVisible();
  await expect(page.getByLabel(en.name)).toHaveCount(0);
  await expect(page.getByText(/\b(left|remaining|kvar)\b/i)).toHaveCount(0);
});

test("retries a lost response with the same key and recovers the original Booking", async ({
  page,
}) => {
  const requests = bookingRequests(page);
  let firstReference = "";
  await page.route(
    "**/api/events/lost-response-concert/bookings",
    async (route) => {
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      firstReference = (await response.json()).bookingReference;
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  await page.goto("/events/lost-response-concert?lang=en");
  await fillBooking(page, en);
  await page.getByRole("button", { name: "Reserve and pay at the door", exact: true }).click();

  await expect(page.getByRole("alert")).toContainText("couldn’t confirm");
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("couldn’t confirm");
  await expect(page.getByLabel(en.name)).toHaveValue("Ada Lovelace");
  await expect(page.getByLabel(en.name)).toHaveAttribute("readonly", "");
  const replay = page.waitForResponse((response) => response.url().endsWith("/bookings"));
  await page.getByRole("button", { name: "Try again" }).click();

  expect((await replay).status()).toBe(200);
  await expect(page.getByRole("region", { name: "You’re booked" })).toContainText(firstReference);
  expect(requests).toHaveLength(2);
  expect(requests[1]?.headers()["idempotency-key"]).toBe(requests[0]?.headers()["idempotency-key"]);
  expect(requests[1]?.postDataJSON()).toEqual(requests[0]?.postDataJSON());
});

test("requires explicit review of a changed price before a new attempt", async ({ page }) => {
  const requests = bookingRequests(page);
  await page.route("**/api/concerts/price-review-concert", async (route) => {
    const response = await route.fetch();
    const event = await response.json();
    await route.fulfill({
      response,
      json: {
        ...event,
        performances: [
          {
            ...event.performances[0],
            priceClasses: [{ ...event.performances[0].priceClasses[0], onlinePriceMinor: 10000 }],
          },
        ],
      },
    });
  });
  await page.goto("/events/price-review-concert?lang=en");
  await fillBooking(page, en);
  await expect(page.getByRole("status").filter({ hasText: "at the door" })).toContainText(
    "SEK 300",
  );
  await page.getByRole("button", { name: "Reserve and pay at the door", exact: true }).click();

  await expect(page.getByRole("alert")).toContainText("Ticket options have changed");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Reserve and pay at the door", exact: true }),
  ).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "at the door" })).toContainText(
    "SEK 375",
  );
  await expect(page.getByRole("region", { name: "You’re booked" })).toHaveCount(0);
  await page.getByRole("button", { name: "Use the new price" }).click();
  await expect(page.getByRole("status").filter({ hasText: "at the door" })).toContainText(
    "SEK 375",
  );
  await page.getByRole("button", { name: "Reserve and pay at the door", exact: true }).click();

  await expect(page.getByRole("region", { name: "You’re booked" })).toContainText("SEK 375");
  expect(requests).toHaveLength(2);
  expect(requests[1]?.postDataJSON().quote).toEqual(ordinaryQuote(3));
  expect(requests[1]?.headers()["idempotency-key"]).not.toBe(
    requests[0]?.headers()["idempotency-key"],
  );
});

test("never shrinks a Booking when capacity is insufficient", async ({ page }) => {
  await page.goto("/events/last-seats-concert?lang=en");
  await fillBooking(page, en, 5);
  await page.getByRole("button", { name: "Reserve and pay at the door", exact: true }).click();

  await expect(page.getByRole("alert")).toContainText(
    "Go back to the event and choose fewer tickets",
  );
  await page.getByRole("link", { name: "Back to the event" }).click();
  await expect(page.getByLabel(en.quantity, { exact: true })).toHaveValue("5");
  await chooseTickets(page, en);
  await expect(page.getByLabel(en.email)).toHaveValue("ada@example.com");
  await page.getByRole("button", { name: "Reserve and pay at the door", exact: true }).click();
  await expect(page.getByRole("region", { name: "You’re booked" })).toBeVisible();
});

test("books with the keyboard on a narrow screen and announces changes", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/events/accessible-concert?lang=en");
  await expect(page.getByRole("heading", { name: "Book tickets" })).toBeVisible();

  await page.getByLabel(en.quantity, { exact: true }).focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("4");
  await page.keyboard.press("Enter");

  const name = page.getByLabel(en.name);
  await name.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert").first()).toContainText("Enter your name");
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-invalid", "true");

  await page.keyboard.type("Alan Turing");
  await page.keyboard.press("Tab");
  await page.keyboard.type("alan@example.com");
  await expect(page.getByRole("status").filter({ hasText: "at the door" })).toContainText(
    "SEK 500",
  );
  await page.keyboard.press("Enter");

  const receiptHeading = page.getByRole("heading", { name: "You’re booked" });
  await expect(receiptHeading).toBeFocused();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("restores the draft after browser back and refresh", async ({ page }) => {
  const requests = bookingRequests(page);
  await page.goto("/events/spring-concert/checkout?lang=en");
  await expect(page).toHaveURL(/\/events\/spring-concert\?lang=en$/);
  await fillBooking(page, en);
  await page.goBack();
  await expect(page.getByLabel(en.quantity, { exact: true })).toHaveValue("3");
  await chooseTickets(page, en, 2);
  await page.reload();
  await expect(page.getByLabel(en.name)).toHaveValue("Ada Lovelace");
  await expect(page.getByLabel(en.email)).toHaveValue("ada@example.com");
  await expect(page.getByRole("status").filter({ hasText: "at the door" })).toContainText(
    "SEK 250",
  );
  expect(requests).toHaveLength(0);
});

async function enableTestCheckout(page: Page, slug: string) {
  await page.route(`**/api/concerts/${slug}`, async (route) => {
    const response = await route.fetch();
    const concert = await response.json();
    await route.fulfill({
      response,
      json: {
        ...concert,
        performances: concert.performances.map((show: object) => ({
          ...show,
          mollieTestCheckout: true,
        })),
      },
    });
  });
  await page.route(`**/api/events/${slug}`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), mollieTestCheckout: true },
    });
  });
}

for (const status of ["failed", "expired"] as const) {
  test(`recovers the draft after an online payment is ${status}`, async ({ page }) => {
    const slug = "spring-concert";
    const checkoutId = "81969a80-4119-400f-8000-be2ec29a4051";
    await enableTestCheckout(page, slug);
    await page.route(`**/api/events/${slug}/checkout`, (route) =>
      route.fulfill({ json: { checkoutId, checkoutUrl: null } }),
    );
    await page.route(`**/api/events/${slug}/checkout/${checkoutId}`, (route) =>
      route.fulfill({ json: { status, bookingReference: null } }),
    );
    await page.goto(`/events/${slug}?lang=en`);
    await fillBooking(page, en);
    await expect(page.getByRole("radio", { name: /Pay online/ })).toBeChecked();
    await page.getByRole("button", { name: "Continue to test checkout" }).click();
    await expect(page).toHaveURL(new RegExp(`/checkout/${checkoutId}\\?lang=en$`));
    await expect(page.getByRole("status")).toContainText("No tickets were issued.");
    await page.reload();
    await page.getByRole("link", { name: "Return to checkout" }).click();
    await expect(page).toHaveURL(/\/events\/spring-concert\/checkout\?lang=en$/);
    await expect(page.getByLabel(en.name)).toHaveValue("Ada Lovelace");
    await expect(page.getByLabel(en.email)).toHaveValue("ada@example.com");
    await expect(page.getByRole("radio", { name: /Pay online/ })).toBeChecked();
    await expect(page.getByRole("status").filter({ hasText: "test checkout" })).toContainText(
      "SEK 375",
    );
  });
}

test("defaults to test checkout and reserves a mixed selection at door prices when requested", async ({
  page,
}) => {
  await enableTestCheckout(page, "mixed-prices");
  await page.goto("/events/mixed-prices?lang=en");
  await page.getByLabel("Ordinary", { exact: true }).fill("2");
  await page.getByLabel("Student", { exact: true }).fill("1");
  await expect(page.getByText("Save SEK 25 per ticket online")).toBeVisible();
  await page.getByRole("button", { name: en.continue }).click();
  await expect(page.getByRole("radio", { name: /pay online with Mollie/i })).toBeChecked();
  await expect(
    page.getByRole("status").filter({ hasText: "SEK" }).filter({ hasText: "test checkout" }),
  ).toContainText("SEK 330");
  await expect(page.getByRole("status").filter({ hasText: "SEK" })).toContainText(
    "Save SEK 70 online on your selection",
  );

  await page.getByRole("radio", { name: "Reserve and pay at the door" }).check();
  await expect(page.getByRole("status").filter({ hasText: "SEK" })).toContainText("SEK 400");
  await page.getByLabel(en.name).fill("Ada Lind");
  await page.getByLabel(en.email).fill("ada@example.com");
  await page.getByRole("button", { name: "Reserve and pay at the door" }).click();

  const receipt = page.getByRole("region", { name: "You’re booked" });
  await expect(receipt).toContainText("2 × Ordinary");
  await expect(receipt).toContainText("1 × Student");
  await expect(receipt).toContainText("SEK 400");
});
