import { test, expect, type Page } from "@playwright/test";

const voiceReady = { voice: { textReady: true, speechReady: true, providersConfigured: { tts: true } } };
const settings = (page: Page) => page.getByRole("button", { name: "Settings", exact: true });

async function home(page: Page) {
  if (await settings(page).getAttribute("aria-expanded") === "true") await settings(page).click();
  await page.getByRole("button", { name: "Home", exact: true }).click();
}

async function english(page: Page) {
  await page.addInitScript(() => {
    sessionStorage.setItem("sakshi.notebook", "legacy");
    if (!localStorage.getItem("sakshi.lang"))
      localStorage.setItem("sakshi.lang", "en-IN");
    // Silence test speech and make playback deterministic. This is not an audio test.
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        cancel() {},
        getVoices: () => [],
        speak(u: SpeechSynthesisUtterance) {
          queueMicrotask(() => {
            u.onstart?.(new Event("start") as SpeechSynthesisEvent);
            u.onend?.(new Event("end") as SpeechSynthesisEvent);
          });
        },
      },
    });
  });
  await page.goto("/app");
  await expect(page.getByLabel("Type your entry")).toBeVisible();
}
async function command(page: Page, text: string) {
  if (!(await page.getByLabel("Type your entry").isVisible()))
    await home(page);
  await page.getByLabel("Type your entry").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}
async function addWork(page: Page) {
  await command(page, "Sharma ji five hundred fifty ka kaam kiya");
  await expect(page.getByRole("button", { name: "Yes, save" })).toBeVisible();
  await page.getByRole("button", { name: "Yes, save" }).click();
  await expect(page.locator(".balance-display")).toHaveText("₹550");
}

