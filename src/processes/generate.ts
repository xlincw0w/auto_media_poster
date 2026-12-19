import type { AppConfig } from '../config.js';
import type { ContentItem, Draft, DraftCopy, ThemeId, VerdictIssue } from '../types.js';
import { logger } from '../logger.js';
import { formatFrenchDate, parisDateKey, themeForDateKey } from '../time.js';
import { loadState } from '../state.js';
import {
  getRunPaths,
  readSources,
  readVerdict,
  writeDraft,
  writeSources,
  type RunPaths,
} from '../mailbox.js';
import { collectItems } from '../pipeline/collect.js';
import { dedupeItems } from '../pipeline/dedupe.js';
import { selectItems } from '../pipeline/select.js';
import { DEFAULT_SOURCES, sourceWeights } from '../sources/registry.js';
import { createLlmClient } from '../llm/client.js';
import { chatJson } from '../llm/json.js';
import { buildGeneratorMessages } from '../llm/prompts.js';
import { buildTemplateCopy, draftCopySchema } from '../pipeline/template.js';
import { assembleThread } from '../formatters/xThread.js';
import { THEMES } from '../themes.js';

export interface GenerateArgs {
  attempt: number;
  /** Deterministic template draft, no LLM call and no fresh collection (items reused from previous attempt if any). */
  fallback?: boolean;
  theme?: ThemeId;
}

const COLLECT_WINDOW_HOURS = 72;
const MAX_ITEMS = 4;

function readPreviousIssues(paths: RunPaths, attempt: number): VerdictIssue[] {
  for (let a = attempt - 1; a >= 1; a--) {
    try {
      return readVerdict(paths.verdict(a)).issues;
    } catch {
      // no verdict for that attempt — try the previous one
    }
  }
  return [];
}

function readPreviousItems(paths: RunPaths, attempt: number): ContentItem[] {
  for (let a = attempt - 1; a >= 1; a--) {
    try {
      const snapshot = readSources(paths.sources(a));
      if (snapshot.items.length > 0) return snapshot.items;
    } catch {
      // no snapshot for that attempt
    }
  }
  return [];
}

/**
 * Process A — « Rédacteur » : collects + selects items (deterministic), then
 * asks the LLM for the French copy (or uses the template fallback), assembles
 * the final thread and writes `draft.a<N>.json` + `sources.a<N>.json`.
 */
export async function runGenerate(config: AppConfig, args: GenerateArgs): Promise<Draft> {
  const dateKey = parisDateKey();
  const theme = args.theme ?? config.forceTheme ?? themeForDateKey(dateKey);
  if (!(theme in THEMES)) throw new Error(`Thème inconnu: ${theme}`);
  const runId = `${dateKey}-a${args.attempt}`;
  const paths = getRunPaths(config.runsDir, dateKey);
  const dateLabel = formatFrenchDate(dateKey);
  const now = new Date();
  const state = loadState(config.stateFile);

  // ── 1. Selected items (deterministic) ───────────────────────────────────
  let items: ContentItem[] = [];
  if (args.fallback) {
    items = readPreviousItems(paths, args.attempt);
  } else {
    const collected = await collectItems(DEFAULT_SOURCES, { sinceHours: COLLECT_WINDOW_HOURS, now });
    const fresh = dedupeItems(collected.items, state.postedUrls);
    items = selectItems(fresh, sourceWeights(DEFAULT_SOURCES), { themeId: theme, max: MAX_ITEMS, now });
    logger.info('Sélection des items', {
      theme,
      collected: collected.items.length,
      fresh: fresh.length,
      selected: items.length,
      sourceErrors: collected.errors.length,
    });
  }
  writeSources(paths.sources(args.attempt), {
    runId,
    dateKey,
    theme,
    attempt: args.attempt,
    createdAt: now.toISOString(),
    items,
  });

  // ── 2. Copy (LLM « Rédacteur » or deterministic template) ───────────────
  let copy: DraftCopy;
  let generator: 'llm' | 'template' = 'template';

  if (!args.fallback && items.length >= 3) {
    try {
      const client = createLlmClient(config);
      const messages = buildGeneratorMessages({
        dateKey,
        dateLabel,
        themeId: theme,
        items,
        previousIssues: readPreviousIssues(paths, args.attempt),
      });
      const result = await chatJson({
        client,
        schema: draftCopySchema,
        system: messages.system,
        user: messages.user,
        model: config.llmModel,
        temperature: 0.5,
      });
      copy = result.data;
      generator = 'llm';
      logger.info('Copie générée par le LLM', {
        model: result.model,
        repaired: result.repaired,
        usage: result.usage,
        requestId: result.requestId,
      });
    } catch (err) {
      logger.warn('Génération LLM impossible — bascule sur le gabarit déterministe', {
        error: err instanceof Error ? err.message : String(err),
      });
      copy = buildTemplateCopy({ themeId: theme, dateKey, items });
      generator = 'template';
    }
  } else {
    if (!args.fallback) {
      logger.warn('Moins de 3 items disponibles — gabarit déterministe');
    }
    copy = buildTemplateCopy({ themeId: theme, dateKey, items });
    generator = 'template';
  }

  // ── 3. Assemble + persist ────────────────────────────────────────────────
  const assembled = assembleThread({
    dateLabel,
    themeId: theme,
    copy,
    items,
    maxChars: config.xMaxChars,
    maxThread: config.xMaxThread,
  });
  const usedIds = new Set(assembled.items.map((item) => item.id));
  copy = { ...copy, news: copy.news.filter((entry) => usedIds.has(entry.sourceId)) };

  const draft: Draft = {
    runId,
    dateKey,
    theme,
    attempt: args.attempt,
    createdAt: now.toISOString(),
    tweets: assembled.tweets,
    items: assembled.items,
    copy,
    generator,
  };
  writeDraft(paths.draft(args.attempt), draft);
  logger.info('Brouillon écrit', {
    attempt: args.attempt,
    generator,
    tweets: draft.tweets.length,
    items: draft.items.length,
    path: paths.draft(args.attempt),
  });
  return draft;
}
