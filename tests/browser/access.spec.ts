import { expect, test, type Page } from "@playwright/test";

async function selectEnglish(page: Page) {
  await page.getByRole("combobox").selectOption("en-IN");
}

test("settings closes through its arrow, gear, return action and browser history", async ({ page }) => {
  await page.goto("/");
  await selectEnglish(page);
  await page.getByRole("button", { name: "Continue as Guest" }).click();
  await page.getByRole("button", { name: "Open demo notebook" }).click();
  const gear = page.getByRole("button", { name: "Settings", exact: true });
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("button", { name: "Ledger", exact: true }).click();
  const search = page.getByRole("textbox", { name: "Search employers" });
  await search.fill("Lakshmi");
  await gear.click();
  await expect(page).toHaveURL(/\/app\/settings$/);
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeFocused();
  await expect(gear).toHaveAttribute("aria-expanded", "true");
  await expect(nav).toHaveCount(0);
  await page.getByText("Help and support", { exact: true }).click();
  await expect(page.getByText(/Check the name, amount and date/i)).toBeVisible();
  await page.getByText("About Sakshi", { exact: true }).click();
  await expect(page.getByText(/Records live only on this device/i)).toBeVisible();
  const historyLength = await page.evaluate(() => history.length);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(nav.getByRole("button", { name: "Ledger" })).toHaveAttribute("aria-current", "page");
  await expect(search).toHaveValue("Lakshmi");
  await expect(gear).toBeFocused();
  await gear.click();
  expect(await page.evaluate(() => history.length)).toBe(historyLength);
  await gear.click();
  await expect(search).toBeVisible();

  await nav.getByRole("button", { name: "Statement", exact: true }).click();
  const employer = page.getByLabel("Employer", { exact: true });
  await employer.selectOption({ label: "Lakshmi" });
  await gear.click();
  await page.getByRole("button", { name: "Back to Statement", exact: true }).click();
  await expect(employer.locator("option:checked")).toHaveText("Lakshmi");
  await page.getByRole("button", { name: "Preview statement", exact: true }).click();
  await expect(page.locator("#statement-print")).toBeFocused();
  await gear.click();
  await page.goBack();
  await expect(nav.getByRole("button", { name: "Statement" })).toHaveAttribute("aria-current", "page");
  await page.goForward();
  await expect(gear).toHaveAttribute("aria-expanded", "true");
  await page.reload();
  await page.getByRole("button", { name: "Back to Statement", exact: true }).click();
  await expect(nav.getByRole("button", { name: "Statement" })).toHaveAttribute("aria-current", "page");
});

test("welcome and notebook surfaces stay within the viewport across phone and tablet widths", async ({ page }) => {
  const widths = [320, 360, 375, 390, 414, 768, 1280];
  async function checkWidths() {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => {
        const main = document.querySelector("main")!;
        return document.documentElement.scrollWidth <= innerWidth && main.scrollWidth <= main.clientWidth;
      })).toBe(true);
    }
  }
  await page.goto("/");
  await selectEnglish(page);
  await checkWidths();
  await page.getByRole("button", { name: "Continue as Guest" }).click();
  await checkWidths();
  await page.getByRole("button", { name: "Open demo notebook" }).click();
  await expect(page.getByRole("button", { name: "Tap and speak" })).toBeVisible();
  await checkWidths();
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await checkWidths();
  await page.getByRole("button", { name: "Statement", exact: true }).click();
  await expect(page.locator("#statement-print")).toBeVisible();
  await checkWidths();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByLabel("Language", { exact: true })).toBeVisible();
  await checkWidths();
});

