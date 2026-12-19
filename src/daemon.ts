import { Cron } from 'croner';
import type { AppConfig } from './config.js';
import type { ThemeId } from './types.js';
import { logger } from './logger.js';
import { runOrchestrator } from './runner.js';

export interface DaemonOptions {
  force?: boolean;
  theme?: ThemeId;
  /** Cron expression in Europe/Paris time. Default: every day at 10:00. */
  schedule?: string;
}

/** Optional always-on mode: fires the orchestrator every day at 10:00 Europe/Paris (DST-safe). */
export function startDaemon(config: AppConfig, options: DaemonOptions = {}): Cron {
  const schedule = options.schedule ?? '0 10 * * *';
  const job = new Cron(schedule, { timezone: 'Europe/Paris', protect: true }, async () => {
    logger.info('Tick daemon — lancement du run quotidien', { schedule, timezone: 'Europe/Paris' });
    try {
      await runOrchestrator(config, { force: options.force, theme: options.theme });
    } catch (err) {
      logger.error('Run daemon échoué', { error: err instanceof Error ? err.message : String(err) });
    }
  });
  logger.info('Daemon démarré — publication quotidienne à 10:00 Europe/Paris', {
    nextRun: job.nextRun()?.toISOString(),
  });
  return job;
}
