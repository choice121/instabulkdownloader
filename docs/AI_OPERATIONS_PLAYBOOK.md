# MediaBulkArchiver — Complete AI Operations Playbook

This manual trains **any AI coding agent or operator** to run, maintain, edit, price, hashtag, render, schedule, verify, and deploy **MediaBulkArchiver** accurately on the first try — with **zero guesswork**, **zero compliance mistakes**, **zero lost posts**, and **maximum TikTok-safe video quality** for both the **oldest** and **newest** source clips.

---

## 1. System Map & Active Production State

### Tech Stack
- **Frontend:** React 19 + Vite + Tailwind CSS v4 (`src/components/CloudVaultView.tsx`, `PostStudioModal.tsx`, `SettingsView.tsx`, `MasteringControls.tsx`, `ExportDrawer.tsx`, `QueueView.tsx`)
- **Backend:** Express (`server.ts`, port `3000`, `"dev": "tsx server.ts"`, `"start": "tsx server.ts"`)
- **Media Engine:** System `/usr/bin/ffmpeg` + `/usr/bin/ffprobe` (preferred!) with `ffmpeg-static`/`ffprobe-static` fallback; 6 bundled Google font families (`Poppins`, `Montserrat`, `Plus Jakarta Sans`, `DM Sans`, `Space Grotesk`, `Playfair Display` in `assets/fonts/`) + 12 CC0-1.0 instrumental tracks in `assets/music/`
- **Database & Private Media Vault:** Supabase isolated **`mba`** PostgreSQL schema + private bucket **`mba-cloud-vault`** (`public: false`)
- **Safety Scan:** Deterministic FFmpeg checks (`blackdetect`, `freezedetect`, scene detection, speech-band `silencedetect`) + realtor caption signatures; zero external AI API key required.

### Supabase `mba` Schema Tables (Never touch `public` or `auth`)
| Table | Purpose |
| :--- | :--- |
| `mba.credentials` | Encrypted/synced keys: `buffer_api`, `apify_tokens`, `tiktok_oauth` |
| `mba.tiktok_accounts` | Connected TikTok OAuth tokens (`open_id`, `access_token`, `refresh_token`, daily counter) |
| `mba.cloud_assets` | Vault videos, raw `object_key`, `prepared_object_key`, `post_plan_json`, `buffer_post_id`, `buffer_status`, `scheduled_for`, `file_deleted_at` (dedup tombstones kept forever) |
| `mba.post_rotation_state` | Per-account memory: `last_city`, `last_layout`, `last_bridge`, `last_cta`, `recent_cta_history` (48h), `recent_hashtag_sets` (capped at 8), `recent_cities`, `okc_counter` |
| `mba.fetched_profiles` | Cached IG/TT/YT profile inspections |
| `mba.bookmarks` | Saved creator handles |
| `mba.downloaded` | Permanent duplicate-prevention log |

### Active Publishing Channels, Sources & Blocklist
- **Permanent Source Blocklist (`BLOCKED_SOURCE_HANDLES`):** **`@therealtyinfluence_htx`** (`36` posts, Houston) — **NEVER** scrape, download, save, or schedule anything from it.
- **Buffer Free Tier Cap:** Maximum **10 queued posts per channel** (2–3 days ahead at `3/day/account`).

| TikTok Handle | Buffer Channel ID | Geo-Pod & Target Markets | Sources & Direction | Daily Mix & Pricing | Stagger |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `rentagainwithchoi` | `6b2fa1f901be4a856c0648e8` | `rentagain_sc` — Featured TX/Charlotte/OKC tours with nationwide acceptance copy | `@therealtyinfluence_atx` (`56`) + `@therealtyinfluence` (`57`), **`newest_source`** (`1080×1920` VP9; skip `$700k+` mansions) | **`2 Property Tours + 1 info_awareness`**, **Value Tier (`$895+`)** | `+20 min` |
| `choiceproperties0` | `6b2f394001be4a856c00a007` | `tx_okc` — OK (OKC weighted) + TX normal discovery | `@erikvazquezrealestate`, **`oldest_source`** | `3 discovery`, **Standard (`$1,095+`)** | `+0 min` |
| `choicerentalsolutions1` | `6b2fa15401be4a856c063fdb` | `sunbelt_se` — SE / Sunbelt + Kansas City | `@erikvazquezrealestate`, **`oldest_source`** | `2 discovery + 1 second_chance`, **Standard (`$1,095+`)** | `+40 min` |

