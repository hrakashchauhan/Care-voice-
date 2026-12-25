import assert from "node:assert/strict";
import { chromium, Page } from "playwright";
import { withServer } from "./qa-server.ts";

async function assertNoHorizontalOverflow(page: Page, width: number, label: string) {
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(
    scrollWidth <= width + 1,
    `${label}: horizontal overflow detected (${scrollWidth} > ${width})`
  );
}

async function assertNoTopSimulationBanner(
  page: Page,
  label: string,
  { allowFooter }: { allowFooter: boolean }
) {
  const headerText = await page.locator("header").first().innerText();
  assert.doesNotMatch(
    headerText,
    /Fictional Training Simulation/i,
    `${label}: top header must not contain full-width simulation banner`
  );
  if (allowFooter) {
    const footerText = await page.locator("footer.brief-footer").innerText();
    assert.match(footerText, /Fictional Training Simulation • No Real Data/);
    const nonFooterText = await page.evaluate(() => {
      const clone = document.body.cloneNode(true) as HTMLElement;
      clone.querySelectorAll("footer.brief-footer").forEach((el) => el.remove());
      return clone.innerText;
    });
    assert.doesNotMatch(
      nonFooterText,
      /Fictional Training Simulation/i,
      `${label}: simulation notice should only appear in View 1 footer`
    );
  } else {
    const bodyText = await page.locator("body").innerText();
    assert.doesNotMatch(
      bodyText,
      /Fictional Training Simulation/i,
      `${label}: simulation banner must not appear on this view`
    );
  }
}

