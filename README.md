# GitHub Action Bots

This repository contains GitHub Actions workflows for automating routine tasks for FNworks services.

## Purpose

This public repository is used to run GitHub Actions with unlimited free minutes, helping to:
- Keep backend services alive (prevent cold starts on free tier hosting)
- Automate routine maintenance tasks
- Monitor service health

## Workflows

### Keep Backend Alive

**File**: `.github/workflows/keep-backend-alive.yml`

- **Schedule**: Every 10 minutes
- **Purpose**: Pings the FNworks backend health endpoint to prevent Render free tier from spinning down the service
- **Target**: `https://fnworks-dev-backend-th12.onrender.com/health`

### Leadgen Bot (Reddit + Hacker News)

**File**: `.github/workflows/leadgen-bot.yml`

- **Schedule**: Off since 2026-10-14 (manual dispatch only)
- **Purpose**: Scrapes Reddit and Hacker News for potential leads, scores them with AI, saves to database, and sends Discord notifications for high-quality leads
- **Source Code**: `leadgen-bot/`

### Leadgen Twitter Bot

**File**: `.github/workflows/leadgen-twitter-bot.yml`

- **Schedule**: Off since 2026-10-14 (manual dispatch only)
- **Purpose**: Scrapes Twitter/X for potential leads using TwitterAPI.io, scores them with AI, saves to database, and sends Discord notifications
- **Source Code**: `leadgen-bot/`

### Research Bot (Problem Discovery)

**File**: `.github/workflows/research-bot.yml`

- **Schedule**: Off since 2026-10-14 (manual dispatch only)
- **Purpose**: Discovers and analyzes problems from various sources, scores them for relevance, saves to database, and sends Discord notifications
- **Source Code**: `research-bot/`

### SideQuest Bots (Split Runs)

**Files**: `.github/workflows/sidequest-bot-01.yml` … `sidequest-bot-04.yml`

