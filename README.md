# CareVoice — Speaking with Margaret

CareVoice is a fictional, trainer-supervised aged-care communication simulation. It helps learners practice consent, dignity, and calm communication with Margaret. It is a prototype—not clinical advice, a competency assessment, or a substitute for educator supervision.

## Reviewer quick start

```powershell
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The app starts without an account, database, or provider key. Every new practice starts at `00:00`, with an empty transcript and trust `4/10` (`L2 Hesitant`). The notice is **Fictional Training Simulation • No Real Data**. Session state is process-local and disappears when the server restarts or the practice ends.

Text and voice generation require an eligible provider key for one of the optional free-tier providers. Configure keys only on the server using the instructions in [SETUP.md](./SETUP.md). Free-tier quotas, model access, and provider terms can change; the app never falls back to a paid service. Browser speech and optional local Kokoro playback are available as voice-output paths.

## Architecture

- **Client:** React, TypeScript, Vite, and Tailwind. Five state-driven views cover the brief, live studio, safety pause, debrief, and conversation review.
- **API:** Express with Zod-validated `/api/session/start`, `/api/turn`, and `/api/feedback` routes. Unknown `/api/*` routes return JSON 404s rather than the SPA.
- **Turn model:** One structured inference per turn returns the reply, tone assessment, trust delta, memory facts, and student-distress assessment. The server retrieves fictional policy clauses locally with BM25 and applies a deterministic student-only safety check.
- **Providers:** Server-only `GEMINI_API_KEY`, `GROQ_API_KEY`, and `CEREBRAS_API_KEY`; bounded recovery and failover on eligible upstream failures. Session start is deterministic and makes no model call.
- **Voice:** Browser speech recognition with selected accent locale, optional Groq transcription for recorded audio, optional q8 Kokoro ONNX in-browser speech, and Web Speech synthesis fallback. `AvatarTransport` isolates the current local audio-reactive stage from a future avatar transport.
- **Data:** No authentication, database, or cross-session persistence. Do not enter real student or resident information.

## Verify locally

```powershell
npm run lint
npm test
npm run build
npm run test:qa
npm run test:browser
python eval/eval_suite.py --validate-only
```

Browser QA requires Chrome. The browser flow checks the desktop microphone dock at `1366x768`, the mobile transcript sheet at `390x844`, the five views, zero state, and console errors. `test:qa` and `test:browser` build the production server first; run `npm run build` before them.

The 30-case Python evaluation contains 34 fictional dialogue turns plus one live debrief-quote grounding check. Start `npm run dev` in one terminal, then run `python eval/eval_suite.py` in another. It spaces inference calls by 4.5 seconds, classifies responses over 2500 ms as `slow`, and requires at least one configured inference provider. It uses free-tier quota and records metadata/latency only—not prompt or response text. See [the generated evaluation report](./eval/WEEKLY_FOUNDER_REPORT.md) and [one-page founder note](./docs/ONE_PAGE_NOTE.md).

## Honest limits

- No live provider call, quota, failover, or generated feedback is claimed as verified by local unit/UI tests.
- Browser recognition and voices vary by browser, operating system, and locale. The Kokoro model is optional and downloads model assets at runtime.
- BM25 retrieval is a small fictional policy aid, not a complete policy source or clinical knowledge base.
- Distress detection and the coaching rubric are not clinically validated. Stop and involve a trainer if a learner is distressed.
- Avatar vendor figures in the Inspector are illustrative plan math—not quotes—and exclude inference and transcription. The current `AvatarTransport` is a seam, not a WebRTC integration.
- No job description or internship evaluation rubric was supplied; assignment alignment remains unverified.

See [the baseline research scout](./docs/RESEARCH_SCOUT.md) for external-source caveats and [the demo script](./DEMO_SCRIPT.md) for a fictional walkthrough.
