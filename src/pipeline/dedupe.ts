import type { ContentItem } from '../types.js';
import { normalizeUrl } from './normalize.js';

/** Normalized title fingerprint: lowercase, no accents/punctuation, first 8 words. */
export function titleFingerprint(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .slice(0, 8)
    .join(' ');
}

/**
 * Removes already-posted URLs, duplicate ids and near-duplicate titles
 * (same story syndicated by several sources).
 */
export function dedupeItems(items: ContentItem[], postedUrls: Record<string, string>): ContentItem[] {
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  const out: ContentItem[] = [];

  for (const item of items) {
    const url = normalizeUrl(item.url);
    if (postedUrls[url] || postedUrls[item.url] || item.url in postedUrls) continue;
    if (seenIds.has(item.id)) continue;
    const titleKey = titleFingerprint(item.title);
    if (titleKey && seenTitles.has(titleKey)) continue;
    seenIds.add(item.id);
    if (titleKey) seenTitles.add(titleKey);
    out.push({ ...item, url });
  }
  return out;
}
