# AGENTS.md — MediaBulkArchiver AI Agent Constitution

Read **[`docs/AI_OPERATIONS_PLAYBOOK.md`](./docs/AI_OPERATIONS_PLAYBOOK.md)** BEFORE editing code, scheduling posts, modifying video pipelines, updating prices/captions, or pushing to GitHub. This file summarizes the non-negotiable rules every AI agent MUST follow automatically without asking the user to repeat them.

## 1. Core Identity & Active Accounts
- **Repo:** MediaBulkArchiver (`React 19 + Vite + Tailwind v4` + `Express server.ts` on port `3000`).
- **Permanent Source Blocklist:** **NEVER** scrape, download, save, or schedule anything from **`@therealtyinfluence_htx`** (`36` posts — owner already posted clips from it on `@rentagainwithchoi`). Enforced in `BLOCKED_SOURCE_HANDLES` (`server/postComposer.ts`), `startCloudVaultSaveJob()`, and `server/autoRefillService.ts`.
- **Permanent State & Vault:** Supabase isolated **`mba` schema** + private **`mba-cloud-vault`** bucket. Never touch `public`, `auth`, or sibling schemas.
- **Active Buffer TikTok Channels & Dedicated Lanes (free tier = max 10 queued/channel):**
  - `choiceproperties0` (`6b2f394001be4a856c00a007`) — geo-pod **`tx_okc`** (OK + TX normal discovery, `3/day`), source **`@erikvazquezrealestate`** (`oldest → newest`), **Standard pricing**, stagger **`+0m`**
  - `rentagainwithchoi` (`6b2fa1f901be4a856c0648e8`) — **Main Second-Chance Engine (`rentagain_sc`)**: pulls **`newest → oldest`** (`1080×1920` VP9 DASH) from **`@therealtyinfluence_atx` (`56` posts)** + **`@therealtyinfluence` (`57` posts)** (skip `$700k+` mansion builds!). Featured tour cities span TX big cities (`Dallas, Houston, San Antonio, Fort Worth, Austin`), `Charlotte, NC`, and `Oklahoma City, OK` while acceptance copy & `info_awareness` cards stay **nationwide** (never restricting who or where we help). Daily mix: **`2 Property Video Tours + 1 info_awareness bold text-card post`**. Uses **Value-Tier pricing** (`$895+` floor), stagger **`+20m`**.
  - `choicerentalsolutions1` (`6b2fa15401be4a856c063fdb`) — geo-pod **`sunbelt_se`** + `Kansas City` (`2 discovery + 1 second_chance`), source **`@erikvazquezrealestate`** (`oldest → newest`), **Standard pricing**, stagger **`+40m`**.

## 2. Non-Negotiable Safety, Compliance & Copy Rules
1. **Never write literal phone digits, brand name `"Choice Properties"`, `"for rent"`, `"move-in ready"`, `"no application fee"`, `"no credit check"`, `"bad credit ok"`, `"guaranteed"`, `"call"`, `"cheap"`, `"affordable"`, `"below market"`, `"everyone qualifies"`, `"fast approval"`, or spam hashtags (`#fyp`, `#foryou`, `#viral`, `#trending`, `#pov`).**
2. **Never include the disallowed public-comment restriction phrase** anywhere in code, docs, captions, overlays, or replies (already enforced by regex in `server/postComposer.ts` → `validatePropertyPostPlan`).
3. **Never write emojis inside Reach v2 overlays or main captions.**
4. **Always run `validatePropertyPostPlan()`** after generating or editing any post plan.
5. **Direct, confident acceptance tone + overlay safety:**
   - **Property Video Tours:** keep `"eviction / broken lease / bad credit"` out of burned-in pixel overlays (`"Second-chance homes available"`, `"Dedicated fresh-start homes"`). In **Discovery** slots keep flexible-screening language ONLY in `pinnedComment`; in **Second-Chance** captions state directly and confidently that dedicated options **accept past evictions and broken leases** (never wishy-washy *"we'll see if we can help"* hedging, and never banned guarantees like `"guaranteed"` / `"everyone qualifies"` / `"fast approval"`).
   - **`info_awareness` posts (Slot 3 of `@rentagainwithchoi` 2+1 mix):** render an editorial dark frosted card (`<= 18.5s`, evening CC0 music) directly stating `"Evictions & Broken Leases Accepted"` / `"Dedicated Options For Fresh Starts"`.
