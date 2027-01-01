import { expect, test } from "@playwright/test";

test("public browser exception reaches the server without cookies or private details", async ({
  page,
}) => {
  await page.goto("/staff");
  await expect(page.getByRole("heading", { name: "Staff sign-in" })).toBeVisible();
  const report = page.waitForResponse((response) => response.url().endsWith("/api/browser-errors"));
  await page.evaluate(() => {
    setTimeout(() => {
      throw new TypeError("private example: not a payload field");
    }, 0);
  });
  const response = await report;
  expect(response.status()).toBe(204);
  const request = response.request();
  expect(request.postDataJSON().kind).toBe("TypeError");
  expect(
    Object.keys(request.postDataJSON()).every((key) =>
      ["kind", "asset", "line", "column"].includes(key),
    ),
  ).toBe(true);
  expect(request.postData()).not.toContain("private example");
  expect((await request.allHeaders()).cookie).toBeUndefined();
});

test("unexpected route rendering errors use the same sanitized reporter", async ({ page }) => {
  await page.route("**/api/events", (route) => route.fulfill({ json: [null] }));
  const report = page.waitForResponse((response) => response.url().endsWith("/api/browser-errors"));
  await page.goto("/");
  const response = await report;
  expect(response.status()).toBe(204);
  expect(response.request().postDataJSON().kind).toBe("TypeError");
  expect((await response.request().allHeaders()).cookie).toBeUndefined();
});

test("ordinary staff API failures stay in the access screen without telemetry", async ({
  page,
}) => {
  let reports = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/browser-errors")) reports++;
  });
  await page.route("**/api/staff/session", (route) =>
    route.fulfill({ status: 503, json: { code: "INTERNAL_ERROR" } }),
  );
  await page.goto("/staff");
  await expect(page.getByRole("heading", { name: "Couldn’t check staff access" })).toBeVisible();
  expect(reports).toBe(0);
});
