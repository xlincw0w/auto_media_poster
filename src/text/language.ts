/**
 * Lightweight French/English detector used to enforce "French only" publishing.
 *
 * It looks at function words (stopwords) instead of vocabulary, so brand names and
 * technical terms (React, Node.js, Kubernetes, API, LLM, hook, bundle…) never count
 * as English. Ambiguous tokens shared by both languages (a, on, or, but, son, plus,
 * car, ai, as, via, next, top, build, support…) are deliberately excluded.
 */

const FRENCH_STOPWORDS = new Set([
  'le',
  'la',
  'les',
  'un',
  'une',
  'des',
  'du',
  'de',
  'dans',
  'et',
  'en',
  'pour',
  'avec',
  'sur',
  'est',
  'sont',
  'que',
  'qui',
  'quoi',
  'dont',
  'où',
  'au',
  'aux',
  'ce',
  'cet',
  'cette',
  'ces',
  'mon',
  'ma',
  'mes',
  'ton',
  'ta',
  'tes',
  'sa',
  'ses',
  'notre',
  'nos',
  'votre',
  'vos',
  'leur',
  'leurs',
  'je',
  'tu',
  'il',
  'elle',
  'nous',
  'vous',
  'ils',
  'elles',
  'ne',
  'pas',
  'jamais',
  'très',
  'aussi',
  'mais',
  'ou',
  'donc',
  'ni',
  'comme',
  'tout',
  'tous',
  'toute',
  'toutes',
  'être',
  'été',
  'avoir',
  'avons',
  'avez',
  'ont',
  'fait',
  'faire',
  'peut',
  'peuvent',
  'doit',
  'doivent',
  'nouveau',
  'nouvelle',
  'nouveaux',
  'nouvelles',
  'depuis',
  'pendant',
  'après',
  'avant',
  'entre',
  'chez',
  'sans',
  'sous',
  'vers',
  'contre',
  'selon',
  'lors',
  'afin',
  'alors',
  'ainsi',
  'encore',
  'déjà',
  'ici',
  'là',
  'mieux',
  'bien',
  'moins',
  'même',
  'autre',
  'autres',
  'chaque',
  'plusieurs',
  'quelques',
  'cela',
  'ceci',
  'celui',
  'celle',
  'ceux',
  'celles',
  'faut',
  'voici',
  'voilà',
]);

const ENGLISH_STOPWORDS = new Set([
  'the',
  'and',
  'of',
  'to',
  'is',
  'are',
  'was',
  'were',
  'with',
  'for',
  'from',
  'how',
  'why',
  'what',
  'when',
  'where',
  'which',
  'who',
  'whom',
  'this',
  'that',
  'these',
  'those',
  'your',
  'you',
  'we',
  'our',
  'they',
  'their',
  'them',
  'will',
  'can',
  'should',
  'would',
  'could',
  'may',
  'might',
  'must',
  'has',
  'have',
  'had',
  'not',
  'now',
  'new',
  'release',
  'releases',
  'released',
  'announced',
  'announces',
  'announcing',
  'introduces',
  'introducing',
  'tutorial',
  'tutorials',
  'using',
  'use',
  'building',
  'get',
  'gets',
  'getting',
  'best',
  'more',
  'most',
  'about',
  'into',
  'over',
  'after',
  'before',
  'between',
  'than',
  'then',
  'there',
  'here',
  'its',
  'it',
  'all',
  'any',
  'some',
  'just',
  'only',
  'also',
  'very',
  'much',
  'many',
  'own',
  'same',
  'if',
  'because',
  'while',
  'during',
  'without',
  'within',
  'through',
  'against',
  'under',
  'above',
  'below',
  'per',
  'still',
  'again',
  'available',
  'faster',
  'better',
  'improved',
  'improvements',
  'features',
  'feature',
  'everything',
  'need',
  'know',
  'learn',
  'explained',
  'inside',
]);

const URL_RE = /https?:\/\/\S+/g;
const HASHTAG_RE = /#[\p{L}\p{N}_]+/gu;
const MENTION_RE = /@[\p{L}\p{N}_]+/gu;
const WORD_RE = /\p{L}+/gu;
const NEWS_PREFIX = /^\s*📰\s*/u;

/** First line of a 📰 news tweet (its headline), without the emoji; undefined for other tweets. */
export function newsHeadlineOf(tweet: string): string | undefined {
  if (!NEWS_PREFIX.test(tweet)) return undefined;
  const firstLine = tweet.replace(/\r/g, '').split('\n')[0] ?? '';
  return firstLine.replace(NEWS_PREFIX, '').trim();
}

export interface LanguageProfile {
  words: number;
  frenchHits: number;
  englishHits: number;
  /** englishHits - frenchHits (positive = looks English). */
  balance: number;
}

/** Removes URLs, hashtags and @mentions before language analysis. */
export function languageSample(text: string): string {
  return text.replace(URL_RE, ' ').replace(HASHTAG_RE, ' ').replace(MENTION_RE, ' ');
}

export function analyzeLanguage(text: string): LanguageProfile {
  const words = languageSample(text).toLowerCase().match(WORD_RE) ?? [];
  let frenchHits = 0;
  let englishHits = 0;
  for (const word of words) {
    if (FRENCH_STOPWORDS.has(word)) frenchHits++;
    if (ENGLISH_STOPWORDS.has(word)) englishHits++;
  }
  return { words: words.length, frenchHits, englishHits, balance: englishHits - frenchHits };
}

/**
 * True when the text reads as French (or is language-neutral, e.g. only hashtags,
 * emojis or proper nouns). English function words outweighing French ones fail.
 */
export function isFrenchText(text: string, options: { minWords?: number } = {}): boolean {
  const { words, frenchHits, englishHits } = analyzeLanguage(text);
  if (words === 0) return true; // emojis / hashtags only
  if (englishHits >= 1 && englishHits > frenchHits) return false;
  const minWords = options.minWords ?? 10;
  if (words >= minWords && frenchHits === 0) return false; // long text without any French marker
  return true;
}