test("mobile examples preview their text and the ledger links to the employer's statement", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto("/");
  await selectEnglish(page);
  await page.getByRole("button", { name: "Continue as Guest" }).click();
  await page.getByRole("button", { name: "Open demo notebook" }).click();
  const composer = page.getByLabel("Type your entry");
  await expect(page.getByRole("button", { name: "Tap and speak", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Record work" })).toBeHidden();
  await page.getByText("Try an example", { exact: true }).click();
  for (const [name, message] of [
    ["Record work", "I worked for Lakshmi and earned 500 rupees"],
    ["Record payment", "Lakshmi paid me 200 rupees"],
    ["Ask balance", "How much does Lakshmi owe me?"],
    ["Ask for statement", "Show me a statement for Lakshmi"],
  ]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(composer).toHaveValue(message);
    await expect(page.getByRole("log")).toBeHidden();
  }
  await expect(page.locator(".conversation-totals .balance-display")).toHaveText("₹500");

  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await page.getByText("Filter dates", { exact: true }).click();
  await page.getByRole("button", { name: "1 week", exact: true }).click();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByLabel("From", { exact: true })).toBeHidden();
  await page.locator(".ledger-card button").click();
  await page.getByRole("button", { name: "View statement", exact: true }).click();
  const statement = page.locator("#statement-print");
  await expect(statement).toContainText("Lakshmi");
  await expect(statement.locator(".statement-totals")).toContainText("₹500");
  await expect(statement.locator(".statement-mobile")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("keyless guest can use sample ledger and preview a labelled statement", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "te-IN");
  await selectEnglish(page);
  await expect(page.getByRole("button", { name: "Continue with mobile number" })).toBeDisabled();
  await page.getByRole("link", { name: "Privacy Policy" }).click();
  await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
  await page.getByRole("link", { name: "Back to welcome" }).click();
  await page.getByRole("button", { name: "Continue as Guest" }).click();
  await page.getByLabel("Your name (optional)").fill("Rani");
  await page.getByRole("button", { name: "Open demo notebook" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText(/Guest mode · Sample records/)).toBeVisible();
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await expect(page.locator(".ledger-card").filter({ hasText: "Lakshmi" })).toBeVisible();
  await page.getByRole("button", { name: "Statement", exact: true }).click();
  await expect(page.getByText("Sample statement · For practice only")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save PDF" })).toBeDisabled();
  await expect(page.getByText("Rani").filter({ visible: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "en-IN");
  await expect(page.getByText(/Guest mode · Sample records/)).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByLabel("Your name on statements", { exact: true })).toHaveValue("Rani");
});

test("OTP checks format, handles failure, resumes on refresh and opens a separate notebook", async ({ page }) => {
  const account = { id: "b".repeat(64), expiresAt: Date.now() + 60_000 };
  let active: typeof account | null = null;
  let challenge: { phone: string; expiresAt: number; resendAt: number } | null = null;
  await page.route("**/api/auth/**", async (route) => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname;
    if (endpoint.endsWith("/session")) {
      if (request.method() === "DELETE") {
        active = null;
        return route.fulfill({ status: 204 });
      }
      return route.fulfill({ json: { mode: "sms", account: active, challenge } });
    }
    if (endpoint.endsWith("/challenge")) {
      challenge = {
        phone: "+91" + request.postDataJSON().phone,
        expiresAt: Date.now() + 5 * 60_000,
        resendAt: Date.now() + 60_000,
      };
      return route.fulfill({ status: 202, json: { mode: "sms", ...challenge } });
    }
    if (request.postDataJSON().code !== "138642")
      return route.fulfill({ status: 400, json: { error: "invalid_code" } });
    active = account;
    challenge = null;
    return route.fulfill({ json: { account: active } });
  });
  await page.goto("/");
  await selectEnglish(page);
  const mobile = page.getByLabel("Mobile number", { exact: true });
  const next = page.getByRole("button", { name: "Continue with mobile number" });
  await mobile.fill("123");
  await next.click();
  await expect(page.getByRole("alert")).toContainText("Enter a valid 10-digit");
  await mobile.fill("9876543210");
  await next.click();
  await expect(page).toHaveURL(/\/otp$/);
  await expect(page.getByText("+91 9876543210")).toBeVisible();
  await expect(page.getByRole("button", { name: "Resend OTP" })).toBeDisabled();
  await page.reload();
  const code = page.getByLabel("Six-digit code");
  const verify = page.getByRole("button", { name: "Verify and Continue" });
  await code.fill("123456");
  await verify.click();
  await expect(page.getByRole("alert")).toContainText("didn’t match");
  await code.fill("138642");
  await verify.click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByLabel("Type your entry")).toBeVisible();
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await expect(page.locator(".ledger-card")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Ledger", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".ledger-screen")).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Your work. Your record. Your proof." })).toBeVisible();
  await page.goto("/app");
  await expect(page).toHaveURL(/\/$/);
});

test("welcome artwork and controls fit both phone and desktop", async ({ page }) => {
  await page.goto("/");
  for (const viewport of [{ width: 320, height: 650 }, { width: 1280, height: 850 }]) {
    await page.setViewportSize(viewport);
    await expect(page.locator(".access-hero img")).toHaveJSProperty("complete", true);
    expect(await page.locator(".access-hero img").evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    await expect(page.locator("#mobile-number")).toBeVisible();
  }
});
