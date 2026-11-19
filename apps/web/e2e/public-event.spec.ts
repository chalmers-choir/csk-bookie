import { expect, test } from "@playwright/test";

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
  await page.goto("/staff/events/example/check-in");
  await expect(page).toHaveURL(/\/staff\/?$/);
  await expect(page.getByRole("heading", { name: "Staff sign-in" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});
