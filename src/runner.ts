import { spawn } from 'node:child_process';
import path from 'node:path';
import type { AppConfig } from './config.js';
import type { AuditRecord, ThemeId, Verdict } from './types.js';
import { logger } from './logger.js';
import { isSunday, parisDateKey } from './time.js';
import { loadState, wasPostedToday } from './state.js';
import { acquireLock, getRunPaths, readDraft, readVerdict, releaseLock, writeAudit } from './mailbox.js';

export interface RunnerOptions {
  dryRun?: boolean;
  force?: boolean;
  theme?: ThemeId;
}

/**
 * Pure decision helper for the revision loop:
 * approve → publish; otherwise revise while `attempt <= maxRevisions`
 * (total LLM attempts = maxRevisions + 1), then fall back to the template.
 */
export function nextStepAfterVerdict(
  verdict: Verdict | undefined,
  attempt: number,
  maxRevisions: number,
): 'publish' | 'revise' | 'fallback' {
  if (verdict?.decision === 'approve') return 'publish';
  if (attempt <= maxRevisions) return 'revise';
  return 'fallback';
}

/** Spawns one pipeline step as its own OS process (`bin run|generate|validate|publish`). */
export function spawnStep(step: string, args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const binPath = path.resolve(process.argv[1] ?? '');
    const execArgv = [...process.execArgv];
    if (binPath.endsWith('.ts') && !execArgv.some((a) => a.includes('tsx'))) {
      execArgv.push('--import', 'tsx');
    }
    const child = spawn(process.execPath, [...execArgv, binPath, step, ...args], {
      stdio: 'inherit',
      env: process.env,
    });
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (signal) reject(new Error(`${step} interrompu par le signal ${signal}`));
      else resolve(code ?? 1);
    });
  });
}

/**
 * Orchestrator: runs generate → validate (revision loop) → template fallback →
 * publish, each as a child process, and writes `audit.json` per run.
 * Exit codes: 0 = ok/skipped, 1 = error, 2 = validation failed, 3 = lock busy.
 */
export async function runOrchestrator(config: AppConfig, options: RunnerOptions): Promise<number> {
  const dateKey = parisDateKey();

  // Dimanche = jour de repos : strict no-op, même avec `--force`.
  if (isSunday(dateKey)) {
    logger.info('Dimanche — jour de repos, aucun run.', { dateKey });
    return 0;
  }

  const dryRun = options.dryRun ?? config.dryRun;
  const force = options.force ?? false;
  const state = loadState(config.stateFile);
  const paths = getRunPaths(config.runsDir, dateKey);

  if (wasPostedToday(state, dateKey) && !force) {
    logger.info('Déjà publié aujourd’hui (Europe/Paris) — rien à faire.', { dateKey });
    return 0;
  }
  if (!acquireLock(paths.lock)) {
    logger.error('Un run est déjà en cours (lock actif).', { lock: paths.lock });
    return 3;
  }

  const startedAt = Date.now();
  const audit: AuditRecord = {
    dateKey,
    startedAt: new Date(startedAt).toISOString(),
    dryRun,
    published: false,
    attempts: [],
  };
  const themeArgs = options.theme ? ['--theme', options.theme] : [];

  try {
    const maxAttempts = 1 + config.maxRevisions;
    let publishedAttempt: number | undefined;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const genCode = await spawnStep('generate', ['--attempt', String(attempt), ...themeArgs]);
      if (genCode !== 0) throw new Error(`generate échoué (code ${genCode})`);
      const valCode = await spawnStep('validate', ['--attempt', String(attempt)]);
      if (valCode !== 0) throw new Error(`validate échoué (code ${valCode})`);

      const verdict = readVerdict(paths.verdict(attempt));
      const draft = readDraft(paths.draft(attempt));
      audit.attempts.push({
        attempt,
        generator: draft.generator,
        decision: verdict.decision,
        score: verdict.score,
        issues: verdict.issues.length,
        tweets: draft.tweets.length,
      });
      const next = nextStepAfterVerdict(verdict, attempt, config.maxRevisions);
      logger.info('Boucle de validation', { attempt, decision: verdict.decision, score: verdict.score, next });
      if (next === 'publish') {
        publishedAttempt = attempt;
        break;
      }
    }

    if (publishedAttempt === undefined) {
      if (config.strictValidation) {
        logger.error('Validation stricte : aucun brouillon approuvé — publication annulée.');
        writeAudit(paths.audit, { ...audit, status: 'rejected', finishedAt: new Date().toISOString() });
        return 2;
      }
      const fbAttempt = maxAttempts + 1;
      logger.warn('Boucle LLM épuisée — génération du fil de secours déterministe.', { attempt: fbAttempt });
      const genCode = await spawnStep('generate', ['--attempt', String(fbAttempt), '--fallback', ...themeArgs]);
      if (genCode !== 0) throw new Error(`generate (fallback) échoué (code ${genCode})`);
      const valCode = await spawnStep('validate', ['--attempt', String(fbAttempt)]);
      if (valCode !== 0) throw new Error(`validate (fallback) échoué (code ${valCode})`);

      const verdict = readVerdict(paths.verdict(fbAttempt));
      const draft = readDraft(paths.draft(fbAttempt));
      audit.attempts.push({
        attempt: fbAttempt,
        generator: draft.generator,
        decision: verdict.decision,
        score: verdict.score,
        issues: verdict.issues.length,
        tweets: draft.tweets.length,
      });
      if (verdict.decision !== 'approve') {
        logger.error('Le fil de secours n’a pas passé la validation.', { verdict });
        writeAudit(paths.audit, { ...audit, status: 'rejected', finishedAt: new Date().toISOString() });
        return 2;
      }
      publishedAttempt = fbAttempt;
    }

    const publishArgs = ['--attempt', String(publishedAttempt)];
    if (dryRun) publishArgs.push('--dry-run');
    if (force) publishArgs.push('--force');
    const pubCode = await spawnStep('publish', publishArgs);
    if (pubCode !== 0) throw new Error(`publish échoué (code ${pubCode})`);

    audit.published = !dryRun;
    audit.status = dryRun ? 'dry-run' : 'published';
    audit.finishedAt = new Date().toISOString();
    writeAudit(paths.audit, audit);
    logger.info('Run terminé', { dateKey, status: audit.status, attempts: audit.attempts.length });
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error('Run échoué', { error: message });
    audit.status = 'error';
    audit.error = message;
    audit.finishedAt = new Date().toISOString();
    try {
      writeAudit(paths.audit, audit);
    } catch {
      // best effort
    }
    return 1;
  } finally {
    releaseLock(paths.lock);
  }
}
