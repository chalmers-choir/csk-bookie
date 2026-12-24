import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

test("staff pages start in Swedish and remember a switch to English", async ({ page }) => {
  await page.goto("/staff");
  await expect(page.locator("html")).toHaveAttribute("lang", "sv");
  await page.getByRole("button", { name: "Logga in som arrangör" }).click();
  await expect(page.getByRole("heading", { name: "Evenemang", exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Nytt evenemang" }).click();
  await page.getByRole("button", { name: "Skapa evenemang" }).click();
  await expect(page.getByText(/Använd små bokstäver/)).toBeVisible();

  await page.getByRole("button", { name: "In English" }).click();
  await expect(page.getByRole("heading", { name: "New Event" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.reload();
  await expect(page.getByRole("button", { name: "Create Event" })).toBeVisible();

  // Guests get the language of the link, whatever staff picked in the same browser.
  await page.getByRole("link", { name: "Public site" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "sv");
});
