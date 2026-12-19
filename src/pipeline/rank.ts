import type { ContentItem, ThemeId } from '../types.js';
import { THEMES, matchesTheme } from '../themes.js';

export function hoursSince(iso: string, now: Date = new Date()): number {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 999;
  return Math.max(0, (now.getTime() - t) / 3_600_000);
}

/** score = source weight + recency + theme keyword hit + stack/topic signals. */
export function scoreItem(
  item: ContentItem,
  sourceWeight: number,
  themeId: ThemeId,
  now: Date = new Date(),
): number {
  const recency = Math.max(0, 3 - hoursSince(item.publishedAt, now) / 24);
  const text = `${item.title} ${item.summary}`;
  const themeHit = matchesTheme(text, themeId) ? 2 : 0;
  const stackHit = item.stack.length > 0 ? 0.5 : 0;
  const topicHit = THEMES[themeId].topics.some((topic) => item.topics.includes(topic)) ? 1 : 0;
  return sourceWeight * 2 + recency + themeHit + stackHit + topicHit;
}

export function rankItems(
  items: ContentItem[],
  weights: Record<string, number>,
  themeId: ThemeId,
  now: Date = new Date(),
): ContentItem[] {
  return items
    .map((item) => ({ ...item, score: scoreItem(item, weights[item.sourceId] ?? 1, themeId, now) }))
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.title.localeCompare(b.title));
}
