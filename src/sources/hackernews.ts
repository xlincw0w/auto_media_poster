import type { ContentItem, SourceConfig, StackTag, Topic } from '../types.js';
import { itemIdFromUrl, normalizeUrl, plainText } from '../pipeline/normalize.js';

const API = 'https://hn.algolia.com/api/v1/search_by_date';
const FETCH_TIMEOUT_MS = 10_000;

interface HnHit {
  objectID: string;
  title?: string | null;
  url?: string | null;
  points?: number | null;
  num_comments?: number | null;
  created_at?: string | null;
}

export async function fetchHackerNewsSource(
  source: SourceConfig,
  sinceHours = 48,
  now: Date = new Date(),
): Promise<ContentItem[]> {
  if (!source.query) return [];
  const sinceEpoch = Math.floor(now.getTime() / 1000) - sinceHours * 3600;
  const params = new URLSearchParams({
    query: source.query,
    tags: 'story',
    numericFilters: `points>50,created_at_i>${sinceEpoch}`,
    hitsPerPage: '10',
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${API}?${params.toString()}`, {
      signal: controller.signal,
      headers: { 'user-agent': 'AutoMediaPoster/1.0 (+https://x.com)' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { hits?: HnHit[] };
    const items: ContentItem[] = [];
    for (const hit of data.hits ?? []) {
      const title = plainText(hit.title ?? '');
      if (!title) continue;
      const rawUrl = hit.url ?? `https://news.ycombinator.com/item?id=${hit.objectID}`;
      const url = normalizeUrl(rawUrl);
      items.push({
        id: itemIdFromUrl(url),
        sourceId: source.id,
        sourceName: source.name,
        title,
        url,
        summary: `Article Hacker News (${hit.points ?? 0} points, ${hit.num_comments ?? 0} commentaires).`,
        publishedAt: hit.created_at ? new Date(hit.created_at).toISOString() : now.toISOString(),
        topics: [...source.topics] as Topic[],
        stack: [...source.stack] as StackTag[],
      });
    }
    return items;
  } finally {
    clearTimeout(timer);
  }
}
