import type { VerdictIssue } from '../types.js';

export interface RuleDecision {
  decision: 'revise' | 'reject';
  score: number;
}

/**
 * Deterministic decision from rule issues, without spending a judge LLM call:
 * any critical issue rejects; otherwise any major issue requires a revision.
 * Returns null when the judge LLM should be consulted.
 */
export function decideFromRules(issues: VerdictIssue[]): RuleDecision | null {
  const critical = issues.filter((i) => i.severity === 'critical').length;
  const major = issues.filter((i) => i.severity === 'major').length;
  if (critical > 0) return { decision: 'reject', score: Math.max(0, 20 - critical * 5) };
  if (major > 0) return { decision: 'revise', score: Math.max(40, 70 - major * 5) };
  return null;
}

export interface VerdictDecision {
  decision: 'approve' | 'revise' | 'reject';
  score: number;
}

/** Maps a judge score + issues to a decision using the configured threshold. */
export function decideVerdict(options: {
  score: number;
  issues: VerdictIssue[];
  threshold: number;
}): VerdictDecision {
  const score = Math.round(Math.min(100, Math.max(0, options.score)));
  const hasCritical = options.issues.some((i) => i.severity === 'critical');
  if (hasCritical) return { decision: 'reject', score: Math.min(score, 20) };
  if (score >= options.threshold) return { decision: 'approve', score };
  if (score >= 60) return { decision: 'revise', score };
  return { decision: 'reject', score };
}
