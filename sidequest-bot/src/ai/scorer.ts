/**
 * Single-call job scorer: intent + professions + summary + analysis + quality score.
 * Replaces the old 4-call chain (intent, categorize, summary, analyze) per post.
 * Score semantics match sidequestboard-job-fetcher (twitter/discord) so Reddit
 * rows rank on the same scale: score 1-10, match_score 0-100.
 */

import type { JobAnalysis, Profession, RawPost } from '../types.js';
import { generateTextWithFallback, hasAIProvider } from './client.js';
import { categorizeWithKeywords, heuristicSummary } from './categorizer.js';
import { keywordIntentCheck } from './intent-detector.js';

export interface JobScore {
    title?: string | null; // the AI's plain title for the work; shown when the post's own says nothing (displayTitle)
    isJob: boolean;
    professions: Profession[];
    confidence: number;
    summary: string;
    analysis: JobAnalysis;
    score: number;       // 1-10
    notSideQuest?: string | null; // job boards only: which of the owner's rules rules the post out
    matchScore: number;  // 0-100
    method: 'ai' | 'keyword';
    reason: string;
}

const VALID_PROFESSIONS: Profession[] = [
    'developer', 'artist', 'voice-actor', 'video-editor',
    'writer', 'audio', 'qa', 'virtual-assistant',
];

const PROMPT = `You score {platform} posts for SideQuest Board, a board of PAID freelance gigs.

Professions:
- developer: software/web/app/game programming
- artist: illustration, character art, commissions, graphic/logo design, UI/UX, concept art, 2D/3D, pixel art
- voice-actor: voice over, narration, dubbing
- video-editor: video editing, motion graphics, animation, VFX
- writer: copywriting, content, technical, script writing
- audio: sound design, music composition/production, audio engineering, mixing, mastering, podcast editing/production
- qa: software, web, app, or game QA testing, bug reporting, playtesting, test automation (NOT manufacturing, factory, print, food, warehouse, or medical/lab QC)
- virtual-assistant: admin, scheduling, inbox, data entry, bookkeeping, customer or chat support for a business (never adult-content "chatter" work; {vaRule})
List the main profession first: the work the post mostly pays for. Add another only if the post also pays for that work as a
separate role or deliverable; a skill that helps the main work doesn't count (a video editor who writes captions is ["video-editor"],
a YouTube channel designer is ["artist"]).

POST ({where}):
Title: {title}
Content: {content}

Decide:
1. isJob: true ONLY if the poster is HIRING/paying someone for specific work.
   false for: people offering their own services ([For Hire], [FH], "commissions open", portfolios),
   advice/questions, showcases, selling things, cofounder/partner hunts, surveys, MLM/commission sales.
2. score 1-10, judged as a freelancer deciding whether to apply:
   9-10: explicit fair pay (amount or rate), clear deliverables (what, how many, style/refs), timeline or contact method.
   7-8: paid with clear work, a detail or two missing.
   5-6: paid but vague, or pay "negotiable"/"DM for budget".
   3-4: lowball pay (e.g. $5-20 for a full illustration or logo), spec work/contests, "exposure", revenue share, equity only, heavy red flags.
   1-2: not a real job, unpaid, scam, spam, adult/NSFW, or written in / mixing in sentences or phrases of another language (Indonesian, Spanish, Tagalog, ...). We only list English posts; a lone greeting ("Hola!") or foreign names are fine.
   Scams score 1: handing over, renting or lending an account, identity or residency to the poster (Stripe/PayPal/bank, Upwork/LinkedIn/Reddit logins, "US person/partner" for a "simple online project", sign-up + KYC/verification tasks), paid fake engagement (scripted comments or reviews made to look genuine), proxy job interviews ("interview support"), promising to commission everyone who applies or overpay-and-refund setups, and generic work-from-home blasts (typing, retyping, data entry, translation) with no specific client or project.
   Posting supplied videos or slideshows on your own social accounts (clippers, UGC, TikTok posters) is not account rental: judge it as a normal gig.
   Art-specific: reward reference images, usage rights, size/count of pieces, realistic budget. Penalise "art trade", "portfolio piece", "free test piece", "AI art fix for cheap".
3. match_score 0-100: overall rank value (roughly score*10, adjust within the band for detail quality).{boardRules}

Return ONLY JSON, no markdown:
{"title":"Character reference sheet for an original character","isJob":true,"professions":["artist"],"confidence":0.9,"score":7,"match_score":72,
"summary":"1-2 plain sentences: what they need and pay",
"project_type":"Character illustration" or null,
"tech_stack":["Procreate"] or [],
"scope":"small"|"medium"|"large"|null,
"timeline_signal":"ASAP" or null,
"budget_signal":"$60 per portrait" or null,
"red_flags":[],"green_flags":[],
"reason":"short why"}
"title": a plain title naming the work, under 80 characters; the post's own words when its title already says what the work is.`;