### Key Server Modules
| File | Responsibility |
| :--- | :--- |
| `server.ts` | Express API routes, boot-time `autoBootstrapCloudEnv()`, `startVaultScheduleDispatcher()` |
| `server/postComposer.ts` | Approved markets & geo-pods, `parsePropertySpecsFromCaption()`, `defaultPriceForMarket()`, `roundToMeaningfulRent()`, `selectRotatedHashtags()`, `validatePropertyPostPlan()`, `generatePropertyPostPlan()`, `rebuildPlanText()`, `computeNextSpacedSlot()` |
| `server/videoGuard.ts` | Hands-off safety shield: outro card `blackdetect`/`freezedetect`, opening burned-text/realtor signature regex, speech cadence mute guard, post-render tail check |
| `server/videoPrep.ts` | Adaptive high-quality `1080×1920` FFmpeg renderer (`useRaw: true`), Lanczos scaling, old-vs-new restoration, boxless pure white outlined Poppins overlays, BT.709 tags, `library_music` CC0-1.0 mixer (`48 kHz 192k` AAC), 45 MB Supabase fallback |
| `server/musicLibrary.ts` | Rotates 12 bundled CC0-1.0 instrumental tracks (`assets/music/manifest.json`) by post intent (`daytime` / `evening`) with deterministic start offsets |
| `server/mediaAnalyzer.ts` | Resolves `FFMPEG_BIN`, `FFPROBE_BIN`, `OVERLAY_FONT_PRIMARY_FILE`/`OVERLAY_FONT_SECONDARY_FILE`, detailed ffprobe & signalstats |
| `server/mediaMaster.ts` | General download remastering engine (`PROFESSIONAL_REMASTER_DEFAULTS`: `crf: 18`, `preset: 'medium'`) |
| `server/bufferService.ts` | Buffer GraphQL + `tus` upload, `scheduleBufferVideoPost()`, `editBufferScheduledPost()`, `deleteBufferScheduledPost()`, `reconcilePublishedBufferPosts()` |
| `server/autopilotService.ts` | End-to-end batch orchestrator: slot picking → plan generation → safety scan & render → Buffer/TikTok Inbox scheduling → rotation recording |
| `server/cloudVault.ts` | Supabase Storage stream/upload/delete (`updateCloudVaultAssetStatus(..., { deleteFile: true })` deletes **both** raw + prepared blobs) |
| `server/tiktokDrafts.ts` | TikTok OAuth, chunked Inbox upload, `fetchTikTokPublishStatus()`, 60-second background dispatcher + Buffer auto-cleanup sweeper + locked safe hooks |
| `server/commentReviewService.ts` | Per-person Comment Review Queue (`comment_review_queue_v1`) + **hard-locked** Safe Auto-Reply Worker (`autoReplyEnabled: false`, `trainingApproved: false`) |
| `server/pinAlertService.ts` | Live Pinned-Comment queue + Resend email alerts (`pin_alerts_v1`, default `pollockjames50@gmail.com`) |
| `server/autoRefillService.ts` | Queue-depth auto-refill monitor (`auto_refill_v1`, defaults paused) pulling ready clips or oldest unused source reels |

---

## 2. Posting Schedule, Geo-Pods & 3+2 Intent Strategy

### Daily Schedule (`America/Chicago` / US Central)
Each account publishes up to **`MAX_DAILY_POSTS_PER_ACCOUNT = 5`** posts per local day:

