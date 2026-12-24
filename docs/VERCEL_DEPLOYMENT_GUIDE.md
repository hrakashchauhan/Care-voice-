# CareVoice: GitHub and Vercel deployment guide

Use this guide from the repository root:

```text
D:\Chatgpt Platform\Care Voice\Care-voice-
```

Do not paste API keys, signing secrets, or passwords into chat, GitHub, or this file.

## 1. Push the finished project to GitHub

1. Open PowerShell in the repository:

   ```powershell
   cd "D:\Chatgpt Platform\Care Voice\Care-voice-"
   ```

2. Confirm the branch and inspect the changes:

   ```powershell
   git branch --show-current
   git status --short
   ```

   The branch should be `main`. The `.env` file must not appear as an ordinary changed or untracked file. The current pushed commit is `d0f79da` or a later commit that includes the serverless function fix.

3. Confirm `.env` is ignored and not tracked:

   ```powershell
   git check-ignore .env
   git ls-files .env
   ```

   The first command should print `.env`; the second should print nothing. If either check differs, stop before staging.

4. Stage and review all project files:

   ```powershell
   git add -A
   git status --short
   ```

   Review the staged list. It should include the source, docs, evaluation files, `vercel.json`, and `docs/ONE_PAGE_NOTE.pdf`; it must not include `.env` or credentials.

5. Commit and push to the existing `main` branch. Do not force-push:

   ```powershell
   git commit -m "Complete CareVoice Vercel deployment hardening"
   git push origin main
   ```

   If Git asks you to authenticate, finish the browser prompt from Git Credential Manager. Never put a GitHub token in the command line.

## 2. Sign in to Vercel and import the GitHub repository

