# Lightweight repository patterns

Patterns reviewed for CareVoice on 24 December 2026. These are design references only; no upstream runtime or copied implementation was added.

## Pipeline and transport

- **Pipecat** separates audio transport and processing stages. Keep CareVoice stages explicit: browser STT/Whisper → policy retrieval + structured turn → Orpheus/browser TTS. Preserve `AvatarTransport` as the future WebRTC seam; do not add a media server to this prototype.
- **LiveKit Agents** uses explicit agent handoffs and context transfer. CareVoice uses an even smaller deterministic Persona → Simulation Facilitator transfer: student-only distress is checked before inference, facilitator reply replaces resident speech, and the signed session state carries the pause across instances.

## Scenario and verification

- **pgai voice patient simulator** frames a fictional patient as a structured scenario and separates scripted practice context from evaluation evidence. CareVoice keeps resident, role, locale, and scenario state explicit and grades cases with stable IDs.
- Preserve transcript evidence as data: the debrief server verifies every proposed quote against actual transcript lines and attaches exact fictional policy clause IDs. A missing quote stays empty; no seed transcript is used.
- **Promptfoo** and **Garak** use targeted probes rather than broad, unbounded scans. Keep focused cases for role override, system-prompt extraction, encoded injection, student-distress true positives, and resident-distress false positives. Run them with `skipTts` and fixed request budgets.

## Optional local speech

- **Kokoro ONNX / kokoro-js** offers local browser TTS, but loading model and runtime assets can be large and device-dependent. Keep it out of the initial bundle; evaluate only as a lazy-loaded, gender-mapped fallback after measuring first-use download, memory, and mobile behavior. Current fallback is the browser's installed matching-gender voice.

## Sources

- [Pipecat pipeline](https://docs.pipecat.ai/pipecat/learn/pipeline) · [LiveKit handoffs](https://docs.livekit.io/agents/logic/agents-handoffs/)
- [Voice patient simulator](https://github.com/salah-eddine-cherif/pgai-voice-patient-simulator) · [Promptfoo](https://github.com/promptfoo/promptfoo) · [Garak prompt injection probes](https://github.com/NVIDIA/garak/blob/main/garak/probes/promptinject.py)
- [Kokoro ONNX model](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) · [kokoro-js](https://github.com/hexgrad/kokoro)