| Slot # (`slotIndexInDay`) | Base Time (CST/CDT) | Intent Mode | `choiceproperties0` (`+0m`) | `rentagainwithchoi` (`+20m`) | `choicerentalsolutions1` (`+40m`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `0` | `9:30 AM` | `discovery` | `9:30 AM` | `9:50 AM` | `10:10 AM` |
| `1` | `12:30 PM` | `discovery` | `12:30 PM` | `12:50 PM` | `1:10 PM` |
| `2` | `3:30 PM` | `discovery` | `3:30 PM` | `3:50 PM` | `4:10 PM` |
| `3` | `6:30 PM` | `second_chance` | `6:30 PM` | `6:50 PM` | `7:10 PM` |
| `4` | `9:30 PM` | `second_chance` | `9:30 PM` | `9:50 PM` | `10:10 PM` |

- `computeNextSpacedSlot()` enforces `minLeadMs = 15 min` and `minGapMs = 2.0 hours` on the same account.
- **Never** pile two sibling accounts at the exact same timestamp; always pass `staggerMinutes: (idx * 20) % 60`.

### Intent Cadence & Confident Second-Chance Tone
- **`@choiceproperties0` / `@choicerentalsolutions1` (3+2 / 2+1 Discovery + Second-Chance):** Daytime discovery tours keep eviction/credit language ONLY in `pinnedComment`; evening second-chance posts add compliant acceptance copy in the caption + `#SecondChance*` / `#Flexible*` Slot 5 tags while keeping pixel overlays clean.
- **`@rentagainwithchoi` (`2 Tours + 1 info_awareness`):** Two `1080×1920` property walkthrough tours per day + one evening **`info_awareness`** dark frosted text card (`"Evictions & Broken Leases Accepted"`, `"Dedicated Options For Fresh Starts"`). All second-chance copy uses a **direct, confident acceptance stance** (*"Dedicated second-chance options accept past evictions and broken leases..."* — zero wishy-washy hedging, zero banned guarantee words).

### Climate-Safe Geo-Pods
- Cold-winter northern metros (`Cleveland`, `Columbus`, `Cincinnati`, `St. Louis`, `Louisville`, `Lexington`, `Minneapolis`) remain `manualOnly: true` so auto-rotation stays focused on believable sunny exterior tours while acceptance & info-card messaging explicitly welcomes inquiries **nationwide**.

---

## 3. Compliance & Copywriting Rules (Zero Mistakes)

`validatePropertyPostPlan()` (`server/postComposer.ts`) enforces these checks automatically. **Every AI MUST respect them even when drafting copy manually:**

### ALWAYS Forbidden (Overlays AND Main Captions)
- Literal phone digits (e.g., `559-...`) — always say `"number in our profile"` / `"number in our bio"`
- Brand name `"Choice Properties"`
- `"for rent"` (use `"rental"`, `"apartment"`, `"available"`, `"home"`)
- `"move-in ready"`
- `"guaranteed"` / `"guarantee"`
- `"call"` (text profile number only)
- `"no application fee"`
- `"no credit check"` / `"bad credit ok"`
- `"everyone qualifies"` / `"fast approval"`
- `"cheap"`, `"below market"`, `"discount"`, `"discounted"`, `"affordable"`
- Spam hashtags: `#fyp`, `#foryou`, `#viral`, `#trending`, `#pov`
- Unverified claims unless verified: `sq ft`, `square feet`, `brick`, `updated kitchen`, `gym`, `pool`
- **The disallowed public-comment restriction phrase** (strictly never write it anywhere in code, docs, captions, overlays, or replies; blocked by regex in `validatePropertyPostPlan`)
- Emojis inside `reach_v2` overlays or main captions

### Required Elements
- Overlay MUST include a search keyword: `rental`, `apartment`, `available`, `properties`, or `homes`
- Main caption MUST reference `profile` or `bio` (except `facebook_stripped`)
- TikTok captions MUST have **exactly 5 hashtags** (`facebook_stripped` uses 3–5)
- `pinnedComment` MUST be populated for post-publish pinning
- `"Any state, any city"` is restricted to `postType: "executive"` only
- Rotate overlay layouts `A → B → C → D → E → F`, font families, visual themes, enforce **48-hour CTA cooldown** (`recent_cta_history`), and enforce **no consecutive duplicate cities or hashtag sets**

---

## 4. Hashtag Strategy & Rotation (Exact 5-Slot Formula)

