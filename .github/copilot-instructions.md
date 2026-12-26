# GitHub Copilot Instructions — MediaBulkArchiver

Always follow **[`AGENTS.md`](../AGENTS.md)** and **[`docs/AI_OPERATIONS_PLAYBOOK.md`](../docs/AI_OPERATIONS_PLAYBOOK.md)** when editing this repository.

## Quick Rules
- Never commit `.env`, API keys, tokens, or GitHub PATs (nor store PATs in `.git/config`).
- Preserve the isolated Supabase `mba` schema and `mba-cloud-vault` bucket.
- Never write literal phone numbers, `"Choice Properties"`, `"for rent"`, `"move-in ready"`, `"bad credit ok"`, `"no credit check"`, `"guaranteed"`, `"call"`, `"cheap"`, `"affordable"`, `"below market"`, spam tags (`#fyp`/`#viral`), or the disallowed public-comment restriction phrase (blocked by `validatePropertyPostPlan` in `server/postComposer.ts`).
- Keep `server/videoGuard.ts` safety checks (realtor outro auto-trim, opening text shield, speech mute guard, `<11.5s` quarantine) active for all prepared videos.
- Keep highest TikTok-safe video quality in `server/videoPrep.ts`: system `/usr/bin/ffmpeg` (has `drawtext`), `1080×1920`, Lanczos scaling, adaptive `hqdn3d`/`cas` for older/soft clips vs clean `cas` for crisp 1080p clips, `libx264` High L4.1/4.2, `-preset medium -crf 18`, BT.709 SDR tags, `48 kHz 192k` AAC, `-map_metadata -1`, `+faststart`, and always render from `{ useRaw: true }`.
- When updating price, beds, baths, or city on a scheduled post, re-render the video AND replace the Buffer post atomically (create new -> verify -> delete old).
- Buffer GraphQL `filter: { status: [scheduled] }` requires an unquoted enum literal.
- Verify with `npm run lint` (`tsc --noEmit`) and `npm run build` (`vite build`).
