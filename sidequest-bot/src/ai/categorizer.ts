import { config } from '../config.js';
import type { Profession, CategorizationResult } from '../types.js';
import { professions } from '../config.js';
import { generateTextWithFallback } from './client.js';

/**
 * AI-based profession categorization using Gemini with NVIDIA NIM fallback.
 * Falls back to keyword matching if AI is unavailable.
 */

const professionDescriptions: Record<Profession, string> = {
    developer: 'Software development, programming, web/mobile app development, frontend/backend engineering',
    artist: 'Visual art, illustration, graphic design, UI/UX design, concept art, game art',
    'voice-actor': 'Voice acting, voice-over work, narration, character voices, audiobooks',
    'video-editor': 'Video editing, motion graphics, VFX, post-production, color grading',
    writer: 'Writing, copywriting, content writing, technical writing, scriptwriting',
    audio: 'Sound design, music composition/production, audio engineering, mixing, mastering, podcast editing/production, game audio, Foley',
    qa: 'Software, web, app, or game quality assurance, QA engineering, bug reporting, playtesting, test automation (not manufacturing/factory/lab QC)',
    'virtual-assistant': 'Virtual assistance, administrative support, project management, data entry',
};

interface AIResponse {
    matches: { profession: Profession; confidence: number }[];
}

async function categorizeWithAI(text: string): Promise<CategorizationResult> {
    const professionList = Object.values(professions).map((p) => ({
        id: Object.keys(professions)[Object.values(professions).indexOf(p)] as Profession,
        name: p.name,
        description:
            professionDescriptions[
                Object.keys(professions)[Object.values(professions).indexOf(p)] as Profession
            ],
    }));

    const prompt = `You are a job posting classifier. Analyze this job post and determine which professions it matches.

JOB POST:
${text}

PROFESSION OPTIONS:
${professionList.map((p) => `- ${p.id}: ${p.name} (${p.description})`).join('\n')}

TASK:
1. Identify which profession(s) this job post is hiring for
2. A job can match MULTIPLE professions (e.g., "React developer who can design UI" matches both developer and artist)
3. Return ONLY a JSON array with format: {"matches": [{"profession": "profession-id", "confidence": 0.0-1.0}]}
4. Only include professions with confidence >= 0.5
5. Confidence > 0.8 means the job is clearly for this profession
6. Confidence 0.5-0.8 means the job might involve this profession

Return ONLY the JSON, no explanation.`;

    const content = await generateTextWithFallback({
        prompt,
        temperature: 0.1,
        maxOutputTokens: 1500,
        taskLabel: 'categorization',
    });

    const cleaned = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const parsed = JSON.parse(cleaned) as AIResponse;

    return {
        professions: parsed.matches.map((m) => m.profession),
        confidence: parsed.matches.reduce((min, m) => Math.min(min, m.confidence), 1),
    };
}

export function categorizeWithKeywords(title: string, content: string | null): CategorizationResult {
    const text = `${title} ${content || ''}`.toLowerCase();
    const matchedProfessions: Profession[] = [];
    const professionKeys = Object.keys(professions) as Profession[];

    for (const professionKey of professionKeys) {
        const profession = professions[professionKey];
        const hasMatch = profession.keywords.some((keyword) => text.includes(keyword.toLowerCase()));
        if (hasMatch) {
            matchedProfessions.push(professionKey);
        }
    }

    if (matchedProfessions.length === 0) {
        return { professions: [], confidence: 0 };
    }

    return { professions: matchedProfessions, confidence: 0.6 };
}

export async function categorizePost(title: string, content: string | null): Promise<CategorizationResult> {
    const text = `${title}\n\n${content || ''}`.trim();

    if (text.length < 50) {
        console.log('📝 Post too short, using keyword matching');
        return categorizeWithKeywords(title, content);
    }

    if (config.ai.geminiKey || config.ai.nvidiaNimKey) {
        try {
            return await categorizeWithAI(text);
        } catch (error) {
            console.warn('⚠️ AI categorization failed, falling back to keywords:', error);
        }
    }

    console.log('🔍 Using keyword-based categorization');
    return categorizeWithKeywords(title, content);
}

export function heuristicSummary(title: string, content: string | null): string | null {
    if (!content || !content.trim()) return null;

    const paragraphs = content
        .split(/\n\s*\n/)
        .map((p) => p.trim())
        .filter(Boolean);
    const first = (paragraphs[0] || content).replace(/\s+/g, ' ').trim();
    if (!first) return null;

    const clipped = first.split(' ').slice(0, 100).join(' ').trim();
    if (!clipped) return null;

    const isEcho = clipped.toLowerCase() === title.trim().toLowerCase();
    return isEcho ? null : clipped;
}

export async function generateSummary(title: string, content: string | null): Promise<string> {
    const text = `${title}\n\n${content || ''}`.trim();

    if (text.length < 50) {
        return title;
    }

    const prompt = `Summarize this job post in 1-2 sentences (max 100 words). Focus on:
1. What profession is needed
2. Key requirements/skills
3. Any notable details (pay, timeline, etc.)

JOB POST:
${text}

Summary:
- Write in plain English.
- Do not use bullets or markdown.
- Do not include disclaimers or analysis labels.`;

    if (config.ai.geminiKey || config.ai.nvidiaNimKey) {
        try {
            const raw = await generateTextWithFallback({
                prompt,
                temperature: 0.3,
                maxOutputTokens: 1000,
                taskLabel: 'summary generation',
            });

            const cleaned = raw.replace(/^summary:\s*/i, '').trim();
            const words = cleaned.split(/\s+/).filter(Boolean);
            const normalized = words.slice(0, 100).join(' ').trim();
            const isEcho =
                normalized.toLowerCase() === title.trim().toLowerCase() &&
                Boolean(content && content.trim());

            if (normalized && !isEcho) {
                return normalized;
            }
        } catch (error) {
            console.warn('⚠️ AI summary failed:', error);
        }
    }

    return heuristicSummary(title, content) || title;
}

