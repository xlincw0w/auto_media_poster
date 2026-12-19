import type { AppConfig } from '../config.js';
import { parisDateKey } from '../time.js';
import { getRunPaths, readDraft } from '../mailbox.js';
import { loadState } from '../state.js';
import { publishThreadToX } from '../publishers/x.js';
import type { PublishResult } from '../publishers/interface.js';

export interface PublishArgs {
  attempt: number;
  force?: boolean;
  dryRun?: boolean;
}

/** Process C — publishes the approved draft thread to X.com (or previews it in dry-run). */
export async function runPublish(config: AppConfig, args: PublishArgs): Promise<PublishResult> {
  const dateKey = parisDateKey();
  const paths = getRunPaths(config.runsDir, dateKey);
  const draft = readDraft(paths.draft(args.attempt));
  const state = loadState(config.stateFile);
  return publishThreadToX({
    draft,
    state,
    config,
    dryRun: args.dryRun ?? config.dryRun,
    force: args.force ?? false,
  });
}