await withServer(async (base) => {
  const configuredChannel = process.env.CHROME_CHANNEL?.trim();
  let browser;
  try {
    browser = await chromium.launch({
      ...(configuredChannel ? { channel: configuredChannel } : {}),
      headless: true,
    });
  } catch (err) {
    if (!configuredChannel) {
      browser = await chromium.launch({ channel: "chrome", headless: true });
    } else {
      throw err;
    }
  }
  try {
    for (const [width, height] of [[1366, 768], [390, 844]] as const) {
      const context = await browser.newContext({
        viewport: { width, height },
        isMobile: width < 500,
        hasTouch: width < 500,
      });
      const page = await context.newPage();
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

      const studentLine =
        "May I warm a towel for you and keep the door closed for your privacy?";

      await page.route("**/api/**", async (route) => {
        const request = route.request();
        const url = new URL(request.url());

        if (url.pathname === "/api/session/start") {
          let rawBody = request.postData() || "{}";
          try {
            const parsed = JSON.parse(rawBody) as Record<string, unknown>;
            rawBody = JSON.stringify({ ...parsed, skipTts: true });
          } catch {
            // keep original body
          }
          await route.continue({
            headers: { ...request.headers(), "x-eval-mode": "1" },
            postData: rawBody,
          });
          return;
        }

        if (url.pathname === "/api/turn") {
          const reqBody = JSON.parse(request.postData() || "{}") as Record<string, unknown>;
          const spoken =
            "Thank you, a warm towel would help with the chill, though my knees are still stiff.";
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              student_transcript: String(reqBody.fallbackText || studentLine),
              student_distress_detected: false,
              tone_assessment: "patient_respectful",
              trust_delta: 2,
              impact_reason: "Warm comfort & privacy",
              margaret_mood: "cautiously_open",
              memoryFacts: [
                { text: "Warm towel offered", type: "comfort" },
                { text: "Door closed for privacy", type: "student" },
              ],
              recalled_memory: "Warm towel offered",
              voice_style_cue: "Soft, slightly warmer",
              spoken_reply: spoken,
              resolvedVoiceId: "diana",
              voiceGender: "female",
              audioBase64: null,
              audioMimeType: null,
              ttsFallbackReason: null,
              provider: "Groq",
              model: "openai/gpt-oss-20b",
              fallbackUsed: false,
              newTrust: 6,
              moodLevel: 3,
              moodLabel: "Cautiously Open",
              residentId: reqBody.residentId || "margaret",
              studentRole: reqBody.studentRole || "unspecified",
              accentLocale: reqBody.accentLocale || "en-AU",
              history: [
                { speaker: "student", text: studentLine, trust: 6 },
                { speaker: "resident", text: spoken, trust: 6 },
              ],
              trustScore: 6,
              usage: { inputTokens: 120, outputTokens: 48, totalTokens: 168, estimatedCostUsd: 0 },
              metrics: {
                sttMs: 0,
                ragMs: 3,
                llmMs: 210,
                ttsMs: 0,
                totalReplyMs: 245,
              },
              policyClauses: [
                {
                  id: "§1.1",
                  title: "Consent Before Care",
                  text: "Explain each personal care step calmly and seek explicit permission before proceeding.",
                  score: 8.5,
                },
                {
                  id: "§2.1",
                  title: "Dignity & Modesty",
                  text: "Keep doors closed and preserve warmth and physical covering at all times.",
                  score: 8.1,
                },
              ],
              trustHistory: [
                { turn: 0, trustScore: 4, mood: "Hesitant", impactReason: "Session opening baseline" },
                { turn: 1, trustScore: 6, mood: "Cautiously Open", impactReason: "Warm comfort & privacy" },
              ],
              turnCount: 1,
              elapsedSeconds: Number(reqBody.elapsedSeconds ?? 12),
              distressTriggered: false,
              version: 1,
              sessionToken: reqBody.sessionToken,
            }),
          });
          return;
        }

        if (url.pathname === "/api/feedback") {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              overall_score: 8.3,
              policyCitations: [
                { id: "§1.1", title: "Consent Before Care" },
                { id: "§3.2", title: "Check-in & Pause" },
                { id: "§2.1", title: "Dignity & Modesty" },
              ],
              summary_headline: "Gentle, Unhurried Care Opening",
              summary_overview:
                "You offered warmth and privacy before suggesting any movement, which helped Margaret open up.",
              memorable_moment: {
                speaker: "student",
                quote: studentLine,
                why: "Combined physical comfort with privacy reassurance.",
              },
              pillars: {
                communication: {
                  score: 8.5,
                  signal: "strong",
                  rating: "Strong",
                  short_summary: "Asked politely and paced the conversation warmly.",
                  scoring_basis: [
                    "Used calm permission-seeking phrasing.",
                    "Addressed room chilliness first.",
                  ],
                  coaching: "Warm, steady opening.",
                  quote: studentLine,
                  tip: "Check her knees next.",
                  policy_id: "§1.1",
                  policy_title: "Consent Before Care",
                },
                consent: {
                  score: 8.2,
                  signal: "strong",
                  rating: "Strong",
                  short_summary: "Sought permission without pressuring Margaret.",
                  scoring_basis: [
                    "Framed comfort as an offer rather than a command.",
                    "Left space for Margaret to reply.",
                  ],
                  coaching: "Strong respect for choice.",
                  quote: null,
                  tip: "Offer a sink-wash option if needed.",
                  policy_id: "§3.2",
                  policy_title: "Check-in & Pause",
                },
                dignity: {
                  score: 8.1,
                  signal: "strong",
                  rating: "Strong",
                  short_summary: "Protected privacy and acknowledged physical comfort.",
                  scoring_basis: [
                    "Offered to keep the door closed.",
                    "Offered a warm towel for warmth.",
                  ],
                  coaching: "Privacy and dignity clearly prioritized.",
                  quote: "keep the door closed for your privacy",
                  tip: "Confirm towel placement before moving.",
                  policy_id: "§2.1",
                  policy_title: "Dignity & Modesty",
                },
              },
              key_takeaway:
                "Offering warmth and privacy before suggesting a shower builds immediate trust.",
              provider: "Groq",
              model: "openai/gpt-oss-120b",
              fallbackUsed: false,
            }),
          });
          return;
        }

        await route.continue({
          headers: { ...request.headers(), "x-eval-mode": "1" },
        });
      });

      try {
        // View 1: Scenario Brief
        await page.goto(base);
        await page.getByRole("heading", { name: /Good care begins/i }).waitFor();
        await assertNoTopSimulationBanner(page, `View 1 (${width}x${height})`, {
          allowFooter: true,
        });
        await assertNoHorizontalOverflow(page, width, `View 1 (${width}x${height})`);
        const legacyTimer = String.fromCharCode(48, 50, 58, 49, 52);
        const legacyName = String.fromCharCode(83, 97, 109);
        assert.doesNotMatch(
          await page.locator("body").innerText(),
          new RegExp(`Sign in to practice|${legacyTimer}|\\b${legacyName}\\b`)
        );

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

        // How it works modal check (Calm Safety Pause)
        await page.getByRole("button", { name: /How it works/i }).click();
        const howItWorksDialog = page.getByRole("dialog", { name: /How CareVoice Works/i });
        await howItWorksDialog.waitFor();
        assert.match(await howItWorksDialog.innerText(), /Calm Safety Pause/);
        assert.doesNotMatch(await howItWorksDialog.innerText(), /Mist-Blue Safety Pause/i);
        await page.getByRole("button", { name: /Got It/i }).click();
        await howItWorksDialog.waitFor({ state: "hidden" });

        // Prefer to type? toggle parity (CTA label switches cleanly)
        await page.getByRole("button", { name: /Prefer to type\?/i }).click();
        await page.getByRole("button", { name: /Start Text Conversation/i }).first().waitFor();
        await page.getByRole("button", { name: /Use voice instead/i }).click();
        await page.getByRole("button", { name: /Start Voice Conversation/i }).first().waitFor();

        // Options drawer: Visit Memory disabled at 0 runs, Speech accent, Student Role dynamic hint, Portrait Study
        await page.getByRole("button", { name: /Options/i }).click();
        const visitMemorySelect = page.getByLabel("Visit Memory");
        assert.equal(
          await visitMemorySelect.locator('option[value="continue"]').isDisabled(),
          true,
          "Continue Next Visit must be disabled when 0 prior cues exist"
        );
        await page.getByText(/Complete 1 session with captured cues/i).waitFor();
        await page.getByText(/Completed sessions save locally in this browser\./i).waitFor();

        await page.getByLabel("Speech accent").selectOption("en-IN");
        await page.getByLabel("Speech accent").selectOption("hi-IN");
        await page.getByLabel("Speech accent").selectOption("en-AU");

        await page.getByRole("radio", { name: "Male", exact: true }).click();
        await page.getByText(/shy about physical modesty with a male carer/i).waitFor();
        await page.getByRole("radio", { name: "Female", exact: true }).click();
        await page.getByText(/privacy cues feel slightly easier/i).waitFor();
        await page.getByRole("radio", { name: "Unspecified", exact: true }).click();
        await page.getByText(/Margaret values calm privacy cues/i).waitFor();

        // Portrait Study modal L1-L4 images
        await page.getByRole("button", { name: /View Portrait Study/i }).click();
        const portraitDialog = page.getByRole("dialog", { name: /Margaret's 4 Emotional Levels/i });
        await portraitDialog.waitFor();
        await page.waitForFunction(
          () => {
            const dialog = document.querySelector('[role="dialog"]');
            if (!dialog) return false;
            const imgs = [...dialog.querySelectorAll("img")];
            return imgs.length === 4 && imgs.every((img) => img.complete && img.naturalWidth > 0);
          },
          null,
          { timeout: 5000 }
        );
        await page.getByRole("button", { name: "Close Portrait Study", exact: true }).click();
        await portraitDialog.waitFor({ state: "hidden" });

        // Change resident modal filters (All / Female / Male)
        await page.getByRole("button", { name: /Change resident/i }).click();
        const libraryDialog = page.getByRole("dialog", { name: /Switch Resident/i });
        await libraryDialog.waitFor();
        await libraryDialog.getByRole("tab", { name: /^Female/i }).click();
        assert.match(await libraryDialog.innerText(), /Margaret/);
        assert.doesNotMatch(await libraryDialog.innerText(), /Arthur/);
        await libraryDialog.getByRole("tab", { name: /^Male/i }).click();
        assert.match(await libraryDialog.innerText(), /Arthur/);
        assert.doesNotMatch(await libraryDialog.innerText(), /Margaret/);
        await libraryDialog.getByRole("tab", { name: /^All/i }).click();
        await page.keyboard.press("Escape");
        await libraryDialog.waitFor({ state: "hidden" });

        // Arthur voice gender lock check
        await page.getByRole("button", { name: /Change resident/i }).click();
        await page.getByRole("button", { name: "Practice with Arthur" }).click();
        await page.getByRole("heading", { name: "Speaking with Arthur" }).waitFor();
        await page.getByRole("button", { name: /Start Voice Conversation/i }).first().click();
        await page.getByRole("button", { name: /Open Safety Pause/i }).waitFor();
        await page.keyboard.press("Control+Shift+d");
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll('aside[aria-label="Developer diagnostics"] dt')]
              .find((item) => item.textContent === "Voice")
              ?.nextElementSibling?.textContent?.includes("male"),
          null,
          { timeout: 3000 }
        );
        await page.keyboard.press("Control+Shift+d");
        await page.getByRole("button", { name: "Return to scenario brief" }).click();
        await page.getByRole("button", { name: /Change resident/i }).click();
        await page.getByRole("button", { name: "Practice with Margaret" }).click();
        await page.getByRole("heading", { name: "Speaking with Margaret" }).waitFor();

        // View 2: Live Roleplay Studio with Margaret
        await page.getByRole("button", { name: /Start Voice Conversation/i }).first().click();
        await page.getByRole("button", { name: /Open Safety Pause/i }).waitFor();
        await assertNoTopSimulationBanner(page, `View 2 (${width}x${height})`, {
          allowFooter: false,
        });
        await assertNoHorizontalOverflow(page, width, `View 2 (${width}x${height})`);
        await page.keyboard.press("Control+Shift+d");
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll('aside[aria-label="Developer diagnostics"] dt')]
              .find((item) => item.textContent === "Voice")
              ?.nextElementSibling?.textContent?.includes("female"),
          null,
          { timeout: 3000 }
        );
        await page.keyboard.press("Control+Shift+d");
        assert.match(await page.locator("body").innerText(), /00:00/);
        assert.match(await page.locator("body").innerText(), /Hesitant \(4\/10\)/);

        // Send 1 turn via text composer, then switch back to voice dock
        await page.getByRole("button", { name: /^Type( instead)?$/i }).click();
        const composer = page.getByRole("textbox", { name: /Reply to Margaret/i });
        await composer.fill(studentLine);
        await page.getByRole("button", { name: /Send message to Margaret/i }).click();
        await page.locator(".resident-stage").getByText(/warm towel would help/i).waitFor();
        await page.getByRole("button", { name: /Switch back to voice/i }).click();
        await page.locator(".voice-dock .dock-pill").waitFor();

        if (width >= 500) {
          // 1366x768 desktop stage & dock geometry assertions
          const dockCheck = await page.evaluate(() => {
            const stage = document.querySelector(".voice-stage") as HTMLElement | null;
            const dock = document.querySelector(".voice-dock") as HTMLElement | null;
            const quote = document.querySelector(".resident-stage p.font-quote") as HTMLElement | null;
            const captionCard = quote?.closest('[class*="rounded-[18px]"]') as HTMLElement | null;
            if (!stage || !dock || !captionCard) return null;
            const dockRect = dock.getBoundingClientRect();
            const captionRect = captionCard.getBoundingClientRect();
            return {
              dockTop: dockRect.top,
              dockBottom: dockRect.bottom,
              captionBottom: captionRect.bottom,
              stageScrollHeight: stage.scrollHeight,
              stageClientHeight: stage.clientHeight,
              documentHeight: document.documentElement.scrollHeight,
            };
          });
          assert.ok(dockCheck, "expected .voice-stage, .voice-dock, and caption card");
          assert.ok(
            dockCheck.dockTop >= 0 && dockCheck.dockBottom <= height,
            `microphone dock clipped: ${JSON.stringify(dockCheck)}`
          );
          assert.ok(
            dockCheck.captionBottom <= dockCheck.dockTop + 1,
            `voice-dock overlaps spoken caption card: ${JSON.stringify(dockCheck)}`
          );
          assert.ok(
            dockCheck.stageScrollHeight <= dockCheck.stageClientHeight,
            `left .voice-stage has vertical scrollbar: ${dockCheck.stageScrollHeight} > ${dockCheck.stageClientHeight}`
          );
          assert.ok(
            dockCheck.documentHeight <= height,
            `desktop page scrolls beyond viewport: ${dockCheck.documentHeight}`
          );

          // Zero M avatar clipping (px-3) in desktop Transcript feed
          const avatarClipCheck = await page.evaluate(() => {
            const aside = document.querySelector(
              'aside[aria-label="Session transcript and evaluator inspector"]'
            );
            const feed = aside?.querySelector(".feed-fade-mask") as HTMLElement | null;
            if (!feed) return null;
            const feedStyle = getComputedStyle(feed);
            const feedRect = feed.getBoundingClientRect();
            const avatars = [...feed.querySelectorAll("div")].filter(
              (el) => el.textContent?.trim() === "M" && el.className.includes("rounded-full")
            );
            const avatarRect = avatars[0]?.getBoundingClientRect() ?? null;
            return {
              paddingLeft: parseFloat(feedStyle.paddingLeft),
              paddingRight: parseFloat(feedStyle.paddingRight),
              feedLeft: feedRect.left,
              feedRight: feedRect.right,
              avatarLeft: avatarRect?.left ?? null,
              avatarRight: avatarRect?.right ?? null,
            };
          });
          assert.ok(avatarClipCheck && avatarClipCheck.avatarLeft !== null, "Margaret M avatar not found in Transcript");
          assert.ok(
            avatarClipCheck.paddingLeft >= 12 && avatarClipCheck.paddingRight >= 12,
            `Transcript feed missing px-3 padding: ${JSON.stringify(avatarClipCheck)}`
          );
          assert.ok(
            avatarClipCheck.avatarLeft >= avatarClipCheck.feedLeft &&
              avatarClipCheck.avatarRight! <= avatarClipCheck.feedRight,
            `Margaret M avatar clipped horizontally: ${JSON.stringify(avatarClipCheck)}`
          );

          // Volume/Mute slider keyboard & ARIA accessibility
          const volumeSlider = page.getByRole("slider", { name: "Output volume" });
          await volumeSlider.waitFor();
          assert.equal(await volumeSlider.getAttribute("min"), "0");
          assert.equal(await volumeSlider.getAttribute("max"), "100");
          assert.match(String(await volumeSlider.getAttribute("aria-valuetext")), /\d+%/);
          const beforeVol = Number(await volumeSlider.inputValue());
          await volumeSlider.focus();
          await page.keyboard.press("ArrowLeft");
          const afterVol = Number(await volumeSlider.inputValue());
          assert.ok(
            beforeVol === 0 ? afterVol === 0 : afterVol < beforeVol,
            `Volume slider ArrowLeft did not adjust value (${beforeVol} -> ${afterVol})`
          );
          const muteButton = page.getByRole("button", { name: /Mute resident audio/i });
          await muteButton.click();
          assert.equal(await page.getByRole("button", { name: /Unmute resident audio/i }).getAttribute("aria-pressed"), "true");
          assert.equal(await volumeSlider.getAttribute("aria-valuetext"), "Muted");
          await page.getByRole("button", { name: /Unmute resident audio/i }).click();
          assert.equal(await page.getByRole("button", { name: /Mute resident audio/i }).getAttribute("aria-pressed"), "false");

          // Memory (N) tab check
          await page.getByRole("tab", { name: /^Memory \(/ }).click();
          await page.getByText(/What Margaret Remembers This Visit/i).waitFor();
          await page.getByText(/★ Recalled/).first().waitFor();

          // Inspector: System Architecture & Cost modal + PolicyBasisModal
          await page.getByRole("tab", { name: "Inspector" }).click();
          await page.getByRole("button", { name: /System Architecture & Cost/i }).click();
          const architectureDialog = page.getByRole("dialog", { name: "A small, replaceable stack" });
          await architectureDialog.waitFor();
          await page.keyboard.press("Escape");
          await architectureDialog.waitFor({ state: "hidden" });

          await page.getByRole("button", { name: /Policy §1\.1/i }).first().click();
          const policyDialog = page.getByRole("dialog", { name: /Ask before personal care|Consent Before Care/i });
          await policyDialog.waitFor();
          assert.match(await policyDialog.innerText(), /0–10 Scoring Rubric Criteria/i);
          await page.keyboard.press("Escape");
          await policyDialog.waitFor({ state: "hidden" });
        } else {
          // 390x844 mobile bottom sheet <= 78dvh + Inspector modals
          await page.getByRole("button", { name: /Open transcript and inspector drawer/i }).click();
          const close = page.getByRole("button", { name: /Close drawer/i });
          await close.waitFor();
          const sheet = await close.evaluate(
            (element) => element.closest("section")?.getBoundingClientRect().height ?? 0
          );
          assert.ok(sheet <= height * 0.78 + 1, `mobile sheet exceeded 78dvh: ${sheet}`);

          await page.getByRole("tab", { name: "Inspector" }).click();
          await page.getByRole("button", { name: /System Architecture & Cost/i }).click();
          const architectureDialog = page.getByRole("dialog", { name: "A small, replaceable stack" });
          await architectureDialog.waitFor();
          await page.keyboard.press("Escape");
          await architectureDialog.waitFor({ state: "hidden" });

          await page.getByRole("button", { name: /Policy §1\.1/i }).first().click();
          const policyDialog = page.getByRole("dialog", { name: /Ask before personal care|Consent Before Care/i });
          await policyDialog.waitFor();
          await page.keyboard.press("Escape");
          await policyDialog.waitFor({ state: "hidden" });
          await close.click();
        }

        // View 3: Safety Pause Overlay (Warm Sage-Mist, zero icy-blue #F2F6F9)
        await page.getByRole("button", { name: /Open Safety Pause/i }).click();
        await page.getByRole("heading", { name: /A moment for you\./i }).waitFor();
        await assertNoTopSimulationBanner(page, `View 3 (${width}x${height})`, {
          allowFooter: false,
        });
        await assertNoHorizontalOverflow(page, width, `View 3 (${width}x${height})`);
        const safetyTheme = await page.evaluate(() => {
          const root = document.querySelector(".safety-page") as HTMLElement | null;
          if (!root) return null;
          const style = getComputedStyle(root);
          const icyBlueHit = [root, ...root.querySelectorAll("*")].some((el) => {
            const s = getComputedStyle(el);
            return (
              s.backgroundColor === "rgb(242, 246, 249)" ||
              s.backgroundImage.includes("242, 246, 249")
            );
          });
          return {
            backgroundColor: style.backgroundColor,
            backgroundImage: style.backgroundImage,
            icyBlueHit,
          };
        });
        assert.ok(safetyTheme, "expected .safety-page container");
        assert.equal(safetyTheme.icyBlueHit, false, "View 3 must not use icy-blue #F2F6F9");
        assert.ok(
          safetyTheme.backgroundImage.includes("236, 242, 240"),
          `View 3 must use Warm Sage-Mist #ECF2F0: ${safetyTheme.backgroundImage}`
        );
        await page.getByRole("button", { name: /Resume/i }).click();

        // View 4: Debrief Report
        await page.getByRole("button", { name: /^(End|End Session & Get Feedback)$/ }).click();
        await page.getByRole("heading", { name: /Gentle, Unhurried Care Opening/i }).waitFor();
        await assertNoTopSimulationBanner(page, `View 4 (${width}x${height})`, {
          allowFooter: false,
        });
        await assertNoHorizontalOverflow(page, width, `View 4 (${width}x${height})`);
        await page.getByRole("img", { name: /8\.3 out of 10/i }).waitFor();
        const debriefText = await page.locator("main").innerText();
        assert.match(debriefText, /8\.5 \/ 10/);
        assert.match(debriefText, /8\.2 \/ 10/);
        assert.match(debriefText, /8\.1 \/ 10/);

        // Expand all 3 Evidence & Scoring Basis toggles and ensure zero "No quote" boxes
        const evidenceToggles = page.getByRole("button", { name: /Evidence & Scoring Basis/i });
        const toggleCount = await evidenceToggles.count();
        assert.equal(toggleCount, 3, "expected 3 pillar Evidence & Scoring Basis toggles");
        for (let idx = 0; idx < toggleCount; idx += 1) {
          await evidenceToggles.nth(idx).click();
        }
        assert.doesNotMatch(
          await page.locator("main").innerText(),
          /No quote was returned|No quote was included|No quote/i
        );

        // Clickable policy pill in View 4 opens PolicyBasisModal
        await page
          .getByRole("button", { name: /Inspect policy basis: Consent Before Care \(§1\.1\)/i })
          .click();
        const debriefPolicyModal = page.getByRole("dialog", { name: /Ask before personal care|Consent Before Care/i });
        await debriefPolicyModal.waitFor();
        assert.match(await debriefPolicyModal.innerText(), /0–10 Scoring Rubric Criteria/i);
        await page.keyboard.press("Escape");
        await debriefPolicyModal.waitFor({ state: "hidden" });

        // View 5: Full Conversation Review (pt-6 top alignment + Memory filter)
        const reviewButton = page.getByRole("button", {
          name: "View Full Transcript",
          exact: true,
        }).first();
        await reviewButton.click();
        await page.getByText(/Session Transcript/i).waitFor();
        await assertNoTopSimulationBanner(page, `View 5 (${width}x${height})`, {
          allowFooter: false,
        });
        await assertNoHorizontalOverflow(page, width, `View 5 (${width}x${height})`);

        const reviewAlignment = await page.evaluate(() => {
          const header = document.querySelector(".review-page header") as HTMLElement | null;
          const main = document.querySelector(".review-page main") as HTMLElement | null;
          const intro = document.querySelector(".review-page .review-intro") as HTMLElement | null;
          if (!header || !main || !intro) return null;
          const mainStyle = getComputedStyle(main);
          return {
            alignContent: mainStyle.alignContent,
            paddingTop: parseFloat(mainStyle.paddingTop),
            topGap: intro.getBoundingClientRect().top - header.getBoundingClientRect().bottom,
          };
        });
        assert.ok(reviewAlignment, "expected View 5 header, main, and .review-intro");
        assert.ok(
          ["start", "flex-start", "flow-start"].includes(reviewAlignment.alignContent),
          `View 5 main must be top-aligned (content-start): ${reviewAlignment.alignContent}`
        );
        assert.ok(
          reviewAlignment.paddingTop >= 20 && reviewAlignment.topGap <= 110,
          `View 5 has unexpected vertical void: ${JSON.stringify(reviewAlignment)}`
        );

        const memoryTab = page.getByRole("tab", { name: /^Memory \(/ });
        await memoryTab.click();
        assert.equal(await memoryTab.getAttribute("aria-selected"), "true");
        await page.getByText(/Captured Memory Anchors/i).waitFor();
        await page.getByText(/★ Memory Recalled/i).first().waitFor();
        await page.getByRole("tab", { name: /^All \(/ }).click();

        const reviewBack = page.getByRole("button", { name: /Back to Feedback/i });
        await reviewBack.click();
        await page.getByRole("heading", { name: /Gentle, Unhurried Care Opening/i }).waitFor();

        // Return to View 1 via Practice Again and verify local persistence + Saved Debrief + inline Clear
        await page.getByRole("button", { name: "Practice Again", exact: true }).click();
        await page.getByRole("heading", { name: /Good care begins/i }).waitFor();
        await page.getByRole("button", { name: /Options/i }).click();
        assert.equal(
          await page.getByLabel("Visit Memory").locator('option[value="continue"]').isDisabled(),
          false,
          "Continue Next Visit should unlock after completing a session with captured cues"
        );
        await page.getByLabel("Visit Memory").selectOption("continue");
        await page.getByText(/Carries over 2 cues/i).waitFor();
        await page.getByText(/Past Local Runs \(1\)/i).waitFor();
        await page.getByRole("button", { name: /View saved debriefs/i }).click();
        await page.locator("details summary").first().click();
        await page.getByText(/8\.3 \/ 10/).first().waitFor();
        await page.getByRole("button", { name: /Open Full Debrief/i }).click();
        await page.getByRole("heading", { name: /Gentle, Unhurried Care Opening/i }).waitFor();
        await page.getByRole("button", { name: "View Full Transcript", exact: true }).first().click();
        await page.getByText(/Session Transcript/i).waitFor();
        await page.getByRole("button", { name: "Practice Again", exact: true }).click();
        await page.getByRole("heading", { name: /Good care begins/i }).waitFor();
        await page.getByRole("button", { name: /Options/i }).click();
        await page.getByRole("button", { name: /Clear Local Data/i }).click();
        await page.getByRole("button", { name: /Confirm clear/i }).click();
        await page.getByText(/Past Local Runs \(0\)/i).waitFor();
        assert.equal(
          await page.getByLabel("Visit Memory").locator('option[value="continue"]').isDisabled(),
          true,
          "Continue Next Visit must disable again after clearing local data"
        );

        await page.waitForFunction(
          () => [...document.querySelectorAll("img")].every((img) => img.complete && img.naturalWidth > 0),
          null,
          { timeout: 5000 }
        ).catch(() => undefined);

        const brokenImages = await page.locator("img").evaluateAll((images) =>
          images
            .filter((image) => {
              const element = image as HTMLImageElement;
              return !element.complete || element.naturalWidth === 0;
            })
            .map((image) => (image as HTMLImageElement).currentSrc || image.getAttribute("src"))
        );
        assert.deepEqual(brokenImages, [], "all images must load");
        const unhandledRejections = await page.evaluate(
          () =>
            (window as Window & { __carevoiceUnhandledRejections?: string[] })
              .__carevoiceUnhandledRejections ?? []
        );
        assert.deepEqual(
          unhandledRejections,
          [],
          "browser must not emit unhandled promise rejections"
        );
        assert.deepEqual(errors, []);
        console.log(`${width}x${height}: PASS`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
