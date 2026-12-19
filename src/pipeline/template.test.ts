import { describe, expect, it } from 'vitest';
import type { ContentItem } from '../types.js';
import { buildTemplateDraft } from './template.js';
import { pickTip, TIP_BANK } from '../tips/bank.js';
import { validateRules } from '../validation/rules.js';
import { decideFromRules } from '../validation/decide.js';
import { xLength } from '../formatters/xThread.js';
import { isFrenchText } from '../text/language.js';

function items(): ContentItem[] {
  return [1, 2, 3].map((n) => ({
    id: `item-${n}`,
    sourceId: `src-${n}`,
    sourceName: `Source ${n}`,
    title: `Nouveauté React ${n}`,
    url: `https://example.com/article-${n}`,
    summary: `Un article à propos de React et de ses nouveaux hooks (numéro ${n}).`,
    publishedAt: '2026-12-17T08:00:00.000Z',
    topics: ['Software Engineering'],
    stack: ['react'],
  }));
}

const baseOptions = {
  runId: '2026-12-17-a4',
  dateKey: '2026-12-17',
  dateLabel: 'jeudi 17 décembre',
  themeId: 'react' as const,
  attempt: 4,
  maxChars: 280,
  maxThread: 6,
};

describe('tips bank', () => {
  it('has at least 4 tips per theme, each fitting a tweet body', () => {
    for (const [theme, bank] of Object.entries(TIP_BANK)) {
      expect(bank.length).toBeGreaterThanOrEqual(4);
      for (const tip of bank) {
        expect(tip.title.length).toBeLessThanOrEqual(60);
        expect(xLength(tip.body)).toBeLessThanOrEqual(200);
        void theme;
      }
    }
  });

  it('pickTip is deterministic per date/theme', () => {
    expect(pickTip('react', '2026-12-17')).toEqual(pickTip('react', '2026-12-17'));
  });
});

describe('buildTemplateDraft', () => {
  it('produces a thread that passes the deterministic rules', () => {
    const draft = buildTemplateDraft({ ...baseOptions, items: items() });
    expect(draft.generator).toBe('template');
    expect(draft.tweets.length).toBeGreaterThanOrEqual(4);
    expect(draft.tweets.length).toBeLessThanOrEqual(6);
    expect(draft.items).toHaveLength(3);
    expect(draft.copy.news).toHaveLength(3);
    for (const tweet of draft.tweets) {
      expect(xLength(tweet)).toBeLessThanOrEqual(280);
    }
    const issues = validateRules(draft, { maxChars: 280, maxThread: 6 });
    expect(issues.filter((i) => i.severity !== 'minor')).toEqual([]);
    expect(decideFromRules(issues)).toBeNull();
  });

  it('works with zero items (tip + hashtags only)', () => {
    const draft = buildTemplateDraft({ ...baseOptions, items: [] });
    expect(draft.tweets).toHaveLength(2);
    expect(draft.items).toHaveLength(0);
    const issues = validateRules(draft, { maxChars: 280, maxThread: 6 });
    expect(issues.filter((i) => i.severity !== 'minor')).toEqual([]);
  });

  it('keeps copy.news aligned with the items actually tweeted', () => {
    const draft = buildTemplateDraft({ ...baseOptions, items: items(), maxThread: 3 });
    const ids = new Set(draft.items.map((i) => i.id));
    for (const entry of draft.copy.news) {
      expect(ids.has(entry.sourceId)).toBe(true);
    }
  });

  it('stays French even when the sources are English', () => {
    const englishItems = items().map((item) => ({
      ...item,
      title: 'Token Pass now starts at $5 for up to $100 in tokens',
      summary: 'This release introduces a new compiler and better performance.',
    }));
    const draft = buildTemplateDraft({ ...baseOptions, items: englishItems });
    for (const tweet of draft.tweets) {
      expect(isFrenchText(tweet)).toBe(true);
    }
    for (const entry of draft.copy.news) {
      expect(isFrenchText(entry.title)).toBe(true);
    }
    expect(draft.tweets.join('\n')).not.toContain('Token Pass now starts');
    expect(draft.tweets.join('\n')).not.toContain('This release introduces');
    const issues = validateRules(draft, { maxChars: 280, maxThread: 6 });
    expect(issues.filter((i) => i.severity !== 'minor')).toEqual([]);
  });
});
