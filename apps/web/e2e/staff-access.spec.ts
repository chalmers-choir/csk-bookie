import { expect, test, type Browser, type Page } from "@playwright/test";

const eventTitle = "Choral evening from the test database";
const codePattern = /^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){3}$/;

async function signInAsFixture(page: Page, role: "Organizer" | "Door Staff") {
  await page.goto("/staff");
  await page.getByRole("button", { name: `Sign in as ${role}` }).click();
  await expect(
    page.getByRole("heading", { name: role === "Organizer" ? "Events" : "Door", exact: true }),
  ).toBeVisible();
}

async function signInWithCode(page: Page, code: string) {
  await page.getByLabel("Sign-in code").fill(code);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/**
 * Opens the Event's Door volunteers tab and returns the Event's staff path. Fixture Events share
 * a title and the staff list doesn't show slugs, so the Event is found by slug through the API.
 */
async function openVolunteerAccess(page: Page, slug: string) {
  const response = await page.request.get("/api/staff/events");
  const events = (await response.json()) as { id: string; slug: string }[];
  const event = events.find((candidate) => candidate.slug === slug);
  expect(event, `staff Event ${slug}`).toBeDefined();
  await page.goto(`/staff/events/${event!.id}`);
  await page.getByRole("link", { name: "Door volunteers" }).click();
  await expect(page.getByRole("button", { name: "Add a volunteer" })).toBeVisible();
  return new URL(page.url()).pathname.replace(/\/volunteers$/, "");
}

/** The door list of the Event's first Performance. */
async function doorListPath(page: Page, slug: string) {
  const response = await page.request.get(`/api/events/${slug}`);
  const { performances } = (await response.json()) as { performances: { id: string }[] };
  return `/staff/performances/${performances[0]!.id}/bookings`;
}

async function issueCode(page: Page, displayName: string) {
  await page.getByRole("button", { name: "Add a volunteer" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Add a volunteer" });
  await dialog.getByLabel("Volunteer name").fill(displayName);
  await dialog.getByRole("button", { name: "Create sign-in code" }).click();
  const issued = page.getByRole("region", { name: `Sign-in code for ${displayName}` });
  await expect(issued).toBeVisible();
  const code = (await issued.getByTestId("sign-in-code").textContent()) ?? "";
  expect(code).toMatch(codePattern);
  return { issued, code };
}

async function newPage(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({ baseURL });
  return context.newPage();
}

const sessionEnded = "Your staff session has ended";
const codeRejected = "That code isn’t valid";

test("an ordinary member is told that Bookie needs Organizer access", async ({ page }) => {
  await page.goto("/staff");
  await page.getByRole("button", { name: "Sign in as ordinary member" }).click();
  await expect(page.getByText("Organizer access required")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Staff sign-in" })).toBeVisible();
});

test("Organizer issues a named code and the volunteer signs in to that Event only", async ({
  page,
}) => {
  await signInAsFixture(page, "Organizer");
  const otherDoorList = await doorListPath(page, "lost-response-concert");
  const eventPath = await openVolunteerAccess(page, "spring-concert");
  await expect(page.getByRole("heading", { name: eventTitle, level: 1 })).toBeVisible();

  const { issued, code } = await issueCode(page, "Alex Volunteer");
  await expect(
    issued.getByText("Valid until 13 Feb 2027, 01:00. Bookie won’t show it again.", {
      exact: true,
    }),
  ).toBeVisible();
  const grant = page.getByRole("row").filter({ hasText: "Alex Volunteer" });
  await expect(grant).toContainText("Active");
  await expect(grant.getByRole("cell", { name: "Alex Volunteer", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Works until" })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("row").filter({ hasText: "Alex Volunteer" })).toBeVisible();
  await expect(page.getByText(code)).toHaveCount(0);

  await page.getByRole("button", { name: "Sign out" }).click();
  await signInWithCode(page, code.toLowerCase().replaceAll("-", " "));
  await expect(page.getByRole("heading", { name: "Find Booking" })).toBeVisible();
  await expect(page.getByText(eventTitle)).toBeVisible();
  await expect(page.getByRole("link", { name: "Door volunteers" })).toHaveCount(0);

  await page.goto(`${eventPath}/volunteers`);
  await expect(page.getByRole("heading", { name: "Organizer access required" })).toBeVisible();

  await page.goto(otherDoorList);
  await expect(page.getByRole("heading", { name: "No access to this performance" })).toBeVisible();
  await page.getByRole("link", { name: "Go to staff home" }).click();
  await expect(page.getByRole("heading", { name: "Door", exact: true })).toBeVisible();
});

test("the seeded Door Staff identity reaches only its fixture Event", async ({ page }) => {
  await signInAsFixture(page, "Door Staff");
  await expect(page.getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Door volunteers" })).toHaveCount(0);
  await expect(page.getByRole("banner")).toContainText("Door Staff");
});

test("rejects an unknown code with a recovery prompt", async ({ page }) => {
  await page.goto("/staff");
  await signInWithCode(page, "AAAA-BBBB-CCCC-DDDD");
  await expect(page.getByRole("alert")).toContainText(codeRejected);
  await expect(page.getByRole("heading", { name: "Staff sign-in" })).toBeVisible();
});

test("a sign-in on another client ends the earlier session and clears its Events", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsFixture(page, "Organizer");
  await openVolunteerAccess(page, "accessible-concert");
  const { code } = await issueCode(page, "Robin Replaced");

  const first = await newPage(browser, baseURL);
  await first.goto("/staff");
  await signInWithCode(first, code);
  await expect(first.getByRole("heading", { name: "Find Booking" })).toBeVisible();
  await expect(first.getByText(eventTitle)).toBeVisible();

  const second = await newPage(browser, baseURL);
  await second.goto("/staff");
  await signInWithCode(second, code);
  await expect(second.getByRole("heading", { name: "Find Booking" })).toBeVisible();
  await expect(second.getByText(eventTitle)).toBeVisible();

  await first.getByRole("link", { name: "CSK Staff" }).click();
  await expect(first.getByRole("alert")).toContainText(sessionEnded);
  await expect(first.getByRole("heading", { name: "Staff sign-in" })).toBeVisible();
  await expect(first.getByText(eventTitle)).toHaveCount(0);

  await signInWithCode(first, code);
  await expect(first.getByRole("heading", { name: "Find Booking" })).toBeVisible();
  await expect(first.getByText(eventTitle)).toBeVisible();
  await expect(first.getByRole("alert")).toHaveCount(0);
});

test("rotating a code signs the volunteer out and only the new code works", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsFixture(page, "Organizer");
  await openVolunteerAccess(page, "price-review-concert");
  const { code: oldCode } = await issueCode(page, "Sam Rotated");

  const volunteer = await newPage(browser, baseURL);
  await volunteer.goto("/staff");
  await signInWithCode(volunteer, oldCode);
  await expect(volunteer.getByRole("heading", { name: "Find Booking" })).toBeVisible();
  await expect(volunteer.getByText(eventTitle)).toBeVisible();

  await page.getByRole("button", { name: "Replace code for Sam Rotated" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("signed out");
  await dialog.getByRole("button", { name: "Replace code" }).click();
  const rotated = page.getByRole("region", { name: "Sign-in code for Sam Rotated" });
  await expect(rotated.getByTestId("sign-in-code")).not.toHaveText(oldCode);
  const newCode = (await rotated.getByTestId("sign-in-code").textContent()) ?? "";
  expect(newCode).toMatch(codePattern);
  expect(newCode).not.toBe(oldCode);
  await expect(rotated).toContainText(/13 Feb 2027, 01:00/);

  await volunteer.getByRole("link", { name: "CSK Staff" }).click();
  await expect(volunteer.getByRole("alert")).toContainText(sessionEnded);
  await signInWithCode(volunteer, oldCode);
  await expect(volunteer.getByRole("alert")).toContainText(codeRejected);
  await signInWithCode(volunteer, newCode);
  await expect(volunteer.getByRole("heading", { name: "Find Booking" })).toBeVisible();
  await expect(volunteer.getByText(eventTitle)).toBeVisible();
});

test("revoking a grant ends the volunteer's open session and rejects the code", async ({
  page,
  browser,
  baseURL,
}) => {
  await signInAsFixture(page, "Organizer");
  await openVolunteerAccess(page, "upcoming-concert");
  const { code } = await issueCode(page, "Kim Revoked");

  const volunteer = await newPage(browser, baseURL);
  await volunteer.goto("/staff");
  await signInWithCode(volunteer, code);
  await expect(volunteer.getByRole("heading", { name: "Find Booking" })).toBeVisible();

  await page.bringToFront();
  await page.getByRole("button", { name: "Remove access for Kim Revoked" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove access" }).click();
  const grant = page.getByRole("row").filter({ hasText: "Kim Revoked" });
  await expect(grant).toContainText("Removed");
  await expect(grant.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("region", { name: /Sign-in code for/ })).toHaveCount(0);

  await volunteer.getByRole("link", { name: "CSK Staff" }).click();
  await expect(volunteer.getByRole("alert")).toContainText(sessionEnded);
  await signInWithCode(volunteer, code);
  await expect(volunteer.getByRole("alert")).toContainText(codeRejected);
});

test("staff can read release notes once and revisit the history", async ({ page }) => {
  await page.goto("/changelog");
  await expect(page).toHaveURL(/\/staff$/);
  const signIn = await page.request.post("/api/staff/dev/sign-in", {
    data: { role: "door", transport: "cookie" },
    headers: { Origin: new URL(page.url()).origin },
  });
  expect(signIn.ok()).toBe(true);
  await page.reload();
  const dismiss = page.getByRole("button", { name: "Dismiss release summary" });
  await expect(dismiss).toBeVisible();
  await page.getByRole("button", { name: /What’s new in Bookie/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Svenska").click();
  await expect(page.getByRole("dialog", { name: "Nytt i Bookie" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.reload();
  await page.getByRole("link", { name: "Changelog" }).waitFor();
  await expect(dismiss).toHaveCount(0);
  await page.getByRole("link", { name: "Changelog" }).click();
  await page.reload();
  await expect(page.getByRole("heading", { name: /v0\.0\.6/ })).toBeVisible();
  await expect(page.getByText("Organizers only")).toHaveCount(0);
});
