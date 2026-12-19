import type { ContentItem, SourceConfig } from '../types.js';
import { DEFAULT_SOURCES } from '../sources/registry.js';
import { fetchRssSource } from '../sources/rss.js';
import { fetchHackerNewsSource } from '../sources/hackernews.js';
import { logger } from '../logger.js';

export interface CollectResult {
  items: ContentItem[];
  errors: Array<{ sourceId: string; error: string }>;
}

export interface CollectOptions {
  sinceHours?: number;
  now?: Date;
}

export async function collectItems(
  sources: SourceConfig[] = DEFAULT_SOURCES,
  options: CollectOptions = {},
): Promise<CollectResult> {
  const sinceHours = options.sinceHours ?? 72;
  const now = options.now ?? new Date();
  const cutoff = now.getTime() - sinceHours * 3_600_000;
  const enabled = sources.filter((s) => s.enabled !== false);

  const settled = await Promise.allSettled(
    enabled.map(async (source) => {
      if (source.kind === 'hackernews') return fetchHackerNewsSource(source, sinceHours, now);
      return fetchRssSource(source, now);
    }),
  );

  const items: ContentItem[] = [];
  const errors: Array<{ sourceId: string; error: string }> = [];

  settled.forEach((result, index) => {
    const source = enabled[index]!;
    if (result.status === 'fulfilled') {
      for (const item of result.value) {
        const published = Date.parse(item.publishedAt);
        if (!Number.isNaN(published) && published < cutoff) continue;
        items.push(item);
      }
    } else {
      const message = result.reason instanceof Error ? result.reason.message : String(result.reason);
      errors.push({ sourceId: source.id, error: message });
      logger.warn('Source ignorée (erreur de collecte)', { sourceId: source.id, error: message });
    }
  });

  return { items, errors };
}