6. **Always match video overlay text, caption, beds/baths, city/state, and rent price 100%.** If you change beds/baths/price/city on a scheduled post, **re-render the video from raw (`useRaw: true`) AND replace the Buffer post atomically** (create replacement first, verify success, THEN delete old post).

## 3. Non-Negotiable Video Editing & High-Quality Rules
1. **Always use system FFmpeg (`/usr/bin/ffmpeg`) when available** — `ffmpeg-static` 7.0.2 in this project does **NOT** include `drawtext`! `server/mediaAnalyzer.ts` resolves `/usr/bin/ffmpeg` first automatically; never override `FFMPEG_PATH` with `ffmpeg-static`.
2. **Always run `preparePropertyVideoAsset()` (`server/videoPrep.ts`) on raw source video (`useRaw: true`)**, never double-encode an already-prepared MP4.
3. **Never bypass `server/videoGuard.ts`** (`inspectSourceVideoForSafety` + `verifyPreparedVideoSafety`):
   - **Lower-third DRE/phone realtor clips (`@erikvazquezrealestate` newest):** auto-trims trailing black-canvas realtor business cards/freezes, cleanly trims opening exterior shots at scene cuts (`1.8–4.5s`) when long enough or leaves clean walkthroughs untouched (**100% boxless** — never renders a dark lower-third cover box), strips/replaces flagged realtor speech narration with clean CC0 music, quarantines `< 11.5s` clean footage or persistent mid-video branding.
   - **Top-pin TX new-build clips (`@therealtyinfluence_atx` / `@therealtyinfluence`):** cleanly trims opening `~5.6s` past top city pin (`hasTopPinRealtorCaption`), leaving frames 100% free of black cover boxes.
   - **Oldest clips:** leaves clean footage unmasked (no black boxes at all), applies gentle `hqdn3d=1.2:0.9:3.0:2.2` + `cas=strength=0.30` restoration when `< 900p` or low bitrate (`bpp < 0.045`).
4. **Always use clean TikTok-native overlays & curated CC0-1.0 music (`server/musicLibrary.ts`):**
   - **Text style:** crisp high-contrast outlined typography (`borderw=3–4` + soft drop shadow) with **NO background box** on Property Tours (`coverOpeningLowerThird` permanently disabled), dynamically cycling across 6 bundled OpenType/TrueType font families (`Poppins`, `Montserrat`, `Plus Jakarta Sans`, `DM Sans`, `Space Grotesk`, `Playfair Display`), 6 layouts (`A..F`), and 6 visual/color themes (`server/videoPrep.ts`). (`info_awareness` cards keep their full frosted editorial card.)
   - **Audio default:** `library_music` replaces original reel audio with 12 bundled CC0-1.0 instrumental tracks (`assets/music/`, `daytime` for `discovery`, `evening` for `second_chance`), smooth fade-in/fade-out, `-14 LUFS`, `48 kHz` stereo `AAC 192k`. Use `mute` only when intentionally sending Drafts for manual trending sounds.
5. **Always preserve highest safe TikTok quality:**
   - `1080×1920`, Lanczos scaling (`flags=lanczos`), `libx264`, `-preset fast`, `-threads 2`, `-crf 18`, `-profile:v high`, `-level:v 4.1` (`4.2` for 60fps), `-maxrate 10000k` (`12000k` for 60fps), `-pix_fmt yuv420p`, 2-second GOP, BT.709 tags on SDR sources, `-movflags +faststart`, `48 kHz` stereo AAC at `192k` (`loudnorm=I=-14:TP=-1.5:LRA=10`), `-map_metadata -1`.
   - Keep the Supabase `45 MB` compact fallback intact (caps video up to `8000k` while preserving `192k` audio).

