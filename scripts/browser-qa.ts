import assert from "node:assert/strict";
import { chromium } from "playwright";
import { withServer } from "./qa-server.ts";

await withServer(async (base) => {
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL?.trim() || "chrome",
    headless: true,
  });
  try {
    for (const [width, height] of [[1366, 768], [390, 844]]) {
      const page = await browser.newPage({
        viewport: { width, height },
        isMobile: width < 500,
        hasTouch: width < 500,
      });
      const errors: string[] = [];
      await page.addInitScript(() => {
        const trackedWindow = window as Window & { __carevoiceUnhandledRejections?: string[] };
        trackedWindow.__carevoiceUnhandledRejections = [];
        window.addEventListener("unhandledrejection", (event) => {
          trackedWindow.__carevoiceUnhandledRejections?.push(String(event.reason));
        });
      });
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await page.route("**/api/**", (route) => route.continue({
        headers: { ...route.request().headers(), "x-eval-mode": "1" },
      }));
      try {
        await page.goto(base);
        await page.getByRole("heading", { name: /Good care begins/i }).waitFor();
        assert.match(await page.locator("body").innerText(), /Fictional Training Simulation • No Real Data/);
        const legacyTimer = String.fromCharCode(48, 50, 58, 49, 52);
        const legacyName = String.fromCharCode(83, 97, 109);
        assert.doesNotMatch(await page.locator("body").innerText(), new RegExp(`Sign in to practice|${legacyTimer}|\\b${legacyName}\\b`));
        const debugHud = page.getByLabel("Developer diagnostics");
        assert.equal(await debugHud.count(), 0, "diagnostics must be hidden by default");
        await page.keyboard.press("Control+Shift+d");
        await debugHud.waitFor();
        await page.keyboard.press("Control+Shift+d");
        await debugHud.waitFor({ state: "hidden" });
        await page.goto(`${base}?debug=1`);
        await debugHud.waitFor();
        await page.goto(base);
        await page.getByRole("heading", { name: /Good care begins/i }).waitFor();

        await page.getByRole("button", { name: /Options/i }).click();
        await page.getByLabel("Speech accent").selectOption("hi-IN");
        await page.getByRole("radio", { name: "Female" }).click();
        await page.getByRole("button", { name: /Change resident/i }).click();
        await page.getByRole("dialog").waitFor();
        await page.keyboard.press("Escape");

        await page.getByRole("button", { name: /Change resident/i }).click();
        await page.getByRole("button", { name: "Practice with Arthur" }).click();
        await page.getByRole("heading", { name: "Speaking with Arthur" }).waitFor();
        await page.getByRole("button", { name: /Start Voice Conversation/i }).first().click();
        await page.getByRole("button", { name: /Open Safety Pause/i }).waitFor();
        await page.keyboard.press("Control+Shift+d");
        await page.waitForFunction(() => [...document.querySelectorAll('aside[aria-label="Developer diagnostics"] dt')].find((item) => item.textContent === "Voice")?.nextElementSibling?.textContent?.includes("male"), null, { timeout: 3000 });
        await page.keyboard.press("Control+Shift+d");
        await page.getByRole("button", { name: "Return to scenario brief" }).click();
        await page.getByRole("button", { name: /Change resident/i }).click();
        await page.getByRole("button", { name: "Practice with Margaret" }).click();
        await page.getByRole("heading", { name: "Speaking with Margaret" }).waitFor();

        await page.getByRole("button", { name: /Start Voice Conversation/i }).first().click();
        await page.getByRole("button", { name: /Open Safety Pause/i }).waitFor();
        await page.keyboard.press("Control+Shift+d");
        await page.waitForFunction(() => [...document.querySelectorAll('aside[aria-label="Developer diagnostics"] dt')].find((item) => item.textContent === "Voice")?.nextElementSibling?.textContent?.includes("female"), null, { timeout: 3000 });
        await page.keyboard.press("Control+Shift+d");
        assert.match(await page.locator("body").innerText(), /00:00/);
        assert.match(await page.locator("body").innerText(), /Hesitant \(4\/10\)/);

        if (width >= 500) {
          const dock = page.locator(".voice-dock");
          const geometry = await dock.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return {
              top: rect.top,
              bottom: rect.bottom,
              documentHeight: document.documentElement.scrollHeight,
            };
          });
          assert.ok(geometry.top >= 0 && geometry.bottom <= height, `microphone dock clipped: ${JSON.stringify(geometry)}`);
          assert.ok(geometry.documentHeight <= height, `desktop page scrolls beyond viewport: ${geometry.documentHeight}`);
          await page.getByRole("tab", { name: "Inspector" }).click();
          await page.getByRole("button", { name: "System Architecture" }).click();
          const architectureDialog = page.getByRole("dialog", { name: "A small, replaceable stack" });
          await architectureDialog.waitFor();
          await page.keyboard.press("Escape");
          await architectureDialog.waitFor({ state: "hidden" });
        }

        if (width < 500) {
          await page.getByRole("button", { name: /Open transcript and inspector drawer/i }).click();
          const close = page.getByRole("button", { name: /Close drawer/i });
          await close.waitFor();
          const sheet = await close.evaluate((element) => element.closest("section")?.getBoundingClientRect().height ?? 0);
          assert.ok(sheet <= height * 0.78 + 1, `mobile sheet exceeded 78dvh: ${sheet}`);
          await page.getByRole("tab", { name: "Inspector" }).click();
          await page.getByRole("button", { name: "System Architecture" }).click();
          const architectureDialog = page.getByRole("dialog", { name: "A small, replaceable stack" });
          await architectureDialog.waitFor();
          await page.keyboard.press("Escape");
          await architectureDialog.waitFor({ state: "hidden" });
          await close.click();
        }

        await page.getByRole("button", { name: /Open Safety Pause/i }).click();
        await page.getByRole("button", { name: /Resume/i }).waitFor();
        await page.getByRole("button", { name: /Resume/i }).click();
        await page.getByRole("button", { name: /^(End|End Session & Get Feedback)$/ }).click();
        const reviewButton = page.getByRole("main").getByRole("button", {
          name: "View Full Transcript",
          exact: true,
        });
        await reviewButton.waitFor();
        await reviewButton.click();
        await page.getByRole("button", { name: /Back to Feedback/i }).waitFor();
        await page.getByRole("button", { name: /Back to Feedback/i }).click();
        const brokenImages = await page.locator("img").evaluateAll((images) =>
          images
            .filter((image) => {
              const element = image as HTMLImageElement;
              return !element.complete || element.naturalWidth === 0;
            })
            .map((image) => (image as HTMLImageElement).currentSrc || image.getAttribute("src"))
        );
        assert.deepEqual(brokenImages, [], "all images must load");
        const unhandledRejections = await page.evaluate(() =>
          (window as Window & { __carevoiceUnhandledRejections?: string[] })
            .__carevoiceUnhandledRejections ?? []
        );
        assert.deepEqual(unhandledRejections, [], "browser must not emit unhandled promise rejections");
        assert.deepEqual(errors, []);
        console.log(`${width}x${height}: PASS`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});
