import { expect, test } from "@playwright/test";

test("lists published events on the front page and opens the selected performance", async ({
  page,
}) => {
  await page.goto("/");
  const header = page.getByRole("banner");
  await expect(header.getByRole("link", { name: "Staff", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Körsång live" })).toBeVisible();
  await page.getByRole("link", { name: "Se konserter", exact: true }).click();
  await expect(page).toHaveURL(/\/#concerts$/);
  await expect(page.getByRole("heading", { name: "Evenemang", exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Choral evening from the test database/ }).first(),
  ).toBeVisible();
  await header.getByRole("link", { name: "In English" }).click();
  await expect(page).toHaveURL(/\/\?lang=en#concerts$/);
  await expect(page.getByRole("heading", { name: "Events", exact: true })).toBeVisible();
  await page.getByRole("link", { name: /Door rehearsal concert/ }).click();
  await expect(page).toHaveURL(/\/events\/door-concert\?lang=en$/);
  await expect(page.getByRole("heading", { name: "Door rehearsal concert" })).toBeVisible();
  await header.getByRole("link", { name: "På svenska" }).click();
  await expect(page).toHaveURL(/\/events\/door-concert$/);
});

test("renders the event returned by the seeded API through the web origin", async ({ page }) => {
  const apiResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/events/test-choral-evening"),
  );
  await page.goto("/events/test-choral-evening");
  const response = await apiResponse;
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.title).toBe("Choral evening from the test database");
  await expect(page.getByRole("heading", { name: body.title })).toBeVisible();
  await expect(page.getByText("Test Concert Hall")).toBeVisible();
});

test("shows the missing event state for a real API 404", async ({ page }) => {
  await page.goto("/events/absent-event");
  await expect(
    page.getByRole("heading", { name: "Evenemanget är inte tillgängligt" }),
  ).toBeVisible();
});

test("shows loading and lets the guest retry after a failed request", async ({ page }) => {
  let releaseRequest: () => void = () => {};
  const waitForLoading = new Promise<void>((resolve) => {
    releaseRequest = resolve;
  });
  await page.route(
    "**/api/events/test-choral-evening",
    async (route) => {
      await waitForLoading;
      await route.abort("failed");
    },
    { times: 1 },
  );
  await page.goto("/events/test-choral-evening");
  try {
    await expect(page.getByRole("status")).toHaveText("Laddar evenemang…");
  } finally {
    releaseRequest();
  }
  await expect(
    page.getByRole("heading", { name: "Det gick inte att ladda evenemanget" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Försök igen" }).click();
  await expect(
    page.getByRole("heading", { name: "Choral evening from the test database" }),
  ).toBeVisible();
});

test("redirects unauthenticated staff navigation to staff access", async ({ page }) => {
  await page.goto("/staff/performances/00000000-0000-4000-8000-000000000000/bookings");
  await expect(page).toHaveURL(/\/staff\/?$/);
  await expect(page.getByRole("heading", { name: "Staff sign-in" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("follows a published Event link with JavaScript disabled", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto("/");
    await page.getByRole("link", { name: "Choral evening from the test database" }).first().click();
    await expect(
      page.getByRole("heading", { name: "Choral evening from the test database" }),
    ).toBeVisible();
    await expect(page.getByText("Test Concert Hall", { exact: false })).toBeVisible();
  } finally {
    await context.close();
  }
});