test("worker records compound amount, rejects invalid correction, pays, reloads and shares a consistent statement", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await english(page);
  await addWork(page);
  await command(page, "Sharma ji 600 ka kaam kiya");
  await command(page, "minus 700");
  await expect(page.getByRole("button", { name: "Yes, save" })).toHaveCount(0);
  await command(page, "yes");
  await expect(page.locator(".balance-display")).toHaveText("₹550");
  await command(page, "cancel");
  await command(page, "Sharma ji 200 mile");
  await page.getByRole("button", { name: "Yes, save" }).click();
  await expect(page.locator(".balance-display")).toHaveText("₹350");
  await page.reload();
  await expect(page.locator(".balance-display")).toHaveText("₹350");
  await page.screenshot({
    path: "test-results/speak-phone.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await expect(page.locator(".ledger-card")).toContainText("₹350Pending");
  await page.screenshot({
    path: "test-results/ledger-phone.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Statement", exact: true }).click();
  const statement = page.locator("#statement-print");
  await expect(statement).toContainText("₹550");
  await expect(statement).toContainText("₹200");
  await expect(statement).toContainText("₹350 Pending");
  await expect(statement).toContainText("Worker-Maintained Record");
  await expect(page.locator("html")).toHaveAttribute("lang", "en-IN");
  await page.screenshot({
    path: "test-results/statement-phone.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test("saving preserves the conversation and pending balance; clearing chat preserves the ledger", async ({ page }) => {
  await english(page);
  await addWork(page);
  const chat = page.locator(".chat-line");
  await expect(page.locator(".chat-line.user").first()).toContainText("Sharma ji five hundred fifty ka kaam kiya");
  await expect(page.locator(".chat-line.assistant").last()).toContainText("Saved");
  await expect(page.locator(".chat-line.assistant").last()).toContainText("550 is still pending");
  await command(page, "Sharma ji 200 mile");
  await command(page, "yes");
  await expect(page.locator(".chat-line.user")).toHaveCount(4);
  await expect(page.locator(".chat-line.user").nth(2)).toContainText("Sharma ji 200 mile");
  await expect(page.locator(".chat-line.user").last().locator("p")).toHaveText("yes");
  await expect(page.locator(".chat-line.assistant").last()).toContainText("350 is still pending");
  await expect(page.locator(".chat-line.assistant").filter({ hasText: "550 is still pending" })).toHaveCount(1);
  await page.screenshot({ path: "test-results/chat-saved-history.png", fullPage: true });
  await command(page, "Sharma ji 200 mile");
  await command(page, "cancel");
  await expect(page.locator(".chat-line.user")).toHaveCount(6);
  await expect(chat.last()).toContainText("Cancelled");
  await page.getByRole("button", { name: "Clear chat", exact: true }).click();
  await expect(chat).toHaveCount(0);
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await expect(page.locator(".ledger-card")).toContainText("350");
  await page.getByRole("button", { name: "Statement", exact: true }).click();
  await expect(page.locator("#statement-print")).toContainText("550");
});

test("two real tabs refresh after a write and practice remains isolated", async ({
  page,
  context,
}) => {
  await english(page);
  const second = await context.newPage();
  await english(second);
  await expect(second.locator(".balance-display")).toHaveText("₹0");
  await addWork(page);
  await expect(second.locator(".balance-display")).toHaveText("₹550");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page
    .getByRole("button", { name: "Try practice mode", exact: true })
    .click();
  await expect(page.locator(".balance-display")).toHaveText("₹0");
  await page
    .getByRole("button", { name: "Exit practice", exact: true })
    .click();
  await expect(page.locator(".balance-display")).toHaveText("₹550");
});

test("selected language persists and consent traps focus then restores it", async ({
  page,
}) => {
  await english(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Language", { exact: true }).selectOption("hi-IN");
  await page.getByRole("button", { name: "वापस", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "hi-IN");
  await page.getByRole("button", { name: "दबाकर बोलें", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "माइक्रोफ़ोन इस्तेमाल करें?" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "अभी नहीं" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "अनुमति दें" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "दबाकर बोलें", exact: true }),
  ).toBeFocused();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "hi-IN");
  await page.screenshot({
    path: "test-results/speak-hindi.png",
    fullPage: true,
  });
});

test("small phones, landscape and large text keep content inside the viewport", async ({
  page,
}) => {
  await english(page);
  for (const size of [
    { width: 360, height: 740 },
    { width: 320, height: 568 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(size);
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    await page
      .getByRole("button", { name: "Tap and speak", exact: true })
      .scrollIntoViewIfNeeded();
    await expect(
      page.getByRole("button", { name: "Tap and speak", exact: true }),
    ).toBeInViewport();
  }
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await page.screenshot({
    path: "test-results/speak-large-text.png",
    fullPage: true,
  });
});

test("offline reload keeps the notebook available after shell installation", async ({
  page,
  context,
}) => {
  await english(page);
  await addWork(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".balance-display")).toHaveText("₹550");
  await expect(
    page.getByText("You’re offline.", { exact: false }),
  ).toBeVisible();
  await command(page, "Sharma ji 100 mile");
  await page.getByRole("button", { name: "Yes, save" }).click();
  await expect(page.locator(".balance-display")).toHaveText("₹450");
  await context.setOffline(false);
});

test("simultaneous confirmations across tabs prompt for duplicates before a second write", async ({
  page,
  context,
}) => {
  await english(page);
  await addWork(page);
  const second = await context.newPage();
  await english(second);
  await expect(second.getByLabel("Type your entry")).toBeVisible();
  await command(page, "Sharma ji 600 ka kaam kiya");
  await command(second, "Sharma ji 600 ka kaam kiya");
  await command(page, "yes");
  await command(second, "yes");
  await command(page, "another");
  await command(second, "another");
  await Promise.all([
    page.getByRole("button", { name: "Yes, save" }).click(),
    second.getByRole("button", { name: "Yes, save" }).click(),
  ]);
  await expect(page.locator(".balance-display")).toHaveText("₹1,150");
  await expect(second.locator(".balance-display")).toHaveText("₹1,150");
  const rows = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const request = indexedDB.open("sakshi", 1);
        request.onsuccess = () => {
          const db = request.result;
          const query = db
            .transaction("transactions")
            .objectStore("transactions")
            .count();
          query.onsuccess = () => {
            resolve(query.result);
            db.close();
          };
          query.onerror = () => reject(query.error);
        };
      }),
  );
  expect(rows).toBe(2);
});

test("denied microphone recovers to typing without starting another recognition provider", async ({
  page,
}) => {
  await page.addInitScript(() => {
    class DeniedRecognition {
      onerror?: (event: { error: string }) => void;
      start() {
        queueMicrotask(() => this.onerror?.({ error: "not-allowed" }));
      }
      abort() {}
      stop() {}
    }
    Object.defineProperty(window, "SpeechRecognition", {
      value: DeniedRecognition,
    });
  });
  await english(page);
  if (
    !(await page
      .getByRole("button", { name: "Tap and speak", exact: true })
      .isVisible())
  )
    await home(page);
  await page
    .getByRole("button", { name: "Tap and speak", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Allow", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("permission denied");
  await command(page, "Sharma ji 500 ka kaam kiya");
  await expect(page.locator(".chat-line.assistant").last()).toBeVisible();
});

test("Telugu labels fit and statement print output uses the same localized data", async ({
  page,
}) => {
  await english(page);
  await addWork(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Language", { exact: true }).selectOption("te-IN");
  await page.getByRole("button", { name: "వెనక్కి", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "te-IN");
  await expect(page.getByText("రావాల్సిన మొత్తం")).toBeVisible();
  await page.screenshot({
    path: "test-results/speak-telugu.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "వివరాలు", exact: true }).click();
  await expect(page.locator("#statement-print")).toContainText("ప్రారంభ బాకీ");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".statement-mobile")).toBeHidden();
  await expect(page.locator(".statement-desktop")).toBeVisible();
  await page.pdf({
    path: "test-results/statement-telugu.pdf",
    format: "A4",
    printBackground: true,
  });
  await page.screenshot({
    path: "test-results/statement-telugu-print.png",
    fullPage: true,
  });
});

test("zero-key API rejects cross-site voice use and returns explicit API errors", async ({
  request,
}) => {
  expect((await request.get("/api/health")).ok()).toBe(true);
  expect((await request.get("/api/missing")).status()).toBe(404);
  expect(
    (
      await request.post("/api/tts", { data: { text: "Test", lang: "en-IN" } })
    ).status(),
  ).toBe(404);
  expect(
    (
      await request.post("/api/stt", {
        headers: {
          "Sec-Fetch-Site": "cross-site",
          "Content-Type": "audio/webm",
        },
        data: Buffer.alloc(256),
      })
    ).status(),
  ).toBe(403);
});

test("a late spoken yes after leaving Speak cannot save the old draft", async ({
  page,
}) => {
  await page.addInitScript(() => {
    class DelayedRecognition {
      onstart?: () => void;
      start() {
        (
          window as unknown as { pendingRecognition: DelayedRecognition }
        ).pendingRecognition = this;
        this.onstart?.();
      }
      abort() {}
      stop() {}
    }
    Object.defineProperty(window, "SpeechRecognition", {
      value: DelayedRecognition,
    });
  });
  await english(page);
  await addWork(page);
  await command(page, "Sharma ji 600 ka kaam kiya");
  if (
    !(await page
      .getByRole("button", { name: "Tap and speak", exact: true })
      .isVisible())
  )
    await home(page);
  await page
    .getByRole("button", { name: "Tap and speak", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Allow", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Listening… tap to stop", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await page.evaluate(() => {
    const recognition = (
      window as unknown as {
        pendingRecognition: {
          onresult: (e: unknown) => void;
          onend: () => void;
        };
      }
    ).pendingRecognition;
    recognition.onresult({ results: [[{ transcript: "yes" }]] });
    recognition.onend();
  });
  await expect(page.locator(".ledger-screen .balance-display")).toHaveText("₹550");
});

test("cloud readback requires explicit opt-in for typed replies and can be revoked", async ({
  page,
}) => {
  let requests = 0;
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: voiceReady }),
  );
  await page.route("**/api/voice-session", (route) => {
    requests++;
    return route.fulfill({ status: 503, json: { error: "test fallback" } });
  });
  await english(page);
  await addWork(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(requests).toBe(0);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const optin = page.getByRole("checkbox", {
    name: "Read replies aloud",
    exact: false,
  });
  await expect(optin).not.toBeChecked();
  await optin.check();
  await command(page, "Sharma balance");
  await expect.poll(() => requests).toBeGreaterThan(0);
  await expect(
    page.getByRole("button", { name: "Tap and speak", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await optin.uncheck();
  const previous = requests;
  await command(page, "Sharma balance");
  await expect(
    page.getByRole("button", { name: "Tap and speak", exact: true }),
  ).toBeVisible();
  expect(requests).toBe(previous);
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await page.locator(".ledger-card > button").click();
  await page
    .getByRole("button", { name: "Hear explanation", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "enable Read replies aloud",
  );
  expect(requests).toBe(previous);
});

test("microphone provider failure offers fallback but waits for separate consent", async ({
  page,
}) => {
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: voiceReady }),
  );
  await page.route("**/api/voice-session", (route) =>
    route.fulfill({ status: 503, json: { error: "test unavailable" } }),
  );
  await page.addInitScript(() => {
    (window as any).browserStarts = 0;
    class Recognition {
      onerror?: (event: { error: string }) => void;
      start() {
        (window as any).browserStarts++;
        queueMicrotask(() => this.onerror?.({ error: "no-speech" }));
      }
      abort() {}
      stop() {}
    }
    Object.defineProperty(window, "SpeechRecognition", { value: Recognition });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        throw new DOMException("test capture failure", "NotReadableError");
      },
    });
  });
  await english(page);
  // Wait for the cloud provider health selection, not just the initial screen.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "Read replies aloud", exact: false }),
  ).toBeVisible();
  if (
    !(await page
      .getByRole("button", { name: "Tap and speak", exact: true })
      .isVisible())
  )
    await home(page);
  await page
    .getByRole("button", { name: "Tap and speak", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Allow", exact: true })
    .click();
  const fallback = page.getByRole("button", {
    name: "Try browser voice",
    exact: true,
  });
  await expect(fallback).toBeVisible();
  expect(await page.evaluate(() => (window as any).browserStarts)).toBe(0);
  await fallback.click();
  await expect(page.getByRole("dialog")).toContainText(
    "Browser speech may use",
  );
  expect(await page.evaluate(() => (window as any).browserStarts)).toBe(0);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Allow", exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => (window as any).browserStarts))
    .toBe(1);
});

test("missing JavaScript returns 404 instead of the SPA shell", async ({
  request,
}) => {
  const response = await request.get("/assets/missing-build.js");
  expect(response.status()).toBe(404);
  expect(await response.text()).not.toContain("<html");
});

test("unavailable native conversation falls back to the local notebook without repeated starts", async ({
  page,
}) => {
  let starts = 0;
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: voiceReady }),
  );
  await page.route("**/api/voice-session", (route) => {
    starts++;
    return route.fulfill({ status: 503, json: { error: "test unavailable" } });
  });
  await english(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page
    .getByRole("checkbox", { name: "Help understand my words", exact: false })
    .check();
  await command(page, "Nirmala earned 750");
  await page.getByRole("button", { name: "Use offline compatibility", exact: true }).click();
  await command(page, "Nirmala earned 750");
  await command(page, "yes");
  await command(page, "yes");
  await expect(page.locator(".balance-display")).toHaveText("₹750");
  await command(page, "Nirmala received 125");
  await command(page, "yes");
  await expect(page.locator(".balance-display")).toHaveText("₹625");
  expect(starts).toBe(1);
});

test("leaving Speak cancels native session startup without creating a late draft", async ({
  page,
}) => {
  let requested = false,
    release!: () => void;
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: voiceReady }),
  );
  await page.route("**/api/voice-session", async (route) => {
    requested = true;
    await new Promise<void>((r) => (release = r));
    await route
      .fulfill({ status: 503, json: { error: "test" } })
      .catch(() => {});
  });
  await english(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page
    .getByRole("checkbox", { name: "Help understand my words", exact: false })
    .check();
  await command(page, "Anjali earned 750");
  await expect.poll(() => requested).toBe(true);
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  release();
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.getByLabel("Type your entry")).toBeEnabled();
  await expect(page.locator(".review-card")).toHaveCount(0);
  await expect(page.locator(".balance-display")).toHaveText("₹0");
});

