import { z } from 'zod';
import type { ContentItem, Draft, DraftCopy, ThemeId } from '../types.js';
import { THEMES } from '../themes.js';
import { pickTip } from '../tips/bank.js';
import { clampText } from './normalize.js';
import { assembleThread } from '../formatters/xThread.js';
import { isFrenchText } from '../text/language.js';

/** Schema validated on the generator LLM output. */
export const draftCopySchema = z.object({
  hook: z.string().min(1),
  tip: z.object({ title: z.string().min(1), body: z.string().min(1) }),
  news: z
    .array(
      z.object({
        sourceId: z.string().min(1),
        title: z.string().min(1).max(200),
        whyItMatters: z.string().min(1),
      }),
    )
    .min(1),
  hashtags: z.array(z.string()).max(2),
});

/** French "why it matters" sentences for the deterministic fallback (no invented facts). */
const NEWS_WHY_BANK = [
  'À lire pour garder une longueur d’avance sur votre stack.',
  'Un point concret à réexploiter dès la prochaine itération.',
  'Le genre de détail qui évite des heures de débogage.',
  'À garder en tête pour vos prochains choix techniques.',
];

function hashSeed(seed: string): number {
  return [...seed].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7);
}

/** French headline for the fallback: keeps a French source title, otherwise a neutral French one. */
function frenchHeadline(item: ContentItem, themeLabel: string): string {
  const sourceTitle = clampText(item.title.trim(), 90);
  if (isFrenchText(sourceTitle)) return sourceTitle;
  return `Nouveauté ${themeLabel} — ${item.sourceName}`;
}

/** Deterministic French copy used when the LLM is unavailable/rejected (rules-only validation). */
export function buildTemplateCopy(options: { themeId: ThemeId; dateKey: string; items: ContentItem[] }): DraftCopy {
  const theme = THEMES[options.themeId];
  const tip = pickTip(options.themeId, options.dateKey);
  const news = options.items.slice(0, 4).map((item) => ({
    sourceId: item.id,
    title: frenchHeadline(item, theme.label),
    whyItMatters: NEWS_WHY_BANK[hashSeed(item.id) % NEWS_WHY_BANK.length]!,
  }));
  return {
    hook: `Au programme aujourd'hui : ${theme.label.toLowerCase()} et l'actu dev à ne pas manquer.`,
    tip,
    news,
    hashtags: theme.defaultHashtags.slice(0, 2),
  };
}

export interface TemplateDraftOptions {
  runId: string;
  dateKey: string;
  dateLabel: string;
  themeId: ThemeId;
  attempt: number;
  items: ContentItem[];
  maxChars: number;
  maxThread: number;
}

export function buildTemplateDraft(options: TemplateDraftOptions): Draft {
  const initialItems = options.items.slice(0, 4);
  let copy = buildTemplateCopy({ themeId: options.themeId, dateKey: options.dateKey, items: initialItems });
  const assembled = assembleThread({
    dateLabel: options.dateLabel,
    themeId: options.themeId,
    copy,
    items: initialItems,
    maxChars: options.maxChars,
    maxThread: options.maxThread,
  });
  const usedIds = new Set(assembled.items.map((item) => item.id));
  copy = { ...copy, news: copy.news.filter((entry) => usedIds.has(entry.sourceId)) };
  return {
    runId: options.runId,
    dateKey: options.dateKey,
    theme: options.themeId,
    attempt: options.attempt,
    createdAt: new Date().toISOString(),
    tweets: assembled.tweets,
    items: assembled.items,
    copy,
    generator: 'template',
  };
}
