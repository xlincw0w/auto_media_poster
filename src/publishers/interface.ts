import type { State, ThreadRecord } from '../types.js';

export interface PublishResult {
  thread: ThreadRecord;
  tweetIds: string[];
  dryRun: boolean;
  /** True when a thread was already published for this date and nothing was sent. */
  skipped: boolean;
  state: State;
}