Every TikTok post uses **exactly 5 purpose-built hashtags** generated by `selectRotatedHashtags(market, neighborhood, recentSets, intentMode, seedOffset)`:

| Slot | Role | Source Pool | Example (`discovery`) | Example (`second_chance`) |
| :--- | :--- | :--- | :--- | :--- |
| **1** | Exact City Anchor | `market.cityTag` | `#OklahomaCityRentals` | `#CharlotteRentals` |
| **2** | Format / Tour Discovery | `DISCOVERY_TAGS_SLOT2` (`#HouseTour`, `#ApartmentTour`, `#HomeWalkthrough`, `#PropertyTour`, `#HomeTour`) | `#HouseTour` | `#HomeWalkthrough` |
| **3** | Renter Search Intent | `INTENT_TAGS_SLOT3` (`#RentalProperty`, `#HouseHunting`, `#AvailableNow`, `#RentalLiving`, `#ApartmentHunting`) | `#HouseHunting` | `#AvailableNow` |
| **4** | Neighborhood / Alt Geo | Custom `neighborhood` tag, else `market.neighborhoods`, `market.altCityTag`, `market.stateTag` | `#MidtownOKC` | `#SouthEndCLT` |
| **5** | State / Second-Chance | Discovery: `[market.stateTag, #LocalRentals, #RentalHomes, #ApartmentsForRent, #CityLiving]`<br>Second-Chance: `SECOND_CHANCE_SEARCH_TAGS` (`#SecondChanceHousing`, `#FlexibleLease`, `#SecondChanceRentals`, `#SecondChanceLeasing`, `#FreshStartRentals`, `#FlexibleRentals`) | `#OklahomaHomes` | `#SecondChanceRentals` |