// Job boards list everything a company posts, so they get the owner's rules for what is a side quest
// (job-fetcher docs/handoff-new-job-sources-2026-11-05.md section 1). The Reddit prompt stays as it was.
// Asked as a named field: a weaker fallback model scored an AI-training recruiter 6/10 while its own reason said "recruiter".
const BOARD_RULES = `
4. This post comes from the job board {where}, where companies list every kind of job. Decide if it is a side quest:
   paid work a freelancer can take next to other work, done for the company that posts it, in one of the professions above.
   IS a side quest, even at a big company, ongoing, or called "contract": freelance, independent contractor (1099),
   per-project or fixed-fee work, or hourly work under about 30 hours a week. "Pay not listed" alone is fine.
   An agency or studio hiring freelancers for its own client work (content sites, design agencies, translation agencies building a
   pool of freelance translators) is NOT a staffing firm. Translation, editing and eLearning or instructional writing count as writer.
   One exception, for virtual-assistant work only (admin, data entry, bookkeeping, customer or chat support): a remote job
   is a side quest even when it is full-time, salaried, W-2 or has benefits. "full-time" and "employee" below never apply
   to it; every other label still does. If such a job is full-time, "timeline_signal" must be exactly "Full-time".
   NOT a side quest (name the first that applies):
   - "full-time" (not virtual-assistant work): full-time, 30-40+ hours a week, an annual salary, a full-time contract (e.g. 6 months at 40 h/week),
     or a fixed-length contract ("12+ months", "24 months") that states no part-time hours;
   - "employee" (not virtual-assistant work): the post itself says this role is W-2, on payroll, an employee, or gets benefits (shifts: nurses,
     faculty, student workers, seasonal or temp staff). Benefits offered only to full-time staff don't count;
   - "staffing": a staffing firm, consultancy or recruiter placing someone with its client ("our client is seeking", a client
     name, W2/C2C, visa terms, "contingent on contract award");
   - "outside professions": business roles the professions above don't cover: marketing, SEO, sales, strategy, operations, management or leadership,
     legal or paralegal, finance (bookkeeping is virtual-assistant), HR, recruiting, medical or clinical, teaching, tutoring or mentoring, logistics, customer support management,
     manufacturing/factory/print/food/warehouse quality control ("Production QC"), and lead, architect or principal roles that run a team or a client's systems;
   - "AI training": training or evaluating AI (e.g. "bilingual expert $30-65/hr");
   - "location": limited to people in one country other than the US, or on-site outside the US;
   - "commission": paid mainly by commission; "unpaid trial": pay only after an unpaid trial;
   - "other": paid research studies, surrogacy, crypto business development or exam-taking.
   Add "not_side_quest" to the JSON: the quoted label that applies, or null. If one applies, score 1.`;

function clamp(n: unknown, lo: number, hi: number, fallback: number): number {
    const v = typeof n === 'number' ? n : Number(n);
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : fallback;
}

function strList(v: unknown, max = 8): string[] {
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, max) : [];
}

