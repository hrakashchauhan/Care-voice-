import assert from "node:assert/strict";
import { withServer } from "./qa-server.ts";

const checks: Array<[string, () => Promise<void>]> = [];

await withServer(async (base) => {
  checks.push(
    ["Health and static app", async () => {
      const health = await (await fetch(`${base}/api/healthz`)).json();
      assert.deepEqual(health, { status: "ok", sessionStorage: "signed-client-token" });
      const html = await (await fetch(base)).text();
      assert.match(html, /CareVoice|root/);
      const assets = [...html.matchAll(/src="(\/assets\/[^"]+\.js)"/g)];
      assert.ok(assets.length > 0);
      const bundle = await Promise.all(assets.map(async ([, url]) => (
        await (await fetch(`${base}${url}`)).text()
      )));
      assert.doesNotMatch(bundle.join("\n"), /GOOGLE_API_KEY|GROQ_API_KEY|CEREBRAS_API_KEY/);
    }],
    ["Unauthenticated zero-state session start", async () => {
      const response = await fetch(`${base}/api/session/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ residentId: "margaret", studentRole: "unspecified", accentLocale: "en-AU", skipTts: true }),
      });
      assert.equal(response.status, 200);
      const session = await response.json();
      assert.equal(session.trustScore, 4);
      assert.equal(session.elapsedSeconds, 0);
      assert.deepEqual(session.transcript, []);
      assert.deepEqual(session.memoryFacts, []);
      assert.equal(session.turnCount, 0);
    }],
    ["Invalid request schemas rejected", async () => {
      const response = await fetch(`${base}/api/session/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ residentId: "unknown", studentRole: "unspecified", accentLocale: "en-AU", skipTts: true }),
      });
      assert.equal(response.status, 400);
    }],
    ["No turn inference on session start", async () => {
      const before = await (await fetch(`${base}/api/session/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ residentId: "margaret", studentRole: "unspecified", accentLocale: "en-AU", skipTts: true }),
      })).json();
      assert.equal(typeof before.openingLine, "string");
      assert.equal(before.provider, null);
      assert.equal(before.fallbackUsed, false);
    }],
    ["Empty session feedback is rejected before inference", async () => {
      const started = await (await fetch(`${base}/api/session/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ residentId: "margaret", studentRole: "unspecified", accentLocale: "en-AU", skipTts: true }),
      })).json();
      const feedback = await fetch(`${base}/api/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: started.sessionId, sessionToken: started.sessionToken }),
      });
      assert.equal(feedback.status, 422);
      assert.match((await feedback.json()).error, /captured student turn is required/i);
    }],
    ["Signed session token validates after finish", async () => {
      const started = await (await fetch(`${base}/api/session/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ residentId: "margaret", studentRole: "unspecified", accentLocale: "en-AU", skipTts: true }),
      })).json();
      const finished = await fetch(`${base}/api/session/finish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: started.sessionId, sessionToken: started.sessionToken }),
      });
      assert.equal(finished.status, 204);
      const feedback = await fetch(`${base}/api/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: started.sessionId, sessionToken: started.sessionToken }),
      });
      assert.equal(feedback.status, 422);
    }],
    ["Unknown routes do not expose provider configuration", async () => {
      const response = await fetch(`${base}/api/not-a-route`);
      assert.equal(response.status, 404);
      assert.doesNotMatch(await response.text(), /API_KEY|SUPABASE/);
    }],
  );

  for (const [index, [name, run]] of checks.entries()) {
    try {
      await run();
      console.log(`${index + 1} PASS ${name}`);
    } catch (error) {
      console.error(`${index + 1} FAIL ${name}: ${error instanceof Error ? error.message : "unknown error"}`);
      process.exitCode = 1;
    }
  }
});
