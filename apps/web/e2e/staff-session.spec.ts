import { expect, test } from "@playwright/test";
import { createClient } from "../src/api/generated/client";
import { signInLocalStaff } from "../src/api/generated/sdk.gen";

test("an Organizer signs in through the same-origin API and can sign out without restarting Hub", async ({
  page,
  baseURL,
}) => {
  const client = createClient({
    baseUrl: baseURL,
    fetch: (async (input, init) => {
      const request = new Request(input, init);
      const response = await page.request.fetch(request.url, {
        method: request.method,
        headers: Object.fromEntries(request.headers),
        data: await request.text(),
      });
      return new Response(await response.text(), {
        status: response.status(),
        headers: response.headers(),
      });
    }) as typeof fetch,
  });
  const result = await signInLocalStaff({
    client,
    body: { role: "organizer", transport: "cookie" },
  });
  expect(result.data).toEqual({ role: "organizer" });

  await page.goto("/staff");
  await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Organizer");

  await page.route("**/api/staff/hub", (route) => route.fulfill({ json: { enabled: true } }));
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/hub=manual/);
  await expect(page.getByRole("button", { name: "Sign in with CSK Hub" })).toBeVisible();
});

test("a denied Hub sign-in returns to the staff screen with volunteer sign-in available", async ({
  page,
}) => {
  await page.route("**/api/staff/hub", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route(
    (url) => url.pathname === "/api/staff/hub/sign-in",
    async (route) => {
      expect(new URL(route.request().url()).searchParams.get("prompt")).toBe("none");
      expect(route.request().method()).toBe("GET");
      expect(route.request().isNavigationRequest()).toBe(true);
      await route.fulfill({ status: 303, headers: { location: "/staff?hub=denied" } });
    },
  );

  await page.goto("/staff");
  await expect(page.getByText("Organizer access required")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Sign-in code" })).toBeVisible();
});

test("Hub interaction leaves both sign-in options available", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/staff/hub", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route(
    (url) => url.pathname === "/api/staff/hub/sign-in",
    async (route) => {
      attempts++;
      await route.fulfill({ status: 303, headers: { location: "/staff?hub=manual" } });
    },
  );

  await page.goto("/staff");
  await expect(page).toHaveURL(/hub=manual/);
  await expect(page.getByRole("textbox", { name: "Sign-in code" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in with CSK Hub" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign in with CSK Hub" })).toBeVisible();
  expect(attempts).toBe(1);
});
