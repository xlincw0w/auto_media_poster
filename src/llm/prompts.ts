import type { ContentItem, Draft, ThemeId, VerdictIssue } from '../types.js';
import { THEMES } from '../themes.js';

export interface PromptMessages {
  system: string;
  user: string;
}

export interface GeneratorPromptInput {
  dateKey: string;
  dateLabel: string;
  themeId: ThemeId;
  items: ContentItem[];
  previousIssues?: VerdictIssue[];
}

/** Process A — « Rédacteur » : writes the French copy (never URLs, never facts beyond the provided items). */
export function buildGeneratorMessages(input: GeneratorPromptInput): PromptMessages {
  const theme = THEMES[input.themeId];
  const system = [
    'Tu es un rédacteur tech francophone senior.',
    `Tu écris le fil X (Twitter) quotidien de veille tech d'Auto Media Poster : Software Engineering, Agentic AI, System Design, DevOps — orienté stack React + Node.`,
    'Règles absolues :',
    '- Le fil est publié exclusivement en français : phrases, titres et explications. Les noms propres, marques et termes techniques usuels (React, Node.js, GitHub, Kubernetes, API, LLM, hook, bundle…) restent tels quels, mais aucune phrase ni titre en anglais.',
    "- Traduis fidèlement chaque titre d'item en français : ne recopie jamais le titre anglais d'origine.",
    '- Ton expert mais accessible, phrases courtes et concrètes.',
    "- N'invente aucun fait, chiffre, version ou lien : appuie-toi exclusivement sur les items fournis.",
    '- Ne mets aucun lien et aucun markdown dans le texte.',
    "- Les 'sourceId' doivent être exactement ceux de la liste fournie (un élément par item, dans l'ordre de la liste).",
    '- Retourne UNIQUEMENT un objet JSON valide, sans texte autour ni balises de code.',
    '',
    'Format JSON attendu :',
    '{"hook":"...","tip":{"title":"...","body":"..."},"news":[{"sourceId":"...","title":"...","whyItMatters":"..."}],"hashtags":["..."]}',
    '',
    'Contraintes de longueur (en caractères) :',
    '- hook : <= 100',
    '- tip.title : <= 55',
    '- tip.body : <= 170 (une ou deux phrases)',
    "- title : <= 90 (titre de l'item traduit en français, noms propres conservés)",
    '- whyItMatters : <= 160 (une ou deux phrases, explique pourquoi un dev React/Node devrait lire cet item)',
    '- hashtags : 1 à 2, sans le caractère #',
  ].join('\n');

  const lines: string[] = [
    `Date : ${input.dateLabel} (${input.dateKey})`,
    `Thème du jour : ${theme.label} (${theme.id})`,
    `Sujets couverts : ${theme.topics.join(', ')}`,
    '',
    'Items disponibles :',
  ];
  input.items.forEach((item, index) => {
    lines.push(
      `### Item ${index + 1}`,
      `sourceId: ${item.id}`,
      `titre: ${item.title}`,
      `source: ${item.sourceName}`,
      `résumé: ${item.summary}`,
      `sujets: ${item.topics.join(', ')}${item.stack.length ? ` | stack: ${item.stack.join(', ')}` : ''}`,
      '',
    );
  });
  if (input.previousIssues && input.previousIssues.length > 0) {
    lines.push('---', 'Ton brouillon précédent a été REFUSÉ par le réviseur. Corrige impérativement ces points :');
    for (const issue of input.previousIssues) {
      lines.push(
        `- [${issue.severity}] ${issue.code}${issue.field ? ` (${issue.field})` : ''}: ${issue.message}`,
      );
    }
  }
  lines.push('', 'Réponds uniquement avec l’objet JSON.');

  return { system, user: lines.join('\n') };
}

export interface ValidatorPromptInput {
  draft: Draft;
}

/** Process B — « Réviseur » : independent editorial judge (temperature 0). */
export function buildValidatorMessages(input: ValidatorPromptInput): PromptMessages {
  const { draft } = input;
  const system = [
    'Tu es un réviseur éditorial francophone indépendant.',
    "Tu évalues le fil X rédigé par un autre agent avant publication. Tu ne réécris pas le fil : tu l'évalues.",
    'Critères :',
    '- Fidélité aux sources : aucune invention de fait, chiffre, version ou citation ; toute affirmation doit être soutenue par les items fournis.',
    '- Langue : le fil doit être exclusivement en français, titres compris (noms propres, marques et termes techniques exceptés). Toute phrase ou tout titre en anglais est une issue critique "not_french" et doit faire chuter le score sous 60.',
    '- Français naturel et correct, ton expert accessible, pas de clickbait ni de promesse exagérée.',
    '- Lisibilité et longueur adaptées à X (phrases courtes, une idée par tweet).',
    '- Hashtags pertinents, 2 maximum.',
    '- Cohérence entre le thème du jour, les tweets et les items cités.',
    'Pénalise fortement toute affirmation non soutenue par les sources fournies.',
    'Retourne UNIQUEMENT un objet JSON valide, sans texte autour ni balises de code :',
    '{"score":<0-100>,"issues":[{"code":"...","severity":"critical|major|minor","field":"...","message":"..."}],"summary":"..."}',
    'Le score est un entier de 0 à 100 (>= 85 = publiable en l’état).',
  ].join('\n');

  const lines: string[] = [
    `Thème du jour : ${THEMES[draft.theme].label} (${draft.theme})`,
    `Date : ${draft.dateKey}`,
    '',
    'Fil à évaluer (tweet par tweet) :',
  ];
  draft.tweets.forEach((tweet, index) => {
    lines.push(`### Tweet ${index + 1}`, tweet, '');
  });
  lines.push('Sources fournies au rédacteur :');
  draft.items.forEach((item, index) => {
    lines.push(
      `### Source ${index + 1} (id: ${item.id})`,
      `titre: ${item.title}`,
      `source: ${item.sourceName}`,
      `résumé: ${item.summary}`,
      `url: ${item.url}`,
      '',
    );
  });
  lines.push('Rends ton verdict en JSON.');
  return { system, user: lines.join('\n') };
}
