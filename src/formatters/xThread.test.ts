import { describe, expect, it } from 'vitest';
import {
  assembleThread,
  extractUrls,
  sanitizeHashtags,
  xLength,
} from './xThread.js';
import type { ContentItem, DraftCopy } from '../types.js';

function makeItem(index: number, title = `Nouveauté React numéro ${index}`): ContentItem {
  return {
    id: `item-${index}`,
    sourceId: `src-${index}`,
    sourceName: `Source ${index}`,
    title,
    url: `https://example.com/article-${index}`,
    summary: `Résumé français de l'article ${index}.`,
    publishedAt: '2026-12-17T08:00:00.000Z',
    topics: ['Software Engineering'],
    stack: ['react'],
  };
}

function makeCopy(overrides: Partial<DraftCopy> = {}): DraftCopy {
  return {
    hook: "L'actu React du jour en trois minutes.",
    tip: {
      title: 'useTransition + useOptimistic',
      body: "Gardez l'interface réactive pendant les mutations async.",
    },
    news: [
      {
        sourceId: 'item-1',
        title: 'Le routing type-safe arrive',
        whyItMatters: "Le routing type-safe change la donne pour l'app router.",
      },
      {
        sourceId: 'item-2',
        title: 'Un compilateur plus efficace',
        whyItMatters: 'Un compilateur qui réduit le nombre de re-renders.',
      },
      {
        sourceId: 'item-3',
        title: 'Les Server Components par défaut',
        whyItMatters: 'Les Server Components deviennent la norme par défaut.',
      },
    ],
    hashtags: ['React', 'TypeScript'],
    ...overrides,
  };
}

describe('xLength (weighted X character count)', () => {
  it('counts ASCII characters as 1', () => {
    expect(xLength('hello')).toBe(5);
  });

  it('counts accented French characters as 1', () => {
    expect(xLength('éàçù')).toBe(4);
  });

  it('counts any URL as 23 (t.co)', () => {
    expect(xLength('https://example.com/a/very/long/path?with=query&and=more')).toBe(23);
    expect(xLength('voir https://example.com/a et plus')).toBe(5 + 23 + 8); // "voir " + 23 + " et plus"
  });

  it('counts emoji / wide code points as 2 and ignores variation selectors', () => {
    expect(xLength('😀')).toBe(2);
    expect(xLength('⚛️')).toBe(2); // U+269B + FE0F
    expect(xLength('🏗️')).toBe(2);
  });
});

describe('sanitizeHashtags', () => {
  it('strips #, non-alphanumerics and keeps at most 2 unique tags', () => {
    expect(sanitizeHashtags(['#React', 'Type Script', 'React', 'DevOps'], 'react')).toEqual(['React', 'TypeScript']);
  });

  it('falls back to theme defaults when no usable tag is given', () => {
    expect(sanitizeHashtags(['#', '!!!'], 'node')).toEqual(['NodeJS', 'TypeScript']);
  });
});

describe('extractUrls', () => {
  it('truncates trailing punctuation', () => {
    expect(extractUrls('Lire https://example.com/post.')).toEqual(['https://example.com/post']);
  });
});

describe('assembleThread', () => {
  const options = {
    dateLabel: 'jeudi 17 décembre',
    themeId: 'react' as const,
    maxChars: 280,
    maxThread: 6,
  };

  it('builds tip tweet + one tweet per item + hashtags tweet', () => {
    const items = [makeItem(1), makeItem(2), makeItem(3)];
    const result = assembleThread({ ...options, copy: makeCopy(), items });
    expect(result.tweets).toHaveLength(5);
    expect(result.items).toHaveLength(3);
    expect(result.tweets[0]).toContain('⚛️');
    expect(result.tweets[0]).toContain('💡');
    expect(result.tweets[0]).toContain('jeudi 17 décembre');
    for (const tweet of result.tweets) {
      expect(xLength(tweet)).toBeLessThanOrEqual(280);
    }
    expect(result.tweets[1]).toContain('https://example.com/article-1');
    expect(result.tweets[4]).toBe('#React #TypeScript');
  });

  it('clamps long copy to the per-tweet budget', () => {
    const copy = makeCopy({
      hook: 'Un hook beaucoup trop long '.repeat(20),
      tip: { title: 'Un titre interminable '.repeat(5), body: 'Un corps de texte très long '.repeat(30) },
      news: [
        {
          sourceId: 'item-1',
          title: 'Un titre très long',
          whyItMatters: 'Une explication fleuve '.repeat(40),
        },
      ],
    });
    const result = assembleThread({ ...options, copy, items: [makeItem(1)] });
    for (const tweet of result.tweets) {
      expect(xLength(tweet)).toBeLessThanOrEqual(280);
    }
    expect(result.tweets[0]).toContain('…');
  });

  it('never exceeds maxThread: drops extra news tweets', () => {
    const items = [makeItem(1), makeItem(2), makeItem(3), makeItem(4), makeItem(5)];
    const copy = makeCopy({
      news: items.map((item) => ({
        sourceId: item.id,
        title: 'Une actualité du jour',
        whyItMatters: 'Une phrase française de contexte.',
      })),
    });
    const result = assembleThread({ ...options, maxThread: 3, copy, items });
    expect(result.tweets.length).toBeLessThanOrEqual(3);
    expect(result.items.length).toBeLessThanOrEqual(2);
    for (const tweet of result.tweets) {
      expect(xLength(tweet)).toBeLessThanOrEqual(280);
    }
  });

  it('falls back to a French headline when copy.news has no entry', () => {
    const items = [makeItem(1, 'React 19 is now available with the new compiler')];
    const copy = makeCopy({ news: [] });
    const result = assembleThread({ ...options, copy, items });
    expect(result.tweets[1]).toContain('Nouveauté React');
    expect(result.tweets[1]).toContain('Un point à connaître pour votre stack.');
    expect(result.tweets[1]).not.toContain('is now available');
  });

  it('publishes the French headline from the copy, never the English source title', () => {
    const items = [makeItem(1, 'React 19 is now available with the new compiler')];
    const copy = makeCopy({
      news: [
        {
          sourceId: 'item-1',
          title: 'React 19 est disponible avec son nouveau compilateur',
          whyItMatters: 'Une étape importante pour la compilation des composants.',
        },
      ],
    });
    const result = assembleThread({ ...options, copy, items });
    expect(result.tweets[1]).toContain('React 19 est disponible avec son nouveau compilateur');
    expect(result.tweets[1]).not.toContain('is now available');
  });

  it('handles zero items with tip + hashtags tweets only', () => {
    const result = assembleThread({ ...options, copy: makeCopy({ news: [] }), items: [] });
    expect(result.tweets).toHaveLength(2);
    expect(result.items).toHaveLength(0);
  });
});
