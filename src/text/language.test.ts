import { describe, expect, it } from 'vitest';
import { analyzeLanguage, isFrenchText, languageSample, newsHeadlineOf } from './language.js';

describe('languageSample', () => {
  it('drops URLs, hashtags and mentions', () => {
    const sample = languageSample('Voir https://example.com/a #React @xdev maintenant');
    expect(sample).toContain('Voir');
    expect(sample).toContain('maintenant');
    expect(sample).not.toContain('https');
    expect(sample).not.toContain('#React');
    expect(sample).not.toContain('@xdev');
  });
});

describe('isFrenchText', () => {
  it('accepts French prose with English brand and technical names', () => {
    expect(isFrenchText('React 19 est disponible avec un nouveau compilateur.')).toBe(true);
    expect(isFrenchText('Les Server Components changent la donne pour Next.js.')).toBe(true);
    expect(isFrenchText('Kubernetes 1.32 améliore la gestion des ressources des pods.')).toBe(true);
    expect(isFrenchText('Le hook useOptimistic simplifie les mises à jour optimistes.')).toBe(true);
  });

  it('accepts language-neutral short headlines', () => {
    expect(isFrenchText('React 19')).toBe(true);
    expect(isFrenchText('TypeScript 5.7')).toBe(true);
    expect(isFrenchText('#React #TypeScript')).toBe(true);
    expect(isFrenchText('📰 ⚛️')).toBe(true);
  });

  it('rejects English sentences', () => {
    expect(isFrenchText('React 19 is now available with the new compiler.')).toBe(false);
    expect(isFrenchText('This release introduces a new compiler and better performance.')).toBe(false);
    expect(isFrenchText('How to build faster apps with the new API')).toBe(false);
    expect(isFrenchText('New features for React developers')).toBe(false);
  });

  it('rejects mixed headlines that are mostly English', () => {
    expect(isFrenchText('Nouveauté React 19 released')).toBe(false);
  });

  it('rejects long text without any French marker', () => {
    expect(isFrenchText('Server Components Suspense Streaming Turbopack App Router Server Actions Edge Runtime')).toBe(
      false,
    );
  });
});

describe('newsHeadlineOf', () => {
  it('extracts the first line of a 📰 news tweet only', () => {
    expect(newsHeadlineOf('📰 React 19 est disponible\nLa suite du tweet.\nhttps://example.com/a')).toBe(
      'React 19 est disponible',
    );
    expect(newsHeadlineOf('⚛️ React — jeudi 17 décembre\n\nL’actu du jour.')).toBeUndefined();
  });
});

describe('analyzeLanguage', () => {
  it('counts stopwords on both sides', () => {
    const profile = analyzeLanguage('Le nouveau React is available for you');
    expect(profile.frenchHits).toBeGreaterThanOrEqual(2);
    expect(profile.englishHits).toBeGreaterThanOrEqual(2);
    expect(profile.words).toBeGreaterThan(5);
  });
});