- **Schedule**: every 4 hours each, staggered — 01 at :00 (0,4,8…UTC), 02 at :30, 03/04 same pattern offset +2h; effective coverage every 2 hours
- **Purpose**: scrape Reddit hiring subreddits via Arctic Shift API, detect job intent, categorize profession, analyze, summarize, write to SideQuest `job_posts` (Turso/LibSQL)
- **Role since 2026-10-10: backup.** Reddit blocks GitHub runners (429) and Arctic Shift can go down (522 since 2026-10-09), so production Reddit jobs are fetched on the owner's laptop: cron runs `sidequestboard-job-fetcher/scripts/domain/run_reddit_scraper.sh`, which calls `sidequest-bot/scripts/reddit_local_fetch.py` (RSS feeds read through the logged-in pi-browser profile `reddit-scraper` by `reddit_browser_fetch.mjs`, because Reddit blocks every `.json` listing from the laptop since 2026-11-04 even logged in; then logged-out RSS, then Arctic Shift) and runs the same 4 configs with `REDDIT_PREFETCH_FILE`. Local secrets live in `sidequest-bot/.env` (gitignored). Local runs remember AI rejections for 24 h (`REDDIT_REJECTED_FILE`), so the 2-hourly runs don't re-score the same posts. Tests: `cd sidequest-bot && npm test`.
- **Outage behavior on GitHub**: stops after the first 4 subreddits fail, no second pass when most failed, and a mirror outage exits green (no failure email). `insertJob` skips posts already stored, so laptop and GitHub can overlap safely.
- **Configs**: `sidequest-bot/src/configs/config-01.ts` (Dev+Artist) … `config-04.ts` (VA+Startups); selected via `CONFIG` env. Added 2026-10-11 on trial and kept (all yield jobs; board cards in the 14 days to 11-04): FindVideoEditors 102, VideoEditor_ForHire 50, VideoEditingJobs 46, playtesters 35 (the main QA source), ComicBookCollabs 22, voicework 10. Added 2026-10-26: HireaWriter, freelancewriting, ContentWritingJobs, hiring (VA, 22 cards). r/drawforhire was removed on 11-04 (the community no longer exists), and 24 more that gave no card in 14 days (webdev, reactjs, javascript, python, node, Frontend, pixelart, 3Dmodeling, VideoEditing, editors, youtubers, Premiere, freelanceWriters, freelance, SoundDesign, GameAudio, composers, softwaretesting, remotework, WorkOnline, digitalnomad, cofounder, Entrepreneur, indiehackers): 38 remain, ~40% fewer Reddit pages per run. RSS posts get their NSFW flag from Arctic Shift (`mark_nsfw`)
- **Cleanup**: bot-01 deletes Reddit cards older than 30 days, except ones a user saved or drafted a reply for (they live on in the user's job tracker)
- **Duplicates**: `sidequest-bot/src/dedupe.ts` treats a post as a copy of a stored job (same author + title, same author + body opening, or the same long text from any account, within 30 days) and skips it before scoring and again before insert. Byte-identical copies run in the job-fetcher's X and Discord scrapers; change all three together
- **Timeout**: 30 min per run (`timeout-minutes: 30`; raised for thinking-model latency)
- **Concurrency**: per-workflow group with `cancel-in-progress: true`
- **Legacy**: `.github/workflows/sidequest-bot.yml` is workflow_dispatch-only (dormant since 2026-02)
- **Dead-man switch** (`sidequest-deadman.yml`, hourly): alerts Discord when a split workflow has no success in 20 h, or when no new Reddit job reached the board for 8 h (then every 4 h)

### SideQuest Backfill Summaries

**File**: `.github/workflows/sidequest-backfill-summaries.yml`

- **Trigger**: manual (`workflow_dispatch` only)
- **Purpose**: regenerate AI summaries for existing `job_posts` rows

#### AI Fallback Chain (SideQuest)

All AI tasks (intent detection, categorization, analysis, summaries) use `sidequest-bot/src/ai/client.ts`:

1. **Free OpenRouter models via LLM proxy** — `LLM_PROXY_MODELS` (default `openrouter/ernie-5.5-flash-preview:free,openrouter/nemotron-3-ultra-550b-a55b:free`; shared 1000 req/day cap, then Gemini takes over)
2. **Gemini pool** (fallback) — model-major: for each model, try every key before moving on.
   - Keys: `GEMINI_API_KEYS` (comma-separated, one per Google project; free limits are per project) plus legacy `GEMINI_API_KEY` / `GEMINI_BACKUP_KEY_1` / `GEMINI_BACKUP_KEY_2`. The starting key rotates per call.
   - 401/403/429/`API_KEY_INVALID` → next key, same model. 503/timeout/cut-off → next model.
   - Models: `gemini-3.1-flash-lite` → `gemini-3.1-flash-lite-preview` → `gemini-3.5-flash-lite` (override with `GEMINI_MODELS`)
   - Same pool rules as the app's AI replies (`sidequest-board`) and the Twitter/Discord scrapers (`sidequestboard-job-fetcher`).
3. **NVIDIA NIM cascade** — `nvidia/nemotron-3-super-120b-a12b` → `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (override via comma-separated `NIM_MODELS` env; `NIM_MODEL` = legacy single-model override)

Notes:
- `gemma-4-31b-it` is a thinking model; client extracts non-`thought` parts only (thinking text never leaks into parsed JSON)
- Thinking tokens count against `maxOutputTokens`; budgets: intent 1000, categorization 1500/1000 (batch), analysis 2500
- Retryable HTTP: 408/429/500/502/503/504. `SIDEQUEST_AI_MAX_ATTEMPTS=2` in CI; retry also happens via the key×model and NIM model cascades
- Per-request timeout: `SIDEQUEST_AI_TIMEOUT_MS=15000`
- NIM model history: `meta/llama-3.1-8b-instruct` hit NVIDIA EOL 2026-08-26; `nvidia/nemotron-3.5-lightning-30b-a3b` listed but unusable (inference hangs); `meta/muse-glimmer-30b` works but 20-30s/call, exceeds timeout; `mistralai/mistral-nemotron` returns 500s. If swapping NIM models, verify latency + JSON reliability in CI first
- Task-level fallbacks: keyword-based categorization and heuristic intent detection run when all AI providers fail
- **Fallback chain verified end-to-end in CI** (2026-09-02): Gemini-keys-dead → NIM serves; NIM primary dead → backup model serves; all dead → clean error
- **Run Health**: writes run tracking rows to `sidequest_runs`, fails on stale feed freshness beyond threshold
- **Optional Secrets**: `SIDEQUEST_REDDIT_CLIENT_ID`, `SIDEQUEST_REDDIT_CLIENT_SECRET` for Reddit OAuth fetches

#### Content Filtering (SideQuest)

Three-layer filter pipeline (all config variants share `sidequest-bot/src/filters.ts`):

1. **Fetch-time**: Reddit `over_18` flagged posts dropped immediately (both `index-split.ts` and `sources/reddit.ts`)
2. **NSFW keywords** (`isNsfwContent`): blocks posts offering/requesting adult work even when unflagged — nsfw, 18+, hentai, fetish, kink(s), lewd, nudes, r34, yiff, onlyfans, etc.
3. **Junk tightening** (`isJunkContent`): title-only `[For Hire]`/`[Hiring]` tags with no body, `discord.gg` invite spam, link-shortener spam (bit.ly, tinyurl, cutt.ly)

Plus existing per-config `negativeFilters` (self-promotion, advice-seeking, surveys, etc.) and AI hiring-intent detection (strict: rejects offers-of-service, commission schemes, vague posts).

### SideQuest Reliability

- **Failure alerting**: all 5 sidequest workflows post to Discord (`DISCORD_WEBHOOK_URL` secret) on `failure()`
- **Dead-man switch**: `.github/workflows/sidequest-deadman.yml` — hourly cron checks last success of each bot workflow; alerts Discord if any is >20h stale (GitHub Actions cron drops/delays scheduled runs under load — observed gaps up to 16h with ~20-30% missed 4h-cycles, so threshold must stay well above the 4h cadence)
- **Retry/timeout budget**: 2 attempts per provider tier, 15s per request, 30min per run

## Why This Repository Exists

GitHub Actions provides **unlimited free minutes** for public repositories, but private repositories are limited to 2,000 minutes/month.

By hosting automation workflows in this public repository, we can:
- Run frequent tasks (e.g., every 10 minutes) without hitting usage limits
- Keep the main backend repository private for security
- Separate automation logic from application code

## Security

- This repository contains **no sensitive code** or credentials
- All secrets are stored as GitHub repository secrets
- Database operations use environment variables only
