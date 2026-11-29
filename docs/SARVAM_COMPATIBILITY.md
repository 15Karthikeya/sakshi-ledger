# Sarvam compatibility evidence

Pinned runtime: livekit-agents and livekit-plugins-sarvam 1.8.12, inspected 29 November 2026.
Native constructor tests use synthetic credentials and make no inference requests.

- Normal STT accepts model=saaras:v4 or saaras:v3, language and mode=codemix.
  It advertises streaming and interim results; VAD remains the session endpointing policy.
- STTRealtime is a different constructor. In this installed version it accepts language,
  mode and endpointing, but no model keyword. Its REALTIME_MODEL is saaras:v3-realtime.
  Current online documentation describes newer options; installed compatibility wins.
- TTS accepts target_language_code, model and speaker. Native streaming is retained.
  Bulbul v3 speaker names and v4 Flash names are disjoint. The catalog's voice lists
  were checked against the installed models.py; v4 voices must match the selected language.
- SARVAM_API_KEY is backend-only in the root private `.env`; the Python provider
  consumes it. No browser REST adapter or Node Sarvam inference proxy remains.

Official references:
- https://docs.livekit.io/agents/models/stt/sarvam/
- https://docs.livekit.io/agents/models/tts/sarvam/
- https://docs.livekit.io/reference/python/livekit/plugins/sarvam/index.html
- https://docs.sarvam.ai/api/api-guides-tutorials/models/bulbul

These checks establish adapter/model/option compatibility, not account entitlement,
authentication success, live code-switching quality or measured audio latency.
