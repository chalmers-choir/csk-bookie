import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });

test("the save bar and header stay clear of an iPhone's home indicator and status bar", async ({
  page,
}) => {
  const insets = { top: 59, bottom: 34 };
  const devtools = await page.context().newCDPSession(page);
  await devtools.send("Emulation.setSafeAreaInsetsOverride", { insets });
  await page.goto("/staff");
  await page.getByRole("button", { name: "Sign in as Organizer" }).click();
  await page.getByRole("link", { name: "New Event" }).click();

  // Chromium applies the insets either way, but iOS reports 0 without this.
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    "content",
    /viewport-fit=cover/,
  );

  const save = await page.getByRole("button", { name: "Create Event" }).boundingBox();
  expect(save!.y + save!.height).toBeLessThanOrEqual(852 - insets.bottom);

  // Also after scrolling, when the header sticks.
  await page.evaluate(() => scrollTo(0, 400));
  const header = await page.getByRole("banner").boundingBox();
  expect(header!.y).toBe(insets.top);
});