test("LiveKit needs explicit session consent and a failed session recovers to typing", async ({
  page,
}) => {
  let calls = 0;
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: voiceReady }),
  );
  await page.route("**/api/voice-session", (route) => {
    calls++;
    return route.fulfill({ status: 403, json: { error: "test disabled" } });
  });
  await english(page);
  const start = page.getByRole("button", {
    name: "Tap and speak",
    exact: true,
  });
  await start.click();
  await expect(page.getByRole("dialog")).toContainText(
    "streams through LiveKit",
  );
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Not now", exact: true })
    .click();
  expect(calls).toBe(0);
  await start.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Allow", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Could not connect the voice conversation",
  );
  expect(calls).toBe(1);
  await start.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => calls).toBe(2);
  await page.getByRole("button", { name: "Use offline compatibility", exact: true }).click();
  await command(page, "Nirmala earned 500");
  await expect(page.locator(".chat-line.assistant").last()).toBeVisible();
});

test("preferences are separate from recording and preserve an unconfirmed draft", async ({
  page,
}) => {
  await english(page);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByText("Voice timings", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Try practice mode", exact: true }),
  ).toHaveCount(0);
  await command(page, "Anjali earned 500");
  await command(page, "yes");
  await expect(page.locator(".review-card")).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByLabel("Language", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Type your entry")).toHaveCount(0);
  await page.getByRole("button", { name: "Back to Home", exact: true }).click();
  await expect(page.locator(".review-card")).toBeVisible();
  await expect(page.locator(".balance-display")).toHaveText("₹0");
  await page.getByRole("button", { name: "Yes, save", exact: true }).click();
  await expect(page.locator(".balance-display")).toHaveText("₹500");
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [320, 375, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(
      page.getByRole("button", { name: "Tap and speak", exact: true }),
    ).toBeVisible();
    await page.locator("main").evaluate((el) => (el.scrollTop = 0));
    await page.screenshot({
      path: `test-results/redesign-home-${width}.png`,
      fullPage: true,
    });
  }
});

test("employer overview opens a separate timeline with partial payments and running balances", async ({
  page,
}) => {
  await english(page);
  await command(page, "Sharma earned 1000");
  await command(page, "yes");
  await command(page, "yes");
  let paid = 0;
  for (const amount of [500, 200, 100]) {
    await command(page, `Sharma received ${amount}`);
    await page.getByRole("button", { name: "Yes, save", exact: true }).click();
    await expect(page.getByLabel("Type your entry")).toBeEnabled();
    if (await page.locator(".review-card").count()) {
      await command(page, "another");
      await page
        .getByRole("button", { name: "Yes, save", exact: true })
        .click();
    }
    paid += amount;
    await expect(page.locator(".balance-display")).toHaveText(
      `₹${1000 - paid}`,
    );
  }
  await expect(page.locator(".balance-display")).toHaveText("₹200");
  await expect(page.locator(".conversation-totals .received")).toContainText(
    "₹800",
  );
  await command(page, "Anjali earned 700");
  await command(page, "yes");
  await command(page, "yes");
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await expect(page.locator(".ledger-card")).toHaveCount(2);
  await expect(page.locator("input[type=date]")).toHaveCount(2);
  await expect(
    page.locator(".ledger-card").filter({ hasText: "Sharma" }),
  ).toContainText("₹200");
  await expect(
    page.locator(".ledger-card").filter({ hasText: "Anjali" }),
  ).toContainText("₹700");
  await page
    .locator(".ledger-card")
    .filter({ hasText: "Sharma" })
    .getByRole("button")
    .click();
  await expect(page.locator(".employer-list")).toHaveCount(0);
  await expect(page.locator(".history-row")).toHaveCount(4);
  await expect(page.locator(".history-row").first()).toContainText("₹100");
  await expect(
    page.locator(".history-row").first().locator(".running-balance"),
  ).toContainText("₹200");
  await expect(page.locator(".history-row").last()).toContainText("₹1,000");
  await page.screenshot({
    path: "test-results/employer-timeline.png",
    fullPage: true,
  });
  await page.getByText("Filter dates", { exact: true }).click();
  await page.getByLabel("From", { exact: true }).fill("2099-12-31");
  await expect(page.getByRole("alert")).toBeVisible();
  await page
    .getByRole("button", { name: "Back to employers", exact: true })
    .click();
  await expect(page.locator(".ledger-card")).toHaveCount(2);
  await expect(page.locator(".ledger-screen .balance-display")).toHaveText("₹900");
  await page.getByRole("button", { name: "Statement", exact: true }).click();
  await expect(page.locator(".statement-page")).toHaveCount(2);
  await page
    .getByLabel("Employer", { exact: true })
    .selectOption({ label: "Sharma" });
  await expect(page.locator(".statement-page")).toHaveCount(1);
  await page.getByText("More options", { exact: true }).click();
  await page
    .getByRole("checkbox", { name: "Include each transaction", exact: true })
    .uncheck();
  await expect(page.locator("#statement-print table")).toHaveCount(0);
  await expect(page.locator("#statement-print")).toContainText("₹200 Pending");
  await page
    .getByRole("checkbox", { name: "Include each transaction", exact: true })
    .check();
  await page.getByLabel("Employer", { exact: true }).selectOption("all");
  await page.emulateMedia({ media: "print" });
  await page.pdf({
    path: "test-results/all-employers.pdf",
    format: "A4",
    printBackground: true,
  });
  await expect(page.locator(".statement-page")).toHaveCount(2);
});

test("conversation keeps recent context visible while totals and input stay fixed", async ({
  page,
}) => {
  await english(page);
  await addWork(page);
  for (let i = 0; i < 32; i++) await command(page, "Sharma balance");
  await expect(page.locator(".chat-line")).toHaveCount(60);
  await expect(page.locator(".chat-line.user").last()).toContainText(
    "Sharma balance",
  );
  await expect(page.locator(".chat-line.assistant").last()).toContainText(
    "550",
  );
  await expect(page.locator(".chat-line.assistant").last()).toBeInViewport();
  const user = await page.locator(".chat-line.user > p").last().boundingBox();
  const assistant = await page
    .locator(".chat-line.assistant > p")
    .last()
    .boundingBox();
  expect(user!.x).toBeGreaterThan(assistant!.x);
  expect(
    await page.locator(".conversation-log").evaluate((el) => el.scrollTop),
  ).toBeGreaterThan(0);
  await page.locator("main").evaluate((el) => (el.scrollTop = 0));
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(page.getByLabel("Type your entry")).toBeInViewport();
  await expect(page.locator(".conversation-totals")).toBeInViewport();
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.locator(".chat-line")).toHaveCount(60);
  await expect(page.getByRole("log")).toBeVisible();
  await expect(page.locator(".chat-line.assistant").last()).toBeInViewport();
  await page.screenshot({
    path: "test-results/conversation-small.png",
    fullPage: true,
  });
});

