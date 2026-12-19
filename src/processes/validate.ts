import type { AppConfig } from '../config.js';
import type { Verdict } from '../types.js';
import { logger } from '../logger.js';
import { parisDateKey } from '../time.js';
import { getRunPaths, readDraft, writeVerdict } from '../mailbox.js';
import { validateRules } from '../validation/rules.js';
import { decideFromRules, decideVerdict } from '../validation/decide.js';
import { judgeDraft } from '../validation/judge.js';
import { createLlmClient } from '../llm/client.js';

export interface ValidateArgs {
  attempt: number;
}

/**
 * Process B — « Réviseur » : deterministic rules first (no judge call when they
 * already flag a critical/major issue), then the independent LLM judge
 * (temperature 0). Writes `verdict.a<N>.json`.
 */
export async function runValidate(config: AppConfig, args: ValidateArgs): Promise<Verdict> {
  const dateKey = parisDateKey();
  const paths = getRunPaths(config.runsDir, dateKey);
  const draft = readDraft(paths.draft(args.attempt));
  const issues = validateRules(draft, { maxChars: config.xMaxChars, maxThread: config.xMaxThread });
  const ruleDecision = decideFromRules(issues);
  const createdAt = new Date().toISOString();
  let verdict: Verdict;

  if (ruleDecision) {
    verdict = {
      runId: draft.runId,
      dateKey,
      attempt: args.attempt,
      decision: ruleDecision.decision,
      score: ruleDecision.score,
      issues,
      summary: `Décision des règles déterministes (${issues.filter((i) => i.severity !== 'minor').length} problème(s)).`,
      judge: 'rules-only',
      createdAt,
    };
  } else if (draft.generator === 'template') {
    const score = Math.max(70, 90 - issues.length * 2);
    verdict = {
      runId: draft.runId,
      dateKey,
      attempt: args.attempt,
      decision: 'approve',
      score,
      issues,
      summary: 'Fil de secours déterministe : règles validées, juge LLM ignoré.',
      judge: 'rules-only',
      createdAt,
    };
  } else {
    try {
      const client = createLlmClient(config);
      const judged = await judgeDraft({ client, model: config.validatorModel, draft });
      const allIssues = [...issues, ...judged.issues];
      const decision = decideVerdict({
        score: judged.score,
        issues: allIssues,
        threshold: config.validationThreshold,
      });
      logger.info('Jugement LLM terminé', {
        model: judged.model,
        score: judged.score,
        decision: decision.decision,
        repaired: judged.repaired,
        usage: judged.usage,
        requestId: judged.requestId,
      });
      verdict = {
        runId: draft.runId,
        dateKey,
        attempt: args.attempt,
        decision: decision.decision,
        score: decision.score,
        issues: allIssues,
        summary: judged.summary,
        judge: 'llm',
        createdAt,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn('Juge LLM indisponible — verdict "revise" pour déclencher la boucle de révision / le repli', {
        error: message,
      });
      verdict = {
        runId: draft.runId,
        dateKey,
        attempt: args.attempt,
        decision: 'revise',
        score: 50,
        issues: [
          ...issues,
          { code: 'judge_error', severity: 'major', message: `Juge LLM indisponible : ${message}` },
        ],
        summary: 'Le juge LLM est indisponible ; révision demandée.',
        judge: 'rules-only',
        createdAt,
      };
    }
  }

  writeVerdict(paths.verdict(args.attempt), verdict);
  logger.info('Verdict écrit', {
    attempt: args.attempt,
    decision: verdict.decision,
    score: verdict.score,
    issues: verdict.issues.length,
    judge: verdict.judge,
  });
  return verdict;
}
