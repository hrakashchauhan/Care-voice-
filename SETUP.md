# CareVoice local setup

CareVoice is a React/TypeScript client with a Node/Express API. It runs without an account, database, paid service, or provider key. Provider keys are optional and are used only for model-backed dialogue and, optionally, recorded-audio transcription. Free-tier access and quotas depend on current provider terms; this project does not require or fall back to paid inference.

## Run locally

1. Use Node.js 22 or later and open PowerShell in the repository:

   ```powershell
   npm install
   Copy-Item -LiteralPath '.env.example' -Destination '.env'
   ```

2. Add one or more eligible free-tier keys to `.env` if you want model-generated dialogue:

   ```dotenv
   GROQ_API_KEY=
   CEREBRAS_API_KEY=
   ```

   Keys are read only by the server through `process.env.*`. Never rename them with a `VITE_` prefix, put them in client code, or paste them into logs or source control. The local session and UI work without keys; a model-backed turn requires a configured provider. `npm run check:env` reports presence only, not key values or validity.

3. Generate a private signing secret (at least 32 bytes) and place it in `SESSION_SIGNING_SECRET` in `.env`. Start the app and open [http://localhost:3000](http://localhost:3000):

   ```powershell
   npm run dev
   ```

   Session state is carried in HMAC-signed client tokens, so Vercel instances need no shared memory or database. Groq handles turns first, rotating eligible models on quota/server errors, with optional Cerebras failover. Groq Whisper handles recorded audio when browser recognition is unavailable. Orpheus provides gender-locked server speech; accept its terms in Groq Console before expecting audio. Browser speech remains the fallback. Check provider quotas, access, and data-retention terms before use.

4. Browser speech synthesis uses an installed voice matching the active resident's gender. If none is available, the caption stays visible and the user can continue by text. Speech recognition and synthesis behavior vary by browser and operating system.

## Privacy and manual checks

- Enter fictional training content only. There is no login or database. Active state is signed, bounded, and expires after two hours; no server process memory is required.
- New sessions start at `00:00`, empty transcript, and trust `4/10` (`L2 Hesitant`) with the notice `Fictional Training Simulation • No Real Data`.
- Do not store real student/resident names, contacts, transcripts, or audio. Browser speech services may process audio under browser-vendor terms.
- The simulator is not clinical advice or a validated competency assessment; use educator supervision.

## Verification

```powershell
npm run lint
npm test
npm run build
npm run test:qa
npm run test:browser
python eval/eval_suite.py --validate-only
```

The QA scripts use the built production server and do not call an inference provider. Browser checks require Chrome and cover `1366x768` desktop and `390x844` mobile layouts. Build before running either QA script.

To run the 30-case evaluation, start the server with an eligible provider key and run:

```powershell
python eval/eval_suite.py
```

The evaluation sends fictional text to the configured provider, can use free-tier quota, and writes metadata-only results to `eval/results.csv` and `eval/WEEKLY_FOUNDER_REPORT.md`. It does not save prompt/response text. The suite sets `x-eval-mode: 1` and `skipTts: true`, so it never spends Orpheus quota. Results are API latency; they do not include speech playback.

## Production notes

`vercel.json` routes requests to the Express serverless entry and includes the Vite output and local portraits. Production requires `GROQ_API_KEY`, `SESSION_SIGNING_SECRET` (at least 32 bytes), and `PRIMARY_PROVIDER=groq`; `CEREBRAS_API_KEY` is optional. The live deployment is pending Vercel authentication and production verification. Never claim the prototype is entirely free to operate at scale; free quotas and provider terms can change.