function nullableStr(v: unknown): string | null {
    if (typeof v !== 'string') return null;
    const t = v.trim();
    return t && !/^(null|none|not mentioned|n\/a|unknown)$/i.test(t) ? t : null;
}

function extractJson(text: string): Record<string, unknown> {
    const cleaned = text.replace(/```(?:json)?/gi, '').trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error(`No JSON object in model output: ${cleaned.slice(0, 120)}`);
    return JSON.parse(cleaned.slice(start, end + 1));
}

export function parseScore(raw: string, post: RawPost, board = false): JobScore {
    const p = extractJson(raw);
    const professions = strList(p.professions).filter((x): x is Profession =>
        VALID_PROFESSIONS.includes(x as Profession));
    const score = clamp(p.score, 1, 10, 5);
    const scope = typeof p.scope === 'string' && ['small', 'medium', 'large'].includes(p.scope)
        ? p.scope as JobAnalysis['scope'] : null;
    const summary = nullableStr(p.summary) || heuristicSummary(post.title, post.content) || post.title;
    return withoutEmployeeVA({
        title: nullableStr(p.title)?.slice(0, 120) ?? null,
        isJob: p.isJob === true,
        professions,
        confidence: clamp(Number(p.confidence) * 100, 0, 100, 70) / 100,
        summary: summary.split(/\s+/).slice(0, 100).join(' '),
        analysis: {
            project_type: nullableStr(p.project_type),
            tech_stack: strList(p.tech_stack, 5),
            scope,
            timeline_signal: nullableStr(p.timeline_signal),
            budget_signal: nullableStr(p.budget_signal),
            red_flags: strList(p.red_flags),
            green_flags: strList(p.green_flags),
        },
        score,
        notSideQuest: nullableStr(p.not_side_quest),
        matchScore: clamp(p.match_score, 0, 100, score * 10),
        method: 'ai',
        reason: nullableStr(p.reason) || '',
    }, `${post.title}\n${post.content ?? ''}`, board);
}

// A full-time, salaried or on-site assistant job is not a side gig (dashboard feedback 2026-11-07); "part-time or
// full-time" offers stay. VA as the main profession: the job goes (score 1); as a side tag: only the tag goes.
// On a job board (board = true) a full-time remote assistant job stays (owner 2026-11-17; index-boards.ts labels it "Full-time"):
// the board rules keep out staffing firms and jobs limited to another country, which a Reddit post is not checked for.
// ponytail: a keyword check, so "not full-time" also drops; job-fetcher {twitter,discord}-scraper src/ai/scorer.ts have the same rule, without the job-board part.
const FULL_TIME = /\bfull[- ]?time\b|\b(?:40|forty)\+?\s*(?:hours|hrs)\b|\bsalary\b/i;
const ON_SITE = /\bon-?site\b|\bin[- ](?:office|person)\b|\bhybrid\b/i;
// On a job board the AI's board rule reads the description (hybrid or on-site scores 2), so only the title, the board's first
// line (type, pay, place) and plain hybrid wording count here. Remote jobs' descriptions say "team off-sites to connect in
// person" or "office hubs in Boston" (2 of 4 Dynamite Jobs rejects, 2026-11-18); the AI let "a hybrid working environment" through.
const HYBRID = /\bhybrid (?:role|position|schedule|work(?:ing)?(?: (?:environment|model|arrangement|schedule))?|model|environment|arrangement)\b|\b\d(?:\s*-\s*\d)? days? (?:a|per) week (?:in|at) (?:the |our |an? )?office\b|\bin[- ]office (?:expectations?|days?|requirements?|presence)\b/i;
export function withoutEmployeeVA(s: JobScore, text: string, board = false): JobScore {
    const onSite = board ? ON_SITE.test(text.split('\n', 2).join('\n')) || HYBRID.test(text) : ON_SITE.test(text);
    const employee = onSite || (!board && FULL_TIME.test(text) && !/\bpart[- ]?time\b/i.test(text));
    if (!employee || !s.professions.includes('virtual-assistant')) return s;
    if (s.professions[0] === 'virtual-assistant') return { ...s, score: 1, matchScore: 0, reason: 'full-time or on-site assistant job' };
    return { ...s, professions: s.professions.filter((p) => p !== 'virtual-assistant') };
}

// A title that says nothing about the work ("Hiring", "Help 🥹", a Casting Call Club project name like "Eureka"):
// show the AI's title instead. Same rule in job-fetcher twitter-scraper src/ai/scorer.ts.
const FILLER = new Set('hiring hire hired we re are i m am im help paid work job jobs vacancy new alert urgent now looking for someone anyone interested budget usd the a an to of on in my me need needed offer'.split(' '));
export const junkTitle = (title: string): boolean =>
    (title.normalize('NFKC').toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => !FILLER.has(w)).length < 2;
export const displayTitle = (post: RawPost, s: JobScore): string => (junkTitle(post.title) && s.title ? s.title : post.title);

const PAY_RE = /(\$\s?\d|\d+\s?(usd|eur|gbp|€|£)|\/\s?(hr|hour)|per (hour|piece|image|page|word)|budget|paid|paying)/i;
const LOWVALUE_RE = /\b(unpaid|exposure|rev(enue)?[\s-]?share|equity only|art trade|portfolio piece|free test|volunteer)\b/i;

/** Deterministic fallback so a row never lands with a null score when every AI tier is down. */
export function keywordScore(post: RawPost): JobScore {
    const text = `${post.title}\n${post.content || ''}`;
    const intent = keywordIntentCheck(post.title, post.content);
    const cat = categorizeWithKeywords(post.title, post.content);
    let score = 5;
    if (PAY_RE.test(text)) score += 2;
    if ((post.content || '').length > 300) score += 1;
    if (LOWVALUE_RE.test(text)) score -= 3;
    score = Math.min(8, Math.max(1, score)); // ponytail: heuristic capped at 8; AI owns the top band
    return {
        isJob: intent.isJob,
        professions: cat.professions,
        confidence: cat.confidence,
        summary: heuristicSummary(post.title, post.content) || post.title,
        analysis: {
            project_type: null, tech_stack: [], scope: null, timeline_signal: null,
            budget_signal: null, red_flags: LOWVALUE_RE.test(text) ? ['unpaid / low-value compensation'] : [],
            green_flags: PAY_RE.test(text) ? ['pay mentioned'] : [],
        },
        score,
        matchScore: score * 10,
        method: 'keyword',
        reason: intent.reason || 'keyword fallback',
    };
}

const VA_RULE = 'remote freelance or part-time only: a full-time, salaried, on-site or hybrid assistant job scores 2';
const VA_RULE_BOARDS = 'remote only, full-time and salaried jobs included: an on-site or hybrid assistant job scores 2';

/** board = the job board's display name for posts from sources/boards.ts; Reddit posts leave it out. */
export async function scoreJob(post: RawPost, board?: string): Promise<JobScore> {
    if (hasAIProvider()) {
        const prompt = PROMPT
            .replace('{platform}', board ? 'job board' : 'Reddit')
            .replace('{boardRules}', board ? BOARD_RULES : '')
            .replace('{vaRule}', board ? VA_RULE_BOARDS : VA_RULE)
            .replaceAll('{where}', board || `r/${post.subreddit || 'unknown'}`)
            .replace('{title}', post.title)
            .replace('{content}', (post.content || '(no content)').slice(0, 6000));
        try {
            const raw = await generateTextWithFallback({
                prompt,
                temperature: 0.1,
                maxOutputTokens: 4096, // gemini-2.5-flash thinks ~2-3k tokens before answering; 2048 cut its JSON off
                taskLabel: 'job scoring',
            });
            return parseScore(raw, post, !!board);
        } catch (error) {
            console.warn(`⚠️ AI scoring failed, keyword fallback: ${error instanceof Error ? error.message : error}`);
        }
    }
    return keywordScore(post);
}
