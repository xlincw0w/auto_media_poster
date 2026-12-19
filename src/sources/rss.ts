import Parser from 'rss-parser';
import type { ContentItem, SourceConfig, StackTag, Topic } from '../types.js';
import { clampText, itemIdFromUrl, normalizeUrl, plainText } from '../pipeline/normalize.js';

const FETCH_TIMEOUT_MS = 10_000;
const parser = new Parser();

type FeedItem = {
  title?: string;
  link?: string;
  isoDate?: string;
  pubDate?: string;
  contentSnippet?: string;
  content?: string;
  summary?: string;
};

function toIsoDate(value: string | undefined, fallback: Date): string {
  if (!value) return fallback.toISOString();
  const t = Date.parse(value);
  return Number.isNaN(t) ? fallback.toISOString() : new Date(t).toISOString();
}

export async function fetchRssSource(source: SourceConfig, now: Date = new Date()): Promise<ContentItem[]> {
  if (!source.url) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(source.url, {
      signal: controller.signal,
      headers: {
        'user-agent': 'AutoMediaPoster/1.0 (+https://x.com)',
        accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const feed = await parser.parseString(xml);
    const items = (feed.items ?? []) as FeedItem[];
    const mapped: ContentItem[] = [];
    for (const entry of items.slice(0, 15)) {
      const link = entry.link?.trim();
      const title = plainText(entry.title ?? '');
      if (!link || !title) continue;
      const url = normalizeUrl(link);
      const summarySource = entry.contentSnippet ?? entry.summary ?? entry.content ?? '';
      mapped.push({
        id: itemIdFromUrl(url),
        sourceId: source.id,
        sourceName: source.name,
        title,
        url,
        summary: clampText(plainText(summarySource) || title, 280),
        publishedAt: toIsoDate(entry.isoDate ?? entry.pubDate, now),
        topics: [...source.topics] as Topic[],
        stack: [...source.stack] as StackTag[],
      });
    }
    return mapped;
  } finally {
    clearTimeout(timer);
  }
}
