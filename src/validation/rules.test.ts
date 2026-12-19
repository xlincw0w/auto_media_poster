import { describe, expect, it } from 'vitest';
import type { ContentItem, Draft } from '../types.js';
import { validateRules } from './rules.js';
import { decideFromRules, decideVerdict } from './decide.js';

function items(): ContentItem[] {
  return [1, 2, 3].map((n) => ({
    id: `item-${n}`,
    sourceId: `src-${n}`,
    sourceName: `Source ${n}`,
    title: `Nouveauté React ${n}`,
    url: `https://example.com/article-${n}`,
    summary: `Résumé français de l'article ${n}.`,
    publishedAt: '2026-12-17T08:00:00.000Z',
    topics: ['Software Engineering'],
    stack: ['react'],
  }));
}

function draft(overrides: Partial<Draft> = {}): Draft {
  const list = items();
  return {
    runId: '2026-12-17-a1',
    dateKey: '2026-12-17',
    theme: 'react',
    attempt: 1,
    createdAt: '2026-12-17T09:00:00.000Z',
    tweets: [
      "⚛️ React — jeudi 17 décembre\n\nL'actu du jour.\n💡 useTransition\nGardez l'interface réactive pendant les mutations async.",
      '📰 Nouveauté React 1\nLa raison pour laquelle il faut lire ça.\nhttps://example.com/article-1',
      '📰 Nouveauté React 2\nLa raison pour laquelle il faut lire ça aussi.\nhttps://example.com/article-2',
      '📰 Nouveauté React 3\nUn dernier point important pour les devs.\nhttps://example.com/article-3',
      '#React #TypeScript',
    ],
    items: list,
    copy: {
      hook: "L'actu du jour.",
      tip: { title: 'useTransition', body: "Gardez l'interface réactive pendant les mutations async." },
      news: list.map((item) => ({
        sourceId: item.id,
        title: item.title,
        whyItMatters: 'La raison pour laquelle il faut lire ça.',
      })),
      hashtags: ['React', 'TypeScript'],
    },
    generator: 'llm',
    ...overrides,
  };
}

const OPTIONS = { maxChars: 280, maxThread: 6 };