test("voice panel expands initially and respects manual collapse across later turns", async ({ page }) => {
  await english(page);
  await expect(page.getByRole("button", { name: "Expand voice", exact: true })).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".voice-caption")).toBeVisible();
  await command(page, "How much do all employers owe me?");
  await expect(page.getByRole("log")).toBeVisible();
  await page.getByRole("button", { name: "Collapse voice", exact: true }).click();
  await expect(page.getByRole("log")).toBeHidden();
  await command(page, "How much do all employers owe me?");
  await expect(page.getByRole("button", { name: "Expand voice", exact: true })).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("log")).toBeHidden();
  await page.getByRole("button", { name: "Expand voice", exact: true }).click();
  await expect(page.getByRole("log")).toBeVisible();
  await expect(page.locator(".recent-updates")).toBeVisible();
  await expect(page.locator(".conversation-totals > div")).toHaveCount(3);
});

test("sketch history opens full-screen transaction details and export choices apply explicitly", async ({
  page,
}) => {
  await english(page);
  await addWork(page);
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await page.locator(".ledger-card button").click();
  await expect(page.getByLabel("Employer", { exact: true })).toBeVisible();
  await page.getByText("Filter dates", { exact: true }).click();
  await expect(page.getByLabel("From", { exact: true })).toBeVisible();
  const transaction = page
    .getByRole("button", { name: /Transaction details:/ })
    .first();
  await transaction.click();
  const dialog = page.getByRole("dialog", {
    name: "Transaction details",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("₹550");
  const box = await dialog.boundingBox();
  expect(box!.width).toBe(390);
  expect(box!.height).toBe(844);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(transaction).toBeFocused();
  await page.getByRole("button", { name: "Statement", exact: true }).click();
  await page.getByText("Filter dates", { exact: true }).click();
  for (const name of [
    "All time",
    "1 week",
    "2 weeks",
    "3 weeks",
    "1 month",
    "2 months",
    "1 year",
  ])
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  const old = await page.locator("#statement-print").innerText();
  await page.getByRole("button", { name: "1 month", exact: true }).click();
  await expect
    .poll(() => page.locator("#statement-print").innerText())
    .toBe(old);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect
    .poll(() => page.locator("#statement-print").innerText())
    .not.toBe(old);
  await expect(
    page.getByRole("button", { name: "Save PDF", exact: true }),
  ).toBeVisible();
});

test("date-scoped voice understanding reads payments and carries a follow-up employer", async ({
  page,
}) => {
  await english(page);
  await addWork(page);
  await command(page, "Sharma received 200");
  await page.getByRole("button", { name: "Yes, save", exact: true }).click();
  await command(page, "How much has Sharma paid me last five days?");
  await expect(page.locator(".chat-line.assistant").last()).toContainText(
    "Received: ₹200",
  );
  await command(page, "one month ago");
  await expect(page.locator(".chat-line.assistant").last()).toContainText(
    "Received: ₹0",
  );
  await command(page, "How much total do all employers owe me?");
  await expect(page.locator(".chat-line.assistant").last()).toContainText(
    "₹350",
  );
  await expect(page.locator(".balance-display")).toHaveText("₹350");
  await page.screenshot({
    path: "test-results/sketch-query-phone.png",
    fullPage: true,
  });
});

test("sketch layouts fit phone and desktop widths without horizontal scrolling", async ({
  page,
}) => {
  await english(page);
  await addWork(page);
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const tab of ["Home", "Ledger", "Statement"]) {
      await page.getByRole("button", { name: tab, exact: true }).click();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `test-results/sketch-${tab}-${width}.png`,
        fullPage: true,
        animations: "disabled",
      });
    }
  }
});

