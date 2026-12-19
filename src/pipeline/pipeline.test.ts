import { describe, expect, it } from 'vitest';
import type { ContentItem, SourceConfig, Topic } from '../types.js';
import { clampText, itemIdFromUrl, normalizeUrl, plainText } from './normalize.js';
import { dedupeItems, titleFingerprint } from './dedupe.js';
import { rankItems, scoreItem } from './rank.js';
import { selectItems } from './select.js';
import { DEFAULT_SOURCES, sourceWeights } from '../sources/registry.js';

let counter = 0;
function item(overrides: Partial<ContentItem> = {}): ContentItem {
  counter += 1;
  const url = overrides.url ?? `https://example.com/post-${counter}`;
  return {
    id: overrides.id ?? itemIdFromUrl(url),
    sourceId: 'react-blog',
    sourceName: 'React Blog',
    title: `Titre ${counter}`,
    url,
    summary: 'Résumé.',
    publishedAt: '2026-12-17T08:00:00.000Z',
    topics: ['Software Engineering'] as Topic[],
    stack: ['react'],
    ...overrides,
  };
}

describe('normalize', () => {
  it('strips tracking params, hash and trailing slash', () => {
    expect(normalizeUrl('https://Example.com/post/?utm_source=x&id=2#top')).toBe(
      'https://example.com/post?id=2',
    );
    expect(normalizeUrl('https://example.com/post/?utm_source=x')).toBe('https://example.com/post');
    expect(normalizeUrl('https://example.com/')).toBe('https://example.com/');
  });

  it('produces deterministic short ids', () => {
    const a = itemIdFromUrl('https://example.com/a?utm_source=x');
    const b = itemIdFromUrl('https://example.com/a/');
    expect(a).toBe(b);
    expect(a).toHaveLength(16);
  });

  it('plainText strips tags and decodes entities', () => {
    expect(plainText('<p>Hello &amp; <b>monde</b>&nbsp;!</p>')).toBe('Hello & monde !');
  });

  it('clampText truncates on a word boundary with an ellipsis', () => {
    expect(clampText('ceci est une phrase assez longue', 20)).toBe('ceci est une phrase…');
    expect(clampText('court', 20)).toBe('court');
  });
});

describe('dedupeItems', () => {
  it('drops already-posted URLs (normalized), duplicate ids and duplicate titles', () => {
    const posted = { 'https://example.com/old': '2026-12-10' };
    const a = item({ url: 'https://example.com/old?utm_source=hn' });
    const b = item({ url: 'https://example.com/new' });
    const bDup = { ...b };
    const c = item({ title: 'Same Story Title Across Feeds', url: 'https://other.com/x' });
    const d = item({ title: 'same story title across feeds!', url: 'https://third.com/y' });

    const result = dedupeItems([a, b, bDup, c, d], posted);
    expect(result.map((i) => i.url)).toEqual(['https://example.com/new', 'https://other.com/x']);
  });

  it('titleFingerprint normalizes accents, punctuation and length', () => {
    expect(titleFingerprint('Nouveauté : React 19 est là !')).toBe('nouveaute react 19 est la');
  });
});

describe('rank and select', () => {
  const now = new Date('2026-12-17T10:00:00Z');

  it('scores fresher, heavier and on-theme items higher', () => {
    const fresh = item({
      title: 'React 20 with a brand new compiler',
      publishedAt: '2026-12-17T09:00:00Z',
    });
    const stale = item({
      title: 'Unrelated database news',
      publishedAt: '2026-12-14T09:00:00Z',
      sourceId: 'thenewstack',
    });
    const freshScore = scoreItem(fresh, 5, 'react', now);
    const staleScore = scoreItem(stale, 3, 'react', now);
    expect(freshScore).toBeGreaterThan(staleScore);

    const ranked = rankItems([stale, fresh], { 'react-blog': 5, thenewstack: 3 }, 'react', now);
    expect(ranked[0]!.id).toBe(fresh.id);
    expect(ranked[0]!.score).toBeGreaterThan(ranked[1]!.score ?? -1);
  });

  it('selects theme-relevant items first, prefers source diversity and caps at max', () => {
    const items: ContentItem[] = [
      item({ title: 'React hooks deep dive', sourceId: 'react-blog' }),
      item({ title: 'Another React article', sourceId: 'react-blog' }),
      item({ title: 'React server components guide', sourceId: 'vercel-blog' }),
      item({ title: 'Kubernetes cluster upgrades', sourceId: 'thenewstack' }),
      item({ title: 'DevOps pipeline tips', sourceId: 'github-blog' }),
      item({ title: 'React router migration', sourceId: 'github-blog' }),
    ];
    const weights = { 'react-blog': 5, 'vercel-blog': 4, 'github-blog': 4, thenewstack: 3 };
    const selected = selectItems(items, weights, { themeId: 'react', max: 4, now });
    expect(selected).toHaveLength(4);
    // first pass should not pick two items from react-blog while other sources are available
    const sources = selected.map((i) => i.sourceId);
    expect(sources.filter((s) => s === 'react-blog').length).toBeLessThanOrEqual(2);
    // scores are descending
    const scores = selected.map((i) => i.score ?? 0);
    expect(scores).toEqual([...scores].sort((x, y) => y - x));
  });

  it('recap theme keeps every item eligible', () => {
    const items = [item({ title: 'Kubernetes tips' }), item({ title: 'Agent frameworks' })];
    const selected = selectItems(items, {}, { themeId: 'recap', max: 5, now });
    expect(selected).toHaveLength(2);
  });

  it('registry weights cover every default source', () => {
    const weights = sourceWeights(DEFAULT_SOURCES);
    for (const source of DEFAULT_SOURCES as SourceConfig[]) {
      expect(weights[source.id]).toBe(source.weight);
    }
  });
});
