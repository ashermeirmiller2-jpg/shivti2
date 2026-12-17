# Shivti backend

Standalone Node runtime for the Expo app API. It preserves `/api/recordings`, private audio streaming with HTTP Range support, cover reads/mutations, and admin login.

## Server environment

- `GOOGLE_SERVICE_ACCOUNT_JSON`: server-only service-account JSON. Local development falls back to `/home/codespace/.config/darchei-torah/google-service-account.json`.
- `RECORDINGS_FOLDER_ID`: existing Google Drive recordings folder ID.
- `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`: server-only admin settings. Use a random session secret of at least 32 bytes.
- `GITHUB_CONTENTS_TOKEN`: server-only fine-grained GitHub token with **Contents: Read and write** access to `GITHUB_CONTENTS_REPOSITORY`. When configured, it stores CMS content and uploaded covers on the `GITHUB_CONTENTS_BRANCH` branch.
- `GITHUB_CONTENTS_REPOSITORY`: repository for durable CMS content. Defaults to `DTorah/Darchei-Torah`.
- `GITHUB_CONTENTS_BRANCH`: dedicated data branch. Defaults to `shivti-content`; the backend creates it from `main` on first use.
- `RECORDING_TIME_ZONE`: IANA timezone used for recording timestamps embedded in filenames. Defaults to `America/New_York`.
- `HEBCAL_LOCATION`: Hebrew-calendar sedra schedule, either `diaspora` (default; preserves the backend's existing schedule) or `israel`.
- Recording dates, public titles, search, Time Frame filtering, and ordering come from recognized filename timestamps/date tokens; Drive upload and modification dates are not shown or used as recording dates.
- `DARCHEI_TORAH_DATA_DIR`: local-development scratch directory. It is not required for durable Render storage and is only used for temporary audio analysis and the filesystem fallback when GitHub content storage is deliberately not configured.
- `PORT`: supplied by the hosting platform.

Never expose server variables through `EXPO_PUBLIC_*` variables. With GitHub content storage configured, Admin content, Featured selections, Carousel settings, category assignments, duration/Skip-to-Shiur metadata, Rabbi covers, recording cover overrides, and anonymous analytics history survive Render redeploys without a paid persistent disk. The GitHub token is never returned by the API or included in the Expo client.

When a Drive-backed public route fails, the server writes a structured `[drive-error]` entry to its logs. It includes only the route operation, HTTP status, Google API code, permission reason, and sanitized message; credentials, tokens, private keys, and passwords are redacted. Use the `operation`, `status`, `code`, `reason`, and `message` fields from that entry to diagnose the Render configuration. Do not copy or share the service-account JSON or any token from Render.

## Shivti Torah SignalWire telephone hotline

The optional SignalWire Compatibility API hotline is disabled unless `HOTLINE_ENABLED=true`, `SIGNALWIRE_SIGNING_KEY`, both exact webhook URLs, and `HOTLINE_PUBLIC_BASE_URL` are all set. It uses the existing Drive discovery, homepage selections, and TorahAnytime Rabbi Pfeifer recordings; it keeps bounded temporary audio copies for fast telephone seeking and does not store caller state in a database.

Set these Render environment variables on the existing Darchei backend service:

- `HOTLINE_ENABLED=true` only after testing
- `SIGNALWIRE_SIGNING_KEY`: the SignalWire Signing Key, server-side only; this is not the API token
- `HOTLINE_PUBLIC_BASE_URL`: the exact HTTPS origin SignalWire can reach, for example `https://darchei-torah.onrender.com`
- `HOTLINE_STATE_SECRET`: optional separate random secret; if omitted, the Signing Key signs short-lived menu/audio state
- `SIGNALWIRE_VOICE_WEBHOOK_URL=https://darchei-torah.onrender.com/api/hotline/voice`
- `SIGNALWIRE_GATHER_WEBHOOK_URL=https://darchei-torah.onrender.com/api/hotline/gather`
- `HOTLINE_INTRO_AUDIO_URL`: optional HTTPS audio clip played before the welcome menu, for example `https://example.com/shivti-intro.mp3`
- `HOTLINE_INTRO_AUDIO_URL_ALT`: optional second HTTPS intro clip; when valid alongside the original, CallSid deterministically assigns each call to one intro

In the SignalWire Space, configure the existing local US number's voice webhook as **POST**:

`https://darchei-torah.onrender.com/api/hotline/voice`

Set the gather callback base to `https://darchei-torah.onrender.com/api/hotline/gather`. Signature validation uses SignalWire's official `RestClient.validateRequest`, including the exact public URL and query string. The server accepts `X-SignalWire-Signature` and the Compatibility API's `X-Twilio-Signature` fallback. Invalid signatures remain forbidden; recovery never bypasses authentication.

### Menus and listening controls

- Main menu: `1` Featured, `2` Rabbis, `3` nested categories, `4` this week's Parsha, `5` continue the last shiur from **this call** when available, `6` help, `9` repeat. Latest shiurim stays removed.
- List menus: `1`–`6` select the spoken choices, `7` previous page, `8` next page, `9` repeat, `*` back, `0` main menu. The complete catalog is paginated, including recordings beyond the old nine-item limit. Only the six spoken IDs are signed into each page, so a refresh cannot silently change what a number selects and large categories cannot generate enormous callback URLs.
- Playback: `1`/`3` back/forward 30 seconds, `4`/`6` back/forward one minute, `7`/`9` back/forward five minutes, `2` pause/resume, `5` next shiur, `8` help (pauses), `#` restart, `*` previous list, `0` main menu. Seeking accounts for approximate elapsed playback time; telephone download/buffering latency can affect the exact position.
- The introduction plays only on the initial call. Its signed audio URL uses the same failure recovery as recordings. A local `/shivti-intro.mp3` does not require a network round trip back to Render.

### Reliability and operational checks

The backend Docker image installs `ffmpeg`/`ffprobe` and copies `public/`, including the introduction. Rebuild the image when deploying these changes.

The greeting and main-menu recovery respond without loading Drive. Catalog loading runs in the background, cached results are served immediately while refreshing, and a cold catalog waits at most one second per menu request before returning an interruptible loading/retry menu. Missing input posts back through `actionOnEmptyResult`; a redirect also remains as a fallback. The pound key is collected as input rather than treated as the end-of-input terminator.

Signed menu state is bound to the provider's CallSid and expires after six hours. Audio links also expire after six hours so long shiurim do not lose their controls after 15 minutes. Returning to the menu retains only a compact, signed resume reference for the current call; phone numbers and caller identities are not stored.

The audio seek cache uses the temporary data directory, at most six completed recordings and 256 MiB total, with a 96 MiB per-file cache limit, three concurrent downloads, two simultaneous seek transcodes, and six-hour expiry. Larger audio can still stream without a cached copy. Completed copies let `ffmpeg` seek **before** decoding; `ffprobe` clamps seeks to the actual file duration. Disk/cache failures must not interrupt an otherwise healthy live source. Failed source opens, unavailable `ffmpeg`, or an unreadable audio position return a small valid WAV tone instead of an HTTP error for a valid audio token; the following spoken Gather offers next/retry/back. A mid-stream network loss, provider outage, or application process restart still cannot be guaranteed recoverable.

- Public readiness: `GET /api/hotline/health` returns `enabled`, `ready`, `warming`, and menu `version: 2`; it does not expose credentials or caller data.
- Admin diagnostics: authenticated `GET /api/admin/hotline-status` returns aggregate catalog-wait, audio-failure, and signature-rejection counts plus the catalog load time. Counters reset on process restart. Signature rejection logs contain the route only.
- Incoming call webhook: keep the configured SignalWire voice URL and method **POST** unchanged. Test the greeting, wait through the entire menu, then try category submenus, page changes, seek, pause/resume, and `*`/`0`.
- Hosting matters: Render Free services sleep after 15 idle minutes and can take about a minute to start. No application code can answer a call while its host is asleep. Use an always-on backend for production calling, and configure the provider's fallback handler if the account supports one. This change does not purchase hosting or modify the SignalWire account.

References: [SignalWire Gather](https://signalwire.com/docs/compatibility-api/cxml/reference/voice/gather), [Render Free service limitations](https://render.com/docs/free).

Before enabling publicly, send a test request with the variables unset (it should receive a 404), then configure the variables, redeploy, enable the hotline, and call the number. Check Render logs for `hotline menu failed` or `hotline audio failed` without sharing credentials. Disable it immediately with `HOTLINE_ENABLED=false` if the test is unsuccessful.

### Connect a SignalWire number

The repository includes a local setup helper for creating and assigning a Fabric cXML Webhook. It uses SignalWire's documented Basic authentication (`Project ID` as the username and `API token` as the password), prompts for missing credentials with the API token hidden, reuses an existing matching webhook, creates one only when needed, and verifies both operations before and after assignment. It never creates or purchases a phone number and never changes Render settings.

Run it from this backend directory with credentials supplied only to the local shell:

```bash
export SIGNALWIRE_SPACE_URL='https://shivti.signalwire.com'
export SIGNALWIRE_PHONE_NUMBER='+12097744884'
npm run signalwire:setup
```

The script prompts for `SIGNALWIRE_PROJECT_ID` and hides `SIGNALWIRE_API_TOKEN` when they are not already set in the local shell. It then prompts before creating a new webhook (an existing matching webhook is reused) and again before assigning the existing number. For a non-interactive run, provide the variables through a local secret manager and add `-- --yes`. Do not put these variables in `.env`, GitHub, Render, shell history, or chat; use a local secret manager or an environment injected by your terminal. The script prints only resource IDs and non-secret configuration.

The API calls are:

1. `POST /api/fabric/resources/cxml_webhooks` with the Render voice URL, `POST`, and `calling`.
2. `POST /api/fabric/resources/{resource_id}/phone_routes` with the existing phone number ID and `handler: calling`.
3. Verification through the resource and phone-number endpoints.

After the script succeeds, configure the Render hotline variables documented above, leave `HOTLINE_ENABLED=false` while checking signature verification, then enable it only after an actual incoming call succeeds. The script does not perform or claim a phone-call test.

The web Home page requests `/api/home?summary=1` first, then `/api/home/calendar` for date-aware Featured Shiurim and this week's Parsha. Calendar results refresh automatically once a minute. This uses the same cached recursive Drive metadata as the other library routes. Date-based Featured entries parse dates from recording titles/friendly titles and include only today or the preceding four calendar dates; explicit Admin selections are also retained and IDs are deduplicated. The Parsha shelf is selected from the current Shabbat reading for `HEBCAL_LOCATION`, excludes holiday readings, and is restricted to the configured `settings.weeklyParshaCategoryId` subtree (falling back to a category named `Shmuzin`). Recordings match explicit parsha metadata first and then title tokens in common transliterations or Hebrew.

Categories are stored as a backward-compatible flat array with optional `parentId` links, enabling arbitrarily nested application-level folders without touching Google Drive. `folderIds` may reference any Drive folder under the recordings root; Admin browses those folders lazily through `/api/admin/drive/folders`, and recursive discovery applies assignments to descendants without sibling leakage. Per-category `calendarDate`, `calendarTime`, and `timeZone` values are independent. Category pages filter their own assigned recordings by duration with a ±1-minute tolerance. Existing category records need no data migration: absent schedule values remain unset and use `RECORDING_TIME_ZONE` as the time-zone default. No prior shared category date/time setting exists in the current source, so there is no legacy global value to migrate.

Public page visits are recorded through `/api/analytics/pageview` using a random first-party browser ID. The backend stores only a daily HMAC digest, page-view total, and configured-site-timezone date in the durable content store; it does not retain IP addresses. Duplicate event IDs are ignored, admin paths are not tracked, and `/api/admin/analytics` is admin-only. Counts are approximate because browsers can clear storage, use private browsing, or visit from multiple devices.

## Local run

```bash
npm install
GOOGLE_SERVICE_ACCOUNT_JSON=... npm start
```

The service reads the local credential file when `GOOGLE_SERVICE_ACCOUNT_JSON` is absent. Do not place credentials in this repository.


## Rabbi profiles and the Breitowitz catalog

Speaker 414 is registered as Rabbi Yitzchak Breitowitz, with a public photo and three library sections: Parsha, Q&A, and Holidays. Only matching public audio classes are included; protected, premium, inactive, and unrelated classes are excluded. Parsha and holiday classes use their source topic subfolders; Q&A uses Hebrew-year subfolders. The existing Rabbi M Pfeifer integration retains its Drive year-folder mapping.

External catalogs are fetched completely in batches of at most three requests and refreshed every 15 minutes. Existing cached classes remain available during a source outage. No new credentials or environment variables are required. Imported classes participate in the same search, seasonal shelves, recordings pages, time-frame selection, and listener controls as the rest of the public catalog. Admin can edit or disable the imported Rabbi profile.

`GET /api/rabbis/:id?overview=1` returns the total, latest eight recordings, recording IDs for local resume matching, and immediate folders. The existing summary and full-profile contracts remain available. Folder responses can include recursive `recordingCount`; a missing count means discovery is still warming. The web profile preserves nested folders, supports URL breadcrumbs/browser Back, and displays direct recordings alongside child folders. Public page caches retain stale data during refresh errors, and lower homepage shelves mount near the viewport.

Validate the profile/import behavior with `npm run test:rabbis`. The frontend cache regressions run from the app root with `node scripts/public-api-cache.test.cjs`.

Speaker 657 is registered as Rabbi Moshe Don Kestenbaum. Only titles containing Olam Ha’Kavod or Getting Healthy (including apostrophe/spacing variants and the “New Series!” prefix) are imported; other series and Daf Yomi recordings are excluded. Each series has a separate folder listing classes by series number. Both series use the Rabbi’s shared Admin cover. Public matching classes are discovered across the entire speaker catalog, with larger pages for this feed and a fallback for provider page-size caps.

Rabbi photos selected in Admin are now the shared artwork for every recording assigned to that Rabbi, including imported classes, profile shelves, folders, search, seasonal shelves, and detail/player data. Replacing an uploaded photo versions its URL to refresh image caches. Removing it clears the shared artwork; unassigned recordings keep their existing covers. Admin saves also clear public response caches so subsequent navigation loads the new cover.
