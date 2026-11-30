import { expect, test, type Page } from "@playwright/test";

async function selectEnglish(page: Page) {
  await page.getByRole("combobox").selectOption("en-IN");
}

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
  await expect(page.getByLabel("Type your entry")).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Welcome to Sakshi" })).toBeVisible();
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
