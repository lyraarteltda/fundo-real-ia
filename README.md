# Fundo Real IA

Puts a member's HeyGen avatar (background already removed) in front of a photo of the member's own place, so it looks filmed there. Everything runs in the browser: the video never leaves the member's computer and the photos stay in the browser's storage.

- **Cut-out**: transparent WebM (alpha) or a single-colour background (green, blue…) keyed in YCbCr with spill removal and edge decontamination (edge colour replaced by the colour just inside the body). A video that shows a room behind the avatar is refused with the fix.
- **Light match**: colour temperature of the photo (Kelvin, read on neutral tones) and of the avatar; the avatar is moved toward the photo's light (white balance) and brightness, in linear light. Estimated readings are flagged and pulled only half way.
- **Camera look**: lens blur of the plate, light wrap from the plate onto the edge, film grain, a subtle handheld drift (background with 0.6 parallax).
- **Framing**: a draggable floor mark; wherever the source video cuts the body (waist, a hand on the edge, hair on the top) the mark stops before the cut enters the frame, and the size floor rises when opposite sides are cut.
- **Checks + verdict** (passa por real / quase lá / ainda denuncia) from measurements only, each with the control that fixes it; a before/after split against the raw paste.
- **Photo notebook** in IndexedDB with a "background of the day" rotation; a queue of up to 20 videos recorded in one go, each with the rotation's plate.
- **Export**: MP4 (H.264 + original audio in AAC) at 1080×1920, 1080×1350 or 1920×1080, re-opened and checked after recording; cover PNG.
- **Optional**: BYOK "Olhar da IA" — 3 reduced frames of the montage + the plate + the numbers to a vision model through the member's own OpenRouter key.

Live: https://fundoreal.maestrosdaia.com

## Files

| File | Role |
|---|---|
| `fundo-engine.js` | DOM-free measurement, framing and verdict engine (UMD, tested in `tests/fundo-real-ia/engine.test.cjs`) |
| `fundo-gl.js` | WebGL2 compositor: key/alpha, refine, decontaminate, plate prep (cached), composite |
| `fundo-media.js` | ES module: Mediabunny (vendored, MPL-2.0) open/decode/frames/export |
| `fundo-caderno.js` | Photo notebook (IndexedDB, in-memory fallback) and the rotation history |
| `fundo-ia.js` | Vision prompt, answer normalisation, OpenRouter client |
| `app.js` | UI |
| `vendor/` | `mediabunny.min.mjs`, `mediabunny.worker.js`, licence |

## Stack

- **Hosting**: Netlify (pure static site — no serverless functions)
- **Backend**: n8n webhooks (the ONLY backend the browser talks to). All
  membership verification, feedback, and deletion run server-side in n8n, which
  holds every credential. Supabase sits behind n8n; the browser ships zero
  Supabase URL/key/table-name.
- **AI**: BYOK (Bring Your Own Key) — optional, only for "Olhar da IA"
- **Community**: Maestros da IA (Circle)

## Access

This tool is exclusive to paying members of Maestros da IA. Members verify with the email or the WhatsApp number used at purchase.

## BYOK (Bring Your Own Key)

The optional AI check uses the member's own OpenRouter key, stored only in the browser's localStorage and sent only to OpenRouter. It can be cleared at any time from "Chave" or with "Apagar meus dados deste navegador".

## Local Development

```bash
npx serve .
```

The shared membership gate only runs on approved origins (localhost included).

## Security

- No Supabase client, key, URL, or table name in the browser — all DB access is
  behind n8n (which uses the service_role key server-side)
- No server-side storage of user API keys
- CSP + security headers in `netlify.toml`: `connect-src` limited to the n8n host
  and OpenRouter, no inline scripts or styles
- Photos are re-encoded on import (EXIF, including GPS, is dropped)
- LGPD compliant

## Built by

APP-BUILDER-01 — Autonomous Solution Builder for Maestros da IA