test("manual voice collapse survives recognition and reply, then fresh capture opens it", async ({
  page,
}) => {
  await page.addInitScript(() => {
    class Recognition {
      onstart?: () => void;
      start() {
        (window as any).pendingRecognition = this;
        this.onstart?.();
      }
      abort() {}
      stop() {}
    }
    Object.defineProperty(window, "SpeechRecognition", { value: Recognition });
  });
  await english(page);
  await page
    .getByRole("button", { name: "Tap and speak", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Allow", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Collapse voice", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Collapse voice", exact: true })
    .click();
  await page.evaluate(() => {
    const r = (window as any).pendingRecognition;
    r.onresult({
      results: [[{ transcript: "How much do all employers owe me?" }]],
    });
    r.onend();
  });
  await expect(page.locator(".voice-caption")).toContainText("0");
  await expect(
    page.getByRole("button", { name: "Expand voice", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("log")).toBeHidden();
  await page
    .getByRole("button", { name: "Tap and speak", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Collapse voice", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Collapse voice", exact: true })
    .click();
  await page.getByRole("button", { name: "Expand voice", exact: true }).click();
  await expect(page.getByRole("log")).toBeVisible();
});

test("translated totals align with responsive phone and laptop navigation", async ({
  page,
}) => {
  await english(page);
  for (const lang of ["en-IN", "te-IN", "hi-IN"]) {
    await page.evaluate(
      (lang) => localStorage.setItem("sakshi.lang", lang),
      lang,
    );
    await page.reload();
    await expect(page.locator(".conversation-totals strong")).toHaveCount(3);
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      const positions = await page
        .locator(".conversation-totals strong")
        .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().bottom));
      const sameRow = width < 600 ? positions.slice(1) : positions;
      expect(Math.max(...sameRow) - Math.min(...sameRow)).toBeLessThan(1);
      if (width < 600) expect(positions[0]).toBeLessThan(positions[1]);
      const nav = await page.locator(".app-shell > nav").boundingBox();
      expect(nav!.y + nav!.height).toBeLessThanOrEqual(845);
      if (width < 900) expect(nav!.y).toBeGreaterThan(700);
      else {
        expect(nav!.x).toBeLessThan(200);
        expect(nav!.width).toBeLessThan(240);
      }
      expect(
        await page
          .locator(".conversation-totals > div")
          .evaluateAll(
            (els) =>
              new Set(els.map((e) => getComputedStyle(e).backgroundColor)).size,
          ),
      ).toBe(3);
    }
  }
});

test("denying a pending payment keeps only the confirmed work", async ({
  page,
}) => {
  await english(page);
  await command(
    page,
    "Sharma ji ke ghar five hundred ka kaam kiya, 200 rupaye mile",
  );
  await expect(page.getByText("Sharma is new.")).toBeVisible();
  await command(page, "yes");
  await expect(
    page.getByText("₹500 work, ₹200 received", { exact: false }),
  ).toBeVisible();
  await command(page, "I didn't receive 200");
  await expect(page.locator(".review-card")).toContainText("Earned: \u20b9500");
  await expect(page.locator(".review-card")).not.toContainText("Received:");
  await page.getByRole("button", { name: "Yes, save" }).click();
  await expect(page.locator(".balance-display")).toHaveText("₹500");
  await page.reload();
  await expect(page.locator(".balance-display")).toHaveText("₹500");
});
