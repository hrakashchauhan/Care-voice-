# CareVoice permanent rules

- Never use Google generative AI APIs, their SDKs, model IDs, or API keys.
- Never require paid APIs, credit cards, authentication, or an external database.
- Keep provider credentials exclusively in server environment variables.
- Never add seeded transcripts, placeholder identities, sample contacts, or fake session events.
- Use fictional training data only; do not persist real learner or resident data.
- Load only the active resident's persona for a request.
- Lock Orpheus and browser fallback voices to resident gender; facilitator uses `autumn`.
- Keep each static persona/task instruction as an unchanged system-message prefix; dynamic session content follows it.
- Automated evaluation must set `skipTts: true` and `x-eval-mode: 1`; never spend TTS quota in eval mode.
- Keep APIs stateless across serverless invocations; do not depend on process-local session state for correctness.
- Bundle policy clauses in TypeScript; do not read policy files at runtime.
- Keep request, text, audio, history, and output sizes bounded.
- Validate external input and provider output. Strip model reasoning and markdown fences before Zod validation.
- Distress routing must attribute distress to the student; resident emotion is not student distress.
- Cite only fictional policy clauses and verbatim transcript evidence that the server verifies.
- Run the repository's typecheck, unit tests, build, and QA checks after relevant changes.