describe('validateRules', () => {
  it('accepts a clean French draft', () => {
    const issues = validateRules(draft(), OPTIONS);
    expect(issues.filter((i) => i.severity !== 'minor')).toEqual([]);
  });

  it('rejects an invalid schema', () => {
    const issues = validateRules({ nonsense: true }, OPTIONS);
    expect(issues[0]!.code).toBe('draft_schema');
    expect(issues[0]!.severity).toBe('critical');
  });

  it('flags an over-length tweet as critical (weighted length)', () => {
    const d = draft();
    d.tweets[1] = `📰 ${'Mot '.repeat(80)}\nhttps://example.com/article-1`;
    const issues = validateRules(d, OPTIONS);
    expect(issues.some((i) => i.code === 'tweet_too_long' && i.severity === 'critical')).toBe(true);
  });

  it('flags a URL that is not one of the sources', () => {
    const d = draft();
    d.tweets[1] = d.tweets[1]!.replace('article-1', 'invented');
    const issues = validateRules(d, OPTIONS);
    expect(issues.some((i) => i.code === 'unknown_url' && i.severity === 'critical')).toBe(true);
  });

  it('flags multiple URLs in one tweet as major', () => {
    const d = draft();
    d.tweets[1] = `${d.tweets[1]}\nhttps://example.com/article-2`;
    const issues = validateRules(d, OPTIONS);
    expect(issues.some((i) => i.code === 'multiple_urls' && i.severity === 'major')).toBe(true);
  });

  it('flags duplicate URLs across the thread', () => {
    const d = draft();
    d.tweets[2] = d.tweets[2]!.replace('article-2', 'article-1');
    const issues = validateRules(d, OPTIONS);
    expect(issues.some((i) => i.code === 'duplicate_url' && i.severity === 'major')).toBe(true);
  });

  it('flags more than 2 hashtags', () => {
    const d = draft();
    d.tweets[4] = '#React #TypeScript #DevOps';
    d.copy.hashtags = ['React', 'TypeScript', 'DevOps'];
    const issues = validateRules(d, OPTIONS);
    expect(issues.some((i) => i.code === 'too_many_hashtags' && i.severity === 'major')).toBe(true);
  });

  it('flags a thread longer than maxThread', () => {
    const d = draft();
    for (let i = 0; i < 4; i++) d.tweets.push(`Tweet bonus ${i}`);
    const issues = validateRules(d, OPTIONS);
    expect(issues.some((i) => i.code === 'thread_too_long' && i.severity === 'critical')).toBe(true);
  });

  it('flags non-French text', () => {
    const d = draft({
      tweets: [
        'Hello everyone, here is the daily news.',
        'This is only English content here.',
        'No French words at all in this thread.',
      ],
    });
    const issues = validateRules(d, OPTIONS);
    expect(issues.some((i) => i.code === 'not_french' && i.severity === 'major')).toBe(true);
  });

  it('flags an English news headline (non_french_title)', () => {
    const d = draft();
    d.copy.news[0] = {
      ...d.copy.news[0]!,
      title: 'Token Pass now starts at $5 for up to $100 in tokens',
    };
    const issues = validateRules(d, OPTIONS);
    expect(issues.some((i) => i.code === 'non_french_title' && i.severity === 'major')).toBe(true);
  });

  it('flags a single English tweet even when the rest of the thread is French', () => {
    const d = draft();
    d.tweets[1] =
      '📰 How GitHub Copilot picks a model\nLa raison pour laquelle il faut lire ça.\nhttps://example.com/article-1';
    const issues = validateRules(d, OPTIONS);
    expect(issues.some((i) => i.code === 'not_french' && i.field === 'tweets[1]')).toBe(true);
    expect(issues.some((i) => i.code === 'not_french' && i.field === 'tweets[0]')).toBe(false);
  });

  it('accepts French tweets that keep English brand and technical names', () => {
    const d = draft();
    d.tweets[1] =
      '📰 React 19 est disponible avec son nouveau compilateur\nUne étape importante pour Next.js et les Server Components.\nhttps://example.com/article-1';
    const issues = validateRules(d, OPTIONS);
    expect(issues.some((i) => i.code === 'not_french')).toBe(false);
    expect(issues.some((i) => i.code === 'non_french_title')).toBe(false);
  });

  it('flags an uncovered item or unknown sourceId for LLM drafts', () => {
    const d = draft();
    d.copy.news = [{ sourceId: 'item-1', title: 'Nouveauté React 1', whyItMatters: 'Un point.' }];
    const issues = validateRules(d, OPTIONS);
    expect(issues.some((i) => i.code === 'uncovered_item' && i.severity === 'major')).toBe(true);

    d.copy.news = [
      { sourceId: 'item-1', title: 'Nouveauté React 1', whyItMatters: 'Un point.' },
      { sourceId: 'nope', title: 'Titre', whyItMatters: 'x' },
    ];
    const issues2 = validateRules(d, OPTIONS);
    expect(issues2.some((i) => i.code === 'unknown_source_id' && i.severity === 'critical')).toBe(true);
  });

  it('does not require 3 items for template drafts', () => {
    const base = draft();
    const d = draft({
      generator: 'template',
      items: items().slice(0, 1),
      copy: { ...base.copy, news: [] },
    });
    const issues = validateRules(d, OPTIONS);
    expect(issues.some((i) => i.code === 'too_few_items' || i.code === 'too_few_news')).toBe(false);
  });
});

describe('decisions', () => {
  it('decideFromRules: critical → reject, major → revise, none → null (judge needed)', () => {
    expect(decideFromRules([{ code: 'x', severity: 'critical', message: 'm' }])).toMatchObject({
      decision: 'reject',
    });
    expect(decideFromRules([{ code: 'x', severity: 'major', message: 'm' }])).toMatchObject({
      decision: 'revise',
    });
    expect(decideFromRules([{ code: 'x', severity: 'minor', message: 'm' }])).toBeNull();
  });

  it('decideVerdict applies the threshold and rejects on any critical issue', () => {
    expect(decideVerdict({ score: 90, issues: [], threshold: 85 })).toEqual({ decision: 'approve', score: 90 });
    expect(decideVerdict({ score: 75, issues: [], threshold: 85 })).toEqual({ decision: 'revise', score: 75 });
    expect(decideVerdict({ score: 50, issues: [], threshold: 85 })).toEqual({ decision: 'reject', score: 50 });
    expect(
      decideVerdict({ score: 95, issues: [{ code: 'x', severity: 'critical', message: 'm' }], threshold: 85 }),
    ).toEqual({ decision: 'reject', score: 20 });
  });
});