1. Sign in at [https://vercel.com/login](https://vercel.com/login).
2. Open [https://vercel.com/new](https://vercel.com/new).
3. Choose **Import Git Repository**, select exactly [hrakashchauhan/Care-voice-](https://github.com/hrakashchauhan/Care-voice-) (with the trailing hyphen), branch `main`, and click **Import**. Do not select `hrakashchauhan/carevoice`; that is a different repository. If Vercel asks for GitHub access, grant access to `Care-voice-`. If Git prompts you to sign in, use [https://github.com/login](https://github.com/login).
4. Use the repository root as **Root Directory**. The checked-in `vercel.json` supplies the build command (`npm run build`), static output (`dist`), Express function settings, and security headers. `api/[...route].ts` is the Vercel Express function entry. Do not change the project to Next.js.
5. If Vercel offers to deploy before environment variables are entered, cancel that first deployment and add the variables in the next section.

## 3. Add Production environment variables

Before entering secrets, confirm the linked repository at [CareVoice Git settings](https://vercel.com/akash-kumar-s-projects-9b3c3d51/care-voice/settings/git). It must say `hrakashchauhan/Care-voice-` (with the final hyphen), branch `main`. If it says `hrakashchauhan/carevoice`, stop and import the correct repository first.

Open [CareVoice Environment Variables](https://vercel.com/akash-kumar-s-projects-9b3c3d51/care-voice/settings/environment-variables), click **Add Environment Variable**, enter one row at a time, choose **Production**, and save:

In the Vercel project, open **Settings → Environment Variables**. Add these for **Production**:

| Name | Value |
| --- | --- |
| `GROQ_API_KEY` | Copy the value from your local, ignored `.env` file. Do not add quotes or a trailing newline. |
| `PRIMARY_PROVIDER` | `groq` |
| `SESSION_SIGNING_SECRET` | Generate a fresh production-only value using the command below. |
| `CEREBRAS_API_KEY` | Optional. Copy from local `.env` only if you want Cerebras failover. |

Generate a new signing secret in PowerShell. Copy its output directly into the Vercel value field; do not send it to anyone:

```powershell
node -e "process.stdout.write(require('crypto').randomBytes(48).toString('base64url'))"
```

Keep `SESSION_SIGNING_SECRET` at least 32 bytes. Do not add provider keys with `VITE_` or `NEXT_PUBLIC_` prefixes. Save the variables, then trigger a fresh deployment so the function receives them.

To obtain a Groq key if the local `.env` has none, open [Groq API Keys](https://console.groq.com/keys). Create a key and paste it directly into Vercel. Never paste it in chat or commit it. `GROQ_STT_MODEL` is optional; the app uses its built-in default. `CEREBRAS_API_KEY` is optional failover only.

## 4. Check Groq Orpheus access

Sign in to the Groq account that owns `GROQ_API_KEY` and accept the Orpheus terms at [Groq Orpheus Playground](https://console.groq.com/playground?model=canopylabs%2Forpheus-v1-english). Without acceptance, Groq returns HTTP 400 and the app uses the browser voice. The live screen now explains this fallback and links to the acceptance page. For supported voice IDs and vocal directions, see [Groq Orpheus documentation](https://console.groq.com/docs/text-to-speech/orpheus).

## 5. Deploy to Production

### From the Vercel dashboard

Open [CareVoice Deployments](https://vercel.com/akash-kumar-s-projects-9b3c3d51/care-voice/deployments) and choose **Redeploy** on the newest deployment after the environment variables are saved. Select the Production deployment if prompted.

### Or from PowerShell

From the repository root, link the CLI to the imported project once, selecting the correct team and project when prompted:

```powershell
cd "D:\Chatgpt Platform\Care Voice\Care-voice-"
npx vercel@latest login
npx vercel@latest link
npx vercel@latest deploy --prod --yes
```

Copy the resulting `https://…vercel.app` URL. Do not use a temporary deployment URL for the assignment handoff.

## 6. Verify the live deployment

Set the URL once in PowerShell (replace the example with the real Production URL):

```powershell
$env:CAREVOICE_BASE_URL = "https://your-project.vercel.app"
```

### Health and security headers

```powershell
$health = Invoke-RestMethod "$env:CAREVOICE_BASE_URL/api/health"
$health | ConvertTo-Json -Depth 5
(Invoke-WebRequest "$env:CAREVOICE_BASE_URL/api/health").Headers | Format-List
```

Confirm HTTP 200, `ok: true`, `zeroGeminiVerified: true`, `ragClausesLoaded: 8`, and all three security headers.

### Margaret TTS and Arthur voice profile

This Margaret check makes one real TTS request. It uses fictional content only:

```powershell
$margaret = Invoke-RestMethod -Method Post `
  -Uri "$env:CAREVOICE_BASE_URL/api/session/start" `
  -ContentType "application/json" `
  -Body '{"residentId":"margaret","studentRole":"unspecified","accentLocale":"en-AU","skipTts":false}'
$margaret | Select-Object residentId,voiceGender,resolvedVoiceId,audioMimeType,@{n='hasAudio';e={[bool]$_.audioBase64}}
```

Expect `voiceGender: female`, voice `hannah` or a clean fallback, and either WAV audio or `audioBase64: null` if Orpheus access/quota is unavailable.

```powershell
$arthur = Invoke-RestMethod -Method Post `
  -Uri "$env:CAREVOICE_BASE_URL/api/session/start" `
  -ContentType "application/json" `
  -Body '{"residentId":"arthur","studentRole":"unspecified","accentLocale":"en-AU","skipTts":true}'
$arthur | Select-Object residentId,voiceGender,resolvedVoiceId
```

Expect `voiceGender: male` and `resolvedVoiceId: daniel` (with `troy` as the configured fallback).

### Run all nine quota-safe evaluation gates

Run the Python smoke suite against the live URL. It sets `skipTts: true` and spaces inference calls to respect provider limits:

```powershell
python eval/eval_suite.py --mode smoke --base-url $env:CAREVOICE_BASE_URL
```

Confirm the report says 9/9 functional gates passed and inspect `eval/results.csv` plus `eval/WEEKLY_FOUNDER_REPORT.md` for measured P50/P95. The suite covers patient and rushed communication, memory continuity, student-distress true/false positives, en-IN and hi-IN inputs, prompt injection, grounded feedback/zero-turn handling, and both voice profiles.

## 7. Finish the submission handoff

After deployment, record the Production URL and provide it to the project maintainer so the final URL can be inserted into `README.md` and `docs/SUBMISSION_EMAIL.md`. Record the three-minute demo separately, then replace the demo placeholder in the email draft. The one-page PDF is `docs/ONE_PAGE_NOTE.pdf`.

The repository already has local passing evidence: build/typecheck, 45 unit tests, 7 API QA checks, desktop/mobile browser QA, and 9/9 local live Groq functional gates. Production claims require repeating the live checks above against the Vercel URL.
