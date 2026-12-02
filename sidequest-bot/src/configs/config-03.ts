// Config 03: Audio + QA + General hiring hubs
import type { ProfessionConfig, Profession } from '../types.js';
import { shouldFilterShared } from '../filters.js';

export const config = {
    turso: {
        url: process.env.TURSO_DATABASE_URL || '',
        authToken: process.env.TURSO_AUTH_TOKEN || '',
    },
    ai: {
        geminiKey: process.env.GEMINI_API_KEY || '',
        geminiUrl: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
        nvidiaNimKey: process.env.NIM_API_KEY || process.env.NVIDIA_NIM_API_KEY || process.env.NVIDIA_API_KEY || '',
        nvidiaNimUrl: (process.env.NIM_BASE_URL || process.env.NVIDIA_NIM_URL || 'https://integrate.api.nvidia.com/v1')
            .trim()
            .replace(/\/+$/, '')
            .includes('/chat/completions')
            ? (process.env.NIM_BASE_URL || process.env.NVIDIA_NIM_URL || 'https://integrate.api.nvidia.com/v1')
                .trim()
                .replace(/\/+$/, '')
            : `${(process.env.NIM_BASE_URL || process.env.NVIDIA_NIM_URL || 'https://integrate.api.nvidia.com/v1')
                .trim()
                .replace(/\/+$/, '')}/chat/completions`,
        nvidiaNimModel: process.env.NIM_MODEL || process.env.NVIDIA_NIM_MODEL || 'nvidia/nemotron-3-super-120b-a12b',
    },
    maxPostAgeMs: 24 * 60 * 60 * 1000,
    cleanup: { deleteAfterDays: 30 },
};

export const professions: Record<Profession, ProfessionConfig> = {
    developer: {
        name: 'Developer',
        keywords: [],
        subreddits: [],
    },
    artist: {
        name: 'Artist/Designer',
        keywords: [],
        subreddits: [],
    },
    'voice-actor': {
        name: 'Voice Actor',
        keywords: [],
        subreddits: [],
    },
    'video-editor': {
        name: 'Video Editor',
        keywords: [],
        subreddits: [],
    },
    writer: {
        name: 'Writer',
        keywords: [],
        subreddits: [],
    },
    audio: {
        name: 'Audio/Music',
        keywords: [
            'sound designer', 'audio engineer', 'sound engineer', 'music composer', 'composer',
            'music producer', 'mixing engineer', 'mastering engineer', 'audio mixing', 'mix and master',
            'podcast editor', 'podcast editing', 'podcast producer', 'audio editor',
            'sound effects', 'sfx', 'foley', 'game audio', 'beatmaker',
            'looking for composer', 'need sound designer',
        ],
        subreddits: [
            'forhire',
            'audioengineering',
            'indiegames',
            'WeAreTheMusicMakers',
            'filmscoring', // added 2026-11-06: ~0.2 paid posts/day, many are "[NOT PAID]" student films the scorer drops
            'gamedev',
        ],
    },
    qa: {
        name: 'QA/Tester',
        keywords: [
            'qa tester', 'qa engineer', 'quality assurance', 'game tester',
            'beta tester', 'playtester', 'looking for qa', 'need tester',
        ],
        subreddits: [
            'forhire',
            'gameDevClassifieds',
            'playtesters', // added 2026-10-11
            'gamedev',
        ],
    },
    'virtual-assistant': {
        name: 'Virtual Assistant',
        keywords: [],
        subreddits: [],
    },
};

export const allSubreddits = [
    ...professions.audio.subreddits,
    ...professions.qa.subreddits,
    'gameDevClassifieds',
    'INAT',
    'gamedev',
];

export function validateConfig(): void {
    const required = [
        ['TURSO_DATABASE_URL', config.turso.url],
        ['TURSO_AUTH_TOKEN', config.turso.authToken],
    ];
    const missing = required.filter(([_, value]) => !value);
    if (!config.ai.geminiKey && !config.ai.nvidiaNimKey) {
        missing.push(['GEMINI_API_KEY or NIM_API_KEY', '']);
    }
    if (missing.length > 0) {
        throw new Error(`Missing: ${missing.map(([name]) => name).join(', ')}`);
    }
}

export function shouldFilterPost(title: string, content: string): boolean {
    const text = `${title} ${content || ''}`.toLowerCase();
    const negativeFilters = [
        '[for hire]', 'i am a developer', 'i\'m a developer',
        'hire me', 'my portfolio', 'available for hire',
    ];
    return negativeFilters.some((filter) => text.includes(filter.toLowerCase()))
        || shouldFilterShared(title, content);
}

export function getAllSubreddits(): string[] {
    return [...new Set(allSubreddits)];
}
