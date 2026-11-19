import { expect, test } from "@playwright/test";
import { createClient } from "../src/api/generated/client";
import { signInLocalStaff } from "../src/api/generated/sdk.gen";

test("the generated staff client signs in through the same-origin API", async ({
  page,
  baseURL,
}) => {
  const client = createClient({
    baseUrl: baseURL,
    fetch: async (input, init) => {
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
    },
  });
  const result = await signInLocalStaff({
    client,
    body: { role: "organizer", transport: "cookie" },
  });
  expect(result.data).toEqual({ role: "organizer" });

  await page.goto("/staff");
  await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Organizer");
});
