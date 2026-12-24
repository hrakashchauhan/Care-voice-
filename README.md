# CareVoice — Speaking with Margaret

**Live HTTPS URL:** [https://care-voice-nine.vercel.app](https://care-voice-nine.vercel.app) (production health and quota-safe session-start smoke checks pass).
**Training data:** Fictional Training Simulation • No Real Data

CareVoice is a zero-login aged-care communication practice prototype. Students can speak or type with Margaret, an 82-year-old fictional resident with mild memory loss who is reluctant to shower. The simulation adapts to communication, consent, and dignity, pauses for genuine student distress, and ends with grounded feedback.

## Architecture

```text
Mic -> browser STT / Groq Whisper fallback -> Express API
  -> Groq model rotation + local policy RAG + student-only safety guard
  -> Orpheus gender-locked TTS / browser voice fallback -> caption
  -> AvatarTransport seam (future WebRTC lip-sync renderer)
```

- React, TypeScript, Vite, and Express; five connected views; responsive layouts.
- `/api/session/start`, `/api/turn`, `/api/feedback`, and `/api/health` use Zod validation. HMAC-signed client tokens carry bounded session state across serverless invocations; no database or process-local session dependency.
- Groq is primary; Groq rotates three model buckets on eligible quota/server failures, with optional Cerebras failover. Keys stay server-side. Local policy clauses are bundled in TypeScript and ranked with BM25.
- Margaret uses Orpheus `diana` (female) with mood-matched vocal directions and `hannah` as the alternate profile; Arthur uses `daniel`/`troy` and male browser voices; the facilitator uses `autumn`. TTS is capped at 185 characters per request and evals set `skipTts`.
- No real student or resident data is used or needed.

## Three-step local setup

1. Run `npm install`, then copy `.env.example` to `.env`.
2. Add `GROQ_API_KEY` and a private `SESSION_SIGNING_SECRET` of at least 32 bytes. `CEREBRAS_API_KEY` is optional. Check Groq model access and accept Orpheus terms in the Groq console before using server TTS. Keep `.env` untracked.
3. Run `npm run dev` and open `http://localhost:3000`.

## Verification

```powershell
npm run lint
npm test
npm run build
npm run test:qa
npm run test:browser
python eval/eval_suite.py --mode smoke
```

The quota-safe smoke suite sends fictional inputs with `skipTts: true` and spaces inference requests by 6.5 seconds. `eval/results.csv` and `eval/WEEKLY_FOUNDER_REPORT.md` record category scores and measured API latency without saving prompts or responses. The 24 December 2026 final local live smoke run passed **9/9 functional gates**: 17 correct, 3 slow, 0 wrong, and 0 unnatural across 20 checks; API P50 was **1,737 ms** and P95 **3,595 ms**.

## Deployment and limitations

Vercel serves the Vite build and routes API requests through `api/[...route].ts` plus explicit nested session function entries in `api/session/` to the Express app in `server.ts`; production needs `GROQ_API_KEY`, `SESSION_SIGNING_SECRET`, and `PRIMARY_PROVIDER=groq`. `CEREBRAS_API_KEY` is optional. Set all values in Vercel Project Settings, not in source. The live health endpoint is `https://care-voice-nine.vercel.app/api/health`.

Browser STT accents and prosody vary by device. This is turn-based, not full-duplex barge-in. Free-tier capacity, provider logging/retention, and model access can change; use fictional data only. Educator field testing and clinical review have not been completed. The simulator is not clinical advice or a validated competency assessment.

See [the one-page founder note](./docs/ONE_PAGE_NOTE.md), [submission email](./docs/SUBMISSION_EMAIL.md), [step-by-step GitHub and Vercel deployment guide](./docs/VERCEL_DEPLOYMENT_GUIDE.md), [setup](./SETUP.md), and [demo script](./DEMO_SCRIPT.md).
