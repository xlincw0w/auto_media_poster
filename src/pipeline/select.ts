import type { ContentItem, ThemeId } from '../types.js';
import { THEMES, matchesTheme } from '../themes.js';
import { rankItems } from './rank.js';

export interface SelectOptions {
  themeId: ThemeId;
  min?: number;
  max?: number;
  now?: Date;
}

function isThemeRelevant(item: ContentItem, themeId: ThemeId): boolean {
  if (themeId === 'recap') return true;
  const text = `${item.title} ${item.summary}`;
  return matchesTheme(text, themeId) || THEMES[themeId].topics.some((topic) => item.topics.includes(topic));
}

/**
 * Deterministic selection: theme-relevant items first, source diversity on the
 * first pass, then remaining relevant items, then the rest as backfill.
 */
export function selectItems(
  items: ContentItem[],
  weights: Record<string, number>,
  options: SelectOptions,
): ContentItem[] {
  const max = options.max ?? 5;
  const ranked = rankItems(items, weights, options.themeId, options.now ?? new Date());
  const preferred = ranked.filter((item) => isThemeRelevant(item, options.themeId));
  const rest = ranked.filter((item) => !isThemeRelevant(item, options.themeId));

  const chosen: ContentItem[] = [];
  const chosenIds = new Set<string>();
  const seenSources = new Set<string>();

  const push = (item: ContentItem) => {
    if (chosen.length >= max || chosenIds.has(item.id)) return false;
    chosen.push(item);
    chosenIds.add(item.id);
    return true;
  };

  for (const item of preferred) {
    if (chosen.length >= max) break;
    if (seenSources.has(item.sourceId)) continue;
    if (push(item)) seenSources.add(item.sourceId);
  }
  for (const item of preferred) {
    if (chosen.length >= max) break;
    push(item);
  }
  for (const item of rest) {
    if (chosen.length >= max) break;
    push(item);
  }

  return chosen.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
}