### Anti-Stall Guardrail (Do Not Regress!)
`recordRotationUsed()` keeps `.slice(0, 8)` of `recent_hashtag_sets`. Older code stalled when checking only `prevKeys`. `selectRotatedHashtags()` explicitly excludes tags present in `lastSet` (the immediately previous post's tags) and advances with `seedOffset = slotIndexInDay * 3 + okc_counter` + `cityHash` so consecutive posts ALWAYS rotate cleanly.

---

## 5. Property Spec Parsing & Meaningful Rental Pricing

Always extract specs from `asset.caption` via `parsePropertySpecsFromCaption()` before pricing — **never guess default `2/2` when specs exist in the source caption**:

- **Handled formats:** `"3 bed"`, `"3-bedroom"`, `"3br"`, `"3bd"`, `"3 🛏"` (strips `\uFE0F` variation selectors first!), `"2 bath"`, `"2-bathroom"`, `"2.5 bath"`, `"2ba"`, `"2 🛁"`, `"1,488 sqft"`, `"1,400+ Sq Ft"`, `"2,200 square feet"`, `"acres"`, `"custom home"`, `"big/large/huge backyard"`, `"manufactured/mobile home"`.
- **Bedroom clamp:** displays as `2`, `3`, or `4` (`rawBeds >= 5` is remembered for pricing bump!).
- **Bathroom clamp:** rounds to `1`, `2`, or `3`.

### Pricing Formula (`defaultPriceForMarket(market, beds, baths, postType, specs, pricingTier)`)
1. **Tier selection:** `value` tier (`@rentagainwithchoi` second-chance lane via `VALUE_TIER_PRICING`, floor `$895`) vs `standard` tier (`@choiceproperties0` & `@choicerentalsolutions1`, floor `$1,095`). Value-Tier markets: Cleveland `$895+`, Cincinnati `$950+`, OKC `$975+`, Columbus/San Antonio `$1,050+`, Houston `$1,075+`, Fort Worth `$1,095+`, Austin `$1,195+`, Charlotte `$1,225+`, Dallas `$1,250+`.
2. **1-bath discount (3+ bed):** `-$100` to `-$250` depending on bed/market tier.
3. **5+ bedroom bump:** `+$125` (`value`) / `+$175` (`standard`) when `specs.rawBeds >= 5`.
4. **Square footage tiers:** `+$75` to `+$200` depending on beds, sqft (`>= 1400` / `>= 2000`), and tier.
5. **Property character adjustments:** Acreage/custom (`+$100–$150`), big yard (`+$50`), pool (`+$100`), manufactured (`-$100` unless 5+ bed).
6. **Rounding (`roundToMeaningfulRent()`):** floor at `$895` (`value`) or `$1,095` (`standard`), round to nearest `$25`, map `*00` endings → `*95`. Never label lower prices with banned discount words (`"cheap"`, `"affordable"`, `"below market"`).

> **Critical consistency rule:** Whenever price, beds, baths, or city changes on an already-scheduled post, you **MUST** rebuild the plan text, re-render the video from raw (`useRaw: true`), and replace the Buffer post atomically (create new → verify → delete old). Never edit only the Buffer caption while leaving an old price burned into the video!

---

## 6. Video Editing & Safety Shield — Oldest AND Newest Clips

Every clip goes through `preparePropertyVideoAsset()` (`server/videoPrep.ts`) **always reading raw source bytes** (`fetchCloudVaultObjectStream(existing, undefined, { useRaw: true })`).

### Critical FFmpeg Binary Trap
- **`/usr/bin/ffmpeg` (4.4.2)** has `drawtext`, `cas`, `hqdn3d`, `zscale`, `blackdetect`, `freezedetect`, `loudnorm`.
- **`node_modules/ffmpeg-static/ffmpeg` (7.0.2)** does **NOT** have `drawtext` compiled in!
- `server/mediaAnalyzer.ts` already prioritizes `/usr/bin/ffmpeg`. **Never** hardcode `FFMPEG_PATH` to `ffmpeg-static`, or text overlays will silently vanish.

### Handling NEWEST Clips (Realtor Outro Cards, Burned Text & Voiceovers)
`inspectSourceVideoForSafety()` (`server/videoGuard.ts`) automatically runs:
1. **Trailing Realtor Outro Auto-Trim:** scans the tail window with `blackdetect` (top 24% black canvas typical of DRE business cards) + `freezedetect` and hard-cuts before the outro begins.
2. **Opening Burned-Text Shield:** distinguishes `hasLowerThirdRealtorBanner` (`02362184`, `559-917-0085`, `downtown realty`, `listing courtesy`, `erik vazquez`, `dre #`) from `hasTopPinRealtorCaption` (`therealtyinfluence`, `now selling`, TX suburbs). California clips cleanly skip brief exterior intros at scene cuts (`1.8–4.5s`) when long enough or stay untouched (**100% boxless** — `coverOpeningLowerThird` stays `false`, zero dark rectangles); top-pin clips cleanly trim `5.6s` with **zero black cover boxes**.
3. **Speech Narration Mute Guard:** if realtor signatures exist on an audio clip, bandpass `280–3000 Hz` `silencedetect` detects voiceover cadence (`>= 4` pauses) and replaces narration with CC0 `library_music`.
4. **Quarantine Gate:** blocks upload if remaining clean walkthrough is `< 11.5s`.
5. **Post-Render Tail Audit (`verifyPreparedVideoSafety`):** re-scans the final `1.8s` of the rendered MP4 for black/frozen frames and blocks upload if anything slipped through (`< 11s` also blocked).

### Handling OLDEST Clips (Clean Shorter Tours & Lower Resolution)
- If an old clip has **no** outro card and **no** explicit realtor caption signature:
  - `openingTextRisk` stays `false` → **NO** black shield box and **NO** unnecessary intro cut!
  - Only gentle originality head/tail trim (`0.35–1.05s` head, `0.25–0.55s` tail when long enough) runs so the full clean walkthrough shines.
- If an old clip **is** lower-resolution (`min(width, height) < 900`) or heavily compressed (`bpp < 0.06`):
  - `videoPrep.ts` automatically detects `isOlderOrSoftSource = true` and adds **gentle temporal denoise** (`hqdn3d=1.2:0.9:3.0:2.2`) + **Contrast Adaptive Sharpening** (`cas=strength=0.30`) before encoding to `1080×1920`.
- If an old clip is **landscape** (`width > height`):
  - Builds a crisp centered foreground (`scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos`) over a smooth blurred vertical background (`boxblur=24:6`), never stretching or distorting rooms.

### Best-Possible High-Quality Encoding Spec (`server/videoPrep.ts` + `server/mediaMaster.ts`)
| Setting | Value | Why |
| :--- | :--- | :--- |
| Resolution | `1080 × 1920` (`setsar=1`) | Native TikTok vertical HD |
| Scaling | `flags=lanczos` (ALL scale stages) | Sharpest edges on cabinets, tile, trim & text |
| Restoration (old/soft clips) | `hqdn3d=1.2:0.9:3.0:2.2` + `cas=strength=0.30` | Cleans macroblocking without plastic blur |
| Crispness (new 1080p clips) | No denoise + `cas=strength=0.16` | Keeps natural detail, zero over-sharpening |
| Video Codec | `libx264`, `-profile:v high`, `-level:v 4.1` (`4.2` at 60fps) | Maximum quality & universal iOS/Android/TikTok playback |
| Preset & CRF | `-preset fast -threads 2 -crf 18` | Visually near-lossless while keeping Express/health checks responsive |
| VBV Cap | `10000k` / `20000k` (`12000k` / `24000k` at 60fps) | Crisp camera pans without bloat |
| Frame Rate & GOP | Preserve `60 fps` if source `>= 48 fps`, else `30 fps`; GOP = `2s` (`-g fps*2`) | Smooth motion + fast scrubbing & TikTok re-encode |
| Pixel Format & Color | `yuv420p` + `-colorspace bt709 -color_primaries bt709 -color_trc bt709` (SDR only) | Prevents washed-out or darkened color shifts on phones |
| Metadata & Web Start | `-map_metadata -1`, `-movflags +faststart` | Clean originality fingerprint + instant streaming |
| Overlays | `textfile=` + `expansion=none`, **high-contrast outlined text with NO background box** on all Property Tours, `borderw=3–4` dark outline + soft drop shadow, cycling across 6 bundled font families + 6 themes, top `y=170–215`, bottom `y=1395–1445` | Clean TikTok-native boxless look across every Property Tour; frosted editorial card reserved solely for `info_awareness` posts |
| Audio | Default `library_music` (12 CC0-1.0 instrumental tracks rotated by `daytime`/`evening` mood, `0.45s` fade-in, `1.2s` fade-out, `48000 Hz` stereo `AAC 192k`, `loudnorm=I=-14:TP=-1.5:LRA=10`); replaces flagged speech reels too; `mute` opt-in for Draft trending sounds | Zero silent posts, zero pitch distortion, zero voice leaks |
| Supabase Free Tier Guard | If `> 45 MB` on Supabase Storage, re-encode `medium`, High L4.1/4.2, target up to `8000k` video + `192k` audio copy | Never hits the 50 MB object limit |

---

## 7. Standard End-to-End Workflows

### A. Daily Fresh Batch (15 Clips = 5/Account Across 3 Accounts)
1. **Discover** `@erikvazquezrealestate` sorted **Oldest First** (`POST /api/v1/inspect/start`).
2. **Mark legacy already-used clips** (`POST /api/v1/vault/mark-legacy-used`) so they become tombstones with 0 bytes stored.
3. **Save 15 oldest unused clips** to Cloud Vault (`POST /api/v1/vault/save`).
4. **Launch Autopilot** (`POST /api/v1/vault/autopilot/start`):
   - `batchSize: 15`, `channel: "buffer"`, `order: "oldest_source"`, `intentMode: "auto_3_plus_2"`, `timeZone: "America/Chicago"`, `audioRemixMode: "library_music"` (or `"mute"` for manual TikTok trending sounds).
5. **Poll job** (`GET /api/v1/vault/autopilot/:jobId`) until `status === 'done'`.
6. **Verify live Buffer queue** using the GraphQL snippet in Section 9!

### B. Safely Updating an Already-Scheduled Post (Price / Beds / Baths / City / Caption)
- **Caption-only edit (no overlay change):** call `editBufferScheduledPost({ bufferPostId, text, dueAtMs })` AND update `post_plan_json` in `mba.cloud_assets`.
- **Overlay change (price, beds, baths, city, state, bridge):**
  1. Keep original `bufferPostId`, `channelId`, `organizationId`, `dueAtMs`, `intentMode`, and `hashtags`.
  2. Build updated `plan` (`rebuildPlanText`), confirm `validatePropertyPostPlan(plan).passed === true`.
  3. Call `preparePropertyVideoAsset({ assetId, plan })` (automatically reads `{ useRaw: true }`, runs safety guard, encodes high-quality MP4, uploads new `prepared_object_key`).
  4. Call `scheduleBufferVideoPost(...)` to create the **new** Buffer post first.
  5. **Only after step 4 succeeds**, call `deleteBufferScheduledPost(oldBufferPostId)`!
  6. Update `mba.cloud_assets` with the new `buffer_post_id` (handled by `scheduleBufferVideoPost`).

### C. Automatic Post-Publish Cloud Cleanup (Zero Manual Work)
- `startVaultScheduleDispatcher()` (`server/tiktokDrafts.ts`) runs every **60 seconds**:
  - Calls `reconcilePublishedBufferPosts()` (`server/bufferService.ts`): checks due Buffer posts; once Buffer reports `status === 'sent'`, calls `updateCloudVaultAssetStatus(id, 'posted', { deleteFile: true })` which deletes **both** `object_key` and `prepared_object_key` from Supabase Storage and marks `file_deleted_at`.
  - Checks sent TikTok Inbox items (`fetchTikTokPublishStatus`) and deletes both blobs once `PUBLISH_COMPLETE`.
  - Permanent rows stay in `mba.cloud_assets` and `mba.downloaded` so clips are **never accidentally re-downloaded or re-posted**.

---

## 8. API Quick Reference

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/v1/system/status` | `GET` | Health, FFmpeg/yt-dlp, Supabase & Apify status |
| `/api/v1/system/connect-supabase` | `POST` | Connect via `sbp_` token or URL+key & auto-hydrate credentials |
| `/api/v1/buffer/status` / `config` | `GET`/`POST`/`DELETE` | Manage Buffer API key & list channels |
| `/api/v1/tiktok/oauth/status` / `config` / `url` / `callback` | `GET`/`POST` | Multi-account TikTok Sandbox OAuth |
| `/api/v1/studio/markets` | `GET` | Approved markets & geo-pods |
| `/api/v1/studio/next-slot` | `GET` | Next spaced `America/Chicago` slot |
| `/api/v1/vault/status` / `assets` / `save` / `cleanup` | `GET`/`POST` | Vault status, listing, ingestion & cleanup |
| `/api/v1/vault/mark-legacy-used` | `POST` | Tombstone previously posted clips (0 MB) |
| `/api/v1/vault/assets/:id/generate-plan` / `plan` | `POST`/`PATCH` | Generate/update & validate post plans |
| `/api/v1/vault/assets/:id/prepare-video` | `POST` | Safety-guard + high-quality `1080×1920` render |
| `/api/v1/vault/assets/:id/schedule` | `POST` | Schedule to Buffer or TikTok Inbox |
| `/api/v1/vault/autopilot/start` / `jobs` / `:jobId` | `POST`/`GET` | Batch prepare & schedule across channels |
| `/api/v1/vault/assets/:id/send-tiktok-draft` / `check-tiktok-status` | `POST` | Immediate Inbox draft & status check |
| `/api/v1/media/analyze` / `master` | `POST` | Standalone FFmpeg analysis & mastering |
| `/api/v1/comments/review` / `:id` / `bulk` | `GET`/`PATCH`/`POST` | Per-person Comment Review Queue (edit, save, approve, hold) |
| `/api/v1/comments/review/:id/send` / `dismiss` | `POST` | Manual single-person reply send or dismiss in Buffer |
| `/api/v1/comments/automation` | `PATCH` | Locked auto-reply settings (requires `trainingApproved: true`) |
| `/api/v1/pins/alerts` / `config` / `test` / `:id` | `GET`/`PATCH`/`POST` | Live pinned-comment alerts & Resend email delivery |
| `/api/v1/automation/refill` / `run` | `GET`/`PATCH`/`POST` | Queue-depth auto-refill config & manual trigger |

---

## 9. Common Traps & Copy-Paste Verification Recipes

### Trap 1: Buffer GraphQL `status` Enum MUST Be Unquoted
- **WRONG:** `filter: { status: ["scheduled"] }` → returns 0 posts / schema error!
- **RIGHT:** `filter: { status: [scheduled] }`

### Trap 2: `npx tsx -e` Uses CJS Output (No Top-Level `await`)
Always wrap async snippets in `async function main() { ... } main();`.

### Trap 3: Verify Live Buffer Queue (Read-Only)
```bash
npx tsx -e '
import "dotenv/config";
async function main() {
  const key = process.env.BUFFER_API_KEY;
  if (!key) throw new Error("Missing BUFFER_API_KEY");
  const gql = async (query: string) => (await fetch("https://api.buffer.com", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  })).json() as Promise<any>;
  const orgId = (await gql(`{ account { organizations { id } } }`)).data.account.organizations[0].id;
  const chs = (await gql(`{ channels(input:{ organizationId:${JSON.stringify(orgId)} }) { id name } }`)).data.channels;
  const map = new Map(chs.map((c: any) => [c.id, c.name]));
  const edges = (await gql(`{ posts(input:{ organizationId:${JSON.stringify(orgId)}, filter:{ status:[scheduled] } }, first:50) { edges { node { id channelId dueAt } } } }`)).data.posts.edges;
  const counts: Record<string, number> = {};
  for (const e of edges) { const n = String(map.get(e.node.channelId) || e.node.channelId); counts[n] = (counts[n] || 0) + 1; }
  console.log("BUFFER_SCHEDULED_TOTAL:", edges.length, "PER_CHANNEL:", JSON.stringify(counts));
}
main().catch((e) => { console.error(e); process.exit(1); });
'
```

### Trap 4: Pre-Push Checklist (Every Code Change)
1. `npm run lint` (`tsc --noEmit`) — zero errors.
2. `npm run build` (`vite build`) — succeeds cleanly.
3. Restart server if backend changed (`server.ts` / `server/*`).
4. Check `git status` & `git diff --cached --name-only` — **never** stage `.env`, credentials, or tokens.
5. Verify no raw secrets or disallowed compliance phrases exist in staged diffs.
6. Never store GitHub PATs in `.git/config` — use a one-shot authenticated push URL only when explicitly pushing.
7. Run `npm run test:processing` after any change to `server/mediaMaster.ts` or `server/mediaAnalyzer.ts`.

---

## 10. Comment Automation Policy (HARD LOCKED OFF)

> **DO NOT ENABLE AUTOMATIC COMMENTING YET.**
> The owner MUST carefully discuss, review, edit, and train per-person comment replies before `autoReplyEnabled` may ever be turned on.

- **Double Lock:** Both `trainingApproved: false` and `autoReplyEnabled: false` are enforced in `server/commentReviewService.ts` (`mba.studio_state` id `'comment_review_queue_v1'`). Neither flag may default to `true`, and `runSafeAutoReplyTick()` is a strict no-op while either is `false`.
- **URL-Free Replies:** `buildCompliantSuggestedReply()` (`server/bufferService.ts`) rotates natural human-sounding phrasings referencing `"the link in our profile"` / `"our bio link"` — never paste raw `https://` links into public TikTok comments.
- **Per-Person Review:** Edit drafts inline in `CommentSeoPanel` (`Per-Person Comment Review`). User edits set `editedByUser: true` and are never overwritten on inbox re-sync.
- **Pin Email Alerts:** Buffer API cannot pin comments. Once `reconcilePublishedBufferPosts()` sees `status === 'sent'`, `pinAlertService.ts` logs the `externalLink` + `pinnedComment` and emails `pollockjames50@gmail.com` via Resend when `RESEND_API_KEY` is configured on the server.
- **Auto-Refill:** `autoRefillService.ts` stays paused (`autoRefillEnabled: false`) until the owner inspects the first live `2 + 1` preview batch and toggles it on in `AutomationControlPanel`. Uses `accountLanes` per channel and rejects `@therealtyinfluence_htx`.