## 4. Schedule, Pricing & Hashtag Guardrails
- **Schedule:** `America/Chicago` (`US Central`), max **5 posts/day/account** at `[9:30 AM, 12:30 PM, 3:30 PM, 6:30 PM, 9:30 PM]` + account stagger (`+0m`, `+20m`, `+40m`).
- **Climate safety:** Keep cold-winter northern cities (`manualOnly: true`) out of automatic rotation so sunny exterior clips stay believable.
- **Pricing:** Always parse specs via `parsePropertySpecsFromCaption()` and price via `defaultPriceForMarket(..., specs, pricingTier)` + `roundToMeaningfulRent()` (`*95/*75/*50/*25` endings):
  - **`standard` tier (`@choiceproperties0`, `@choicerentalsolutions1`):** market defaults with `$1,095` floor.
  - **`value` tier (`@rentagainwithchoi`):** `VALUE_TIER_PRICING` (`$895+` floor across Cleveland `$895+`, Cincinnati `$950+`, OKC `$975+`, Columbus/San Antonio `$1,050+`, Houston `$1,075+`, Fort Worth `$1,095+`, Austin `$1,195+`, Charlotte `$1,225+`, Dallas `$1,250+`) — zero discount buzzwords (`"cheap"`, `"affordable"`, `"below market"`).
- **Hashtags:** Always **exactly 5 hashtags** for TikTok (`[cityTag, slot2Tour, slot3Intent, slot4NeighborhoodOrAlt, slot5StateOrSecondChance]`), rotated via `selectRotatedHashtags()` using `lastSet` exclusion + `seedOffset`.

## 5. Auto-Delete, Buffer API & Verification Rules
- **Post-publish cleanup:** `reconcilePublishedBufferPosts()` (`server/bufferService.ts`) and `fetchTikTokPublishStatus()` (`server/tiktokDrafts.ts`) run every 60s and delete **both** `object_key` and `prepared_object_key` once published, preserving permanent dedup tombstones.
- **Buffer GraphQL trap:** `filter: { status: [scheduled] }` **MUST** use an unquoted GraphQL enum literal (`scheduled`, NOT `"scheduled"`).
- **One-off `tsx -e` trap:** Wrap async code in `async function main()` (no top-level `await` in CJS eval mode).
- **Secrets & Git:** NEVER commit `.env`, API keys, Supabase keys, Buffer keys, or GitHub PATs. Never persist PATs in `.git/config`. Always run `npm run lint` (`tsc --noEmit`) and `npm run build` (`vite build`) before pushing.

## 6. Hard-Locked Comment Automation, Email Pin Alerts & Auto-Refill
1. **CRITICAL — NEVER start commenting automatically yet!**
   - `autoReplyEnabled` **AND** `trainingApproved` in `server/commentReviewService.ts` (`mba.studio_state` id `comment_review_queue_v1`) **MUST stay `false`** until the owner explicitly discusses, reviews, edits, trains, and signs off on comment reply wording.
   - `runSafeAutoReplyTick()` is a **strict no-op** unless **both** flags are `true`, and `updateCommentAutomationSettings()` throws an error if an API caller tries to enable `autoReplyEnabled: true` without `trainingApproved: true`.
   - Even after future training sign-off, the worker only sends replies explicitly marked `reviewStatus === 'approved'`, during `8 AM–10 PM US Central`, max `6/hr/account`, `3–7 min` spacing, `24h` per-author dedup, and **never** pastes raw `https://` URLs into public TikTok comments (use rotating natural `"link in our profile"` / `"bio link"` copy).
2. **Per-Person Review Queue:**
   - Every unreplied comment enters `pending_review` (or `held` for non-lead/`other` comments) so the owner can inspect, edit text, add training notes, save, approve, hold, dismiss, or explicitly click **Send Now** for a single person.
3. **Live Pinned-Comment Email Alerts (`server/pinAlertService.ts`):**
   - When `reconcilePublishedBufferPosts()` confirms a Buffer post is `sent`, it records a pending pin alert (with `externalLink` + `pinnedComment`) and emails **`pollockjames50@gmail.com`** via Resend (`RESEND_API_KEY`, `RESEND_FROM_EMAIL`). Without `RESEND_API_KEY`, alerts stay cleanly queued in the UI (`pending_email_config`) with zero fake sends.
4. **Queue-Depth Auto-Refill (`server/autoRefillService.ts`):**
   - Defaults to **`autoRefillEnabled: false`** (paused) until the owner inspects the first live `2 + 1` preview batch on `@rentagainwithchoi`. Routes per account via `accountLanes` (`rentagainwithchoi → @therealtyinfluence_atx + @therealtyinfluence newest_source`, siblings → `@erikvazquezrealestate oldest_source`) and rejects `@therealtyinfluence_htx`.
