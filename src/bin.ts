#!/usr/bin/env node
import { loadConfig, loadDotEnv, THEME_IDS } from './config.js';
import type { ThemeId } from './types.js';
import { logger, setLogLevel } from './logger.js';
import { runGenerate } from './processes/generate.js';
import { runValidate } from './processes/validate.js';
import { runPublish } from './processes/publish.js';
import { runXAuthorization } from './publishers/xAuth.js';
import { runOrchestrator } from './runner.js';
import { startDaemon } from './daemon.js';

export interface ParsedArgs {
  command: string;
  flags: Map<string, string | boolean>;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const [command = 'run', ...rest] = argv;
  const flags = new Map<string, string | boolean>();
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags.set(key, next);
      i++;
    } else {
      flags.set(key, true);
    }
  }
  return { command, flags };
}

const numFlag = (value: string | boolean | undefined, fallback: number): number => {
  const n = typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const strFlag = (value: string | boolean | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;
const boolFlag = (value: string | boolean | undefined): boolean =>
  value === true || value === 'true' || value === '1';

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  loadDotEnv();
  const { command, flags } = parseArgs(argv);
  const config = loadConfig(process.env);
  setLogLevel(config.logLevel);

  const force = boolFlag(flags.get('force'));
  const dryRun = boolFlag(flags.get('dry-run')) || config.dryRun;
  const themeRaw = strFlag(flags.get('theme'));
  if (themeRaw && !(THEME_IDS as readonly string[]).includes(themeRaw)) {
    logger.error(`Thème inconnu: ${themeRaw}`, { allowed: THEME_IDS });
    return 64;
  }
  const theme = themeRaw as ThemeId | undefined;
  const attempt = numFlag(flags.get('attempt'), 1);

  switch (command) {
    case 'run':
      return runOrchestrator(config, { dryRun, force, theme });
    case 'daemon':
      startDaemon(config, { force, theme });
      return 0;
    case 'generate': {
      const draft = await runGenerate(config, {
        attempt,
        fallback: boolFlag(flags.get('fallback')),
        theme,
      });
      logger.info('Commande generate terminée', { attempt, generator: draft.generator, tweets: draft.tweets.length });
      return 0;
    }
    case 'validate': {
      const verdict = await runValidate(config, { attempt });
      logger.info('Commande validate terminée', { attempt, decision: verdict.decision, score: verdict.score });
      return 0;
    }
    case 'publish': {
      const result = await runPublish(config, { attempt, force, dryRun });
      logger.info('Commande publish terminée', {
        attempt,
        skipped: result.skipped,
        dryRun: result.dryRun,
        tweets: result.tweetIds.length,
      });
      return 0;
    }
    case 'auth':
      return runXAuthorization(config, {
        check: boolFlag(flags.get('check')),
        printToken: boolFlag(flags.get('print-token')),
      });
    default:
      logger.error(
        `Commande inconnue: ${command}. Commandes: run | generate | validate | publish | auth | daemon`,
      );
      return 64;
  }
}

const entry = process.argv[1] ?? '';
if (entry.endsWith('bin.ts') || entry.endsWith('bin.js')) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}
