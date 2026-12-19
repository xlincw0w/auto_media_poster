import { existsSync, readFileSync, renameSync } from 'node:fs';
import type { State } from './types.js';
import { addDays } from './time.js';
import { atomicWriteJson } from './fsutil.js';

export const STATE_VERSION = 1 as const;
export const URL_RETENTION_DAYS = 60;
export const MAX_THREADS_KEPT = 30;

export function emptyState(): State {
  return { version: STATE_VERSION, postedUrls: {}, threads: [] };
}

export function loadState(filePath: string): State {
  if (!existsSync(filePath)) return emptyState();
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<State>;
    return {
      version: STATE_VERSION,
      lastPublishedDateKey: typeof parsed.lastPublishedDateKey === 'string' ? parsed.lastPublishedDateKey : undefined,
      postedUrls: parsed.postedUrls && typeof parsed.postedUrls === 'object' ? parsed.postedUrls : {},
      threads: Array.isArray(parsed.threads) ? parsed.threads : [],
    };
  } catch {
    // Corrupt state: keep the broken file for inspection and start fresh.
    try {
      renameSync(filePath, `${filePath}.corrupt-${Date.now()}`);
    } catch {
      // best effort
    }
    return emptyState();
  }
}

export function saveState(filePath: string, state: State): void {
  atomicWriteJson(filePath, state);
}

export function wasPostedToday(state: State, dateKey: string): boolean {
  return state.lastPublishedDateKey === dateKey;
}

/** Drops posted URLs older than the retention window and keeps the last N threads. */
export function pruneState(state: State, todayDateKey: string): State {
  const cutoff = addDays(todayDateKey, -URL_RETENTION_DAYS);
  const postedUrls: Record<string, string> = {};
  for (const [url, dateKey] of Object.entries(state.postedUrls)) {
    if (dateKey >= cutoff) postedUrls[url] = dateKey;
  }
  return {
    ...state,
    postedUrls,
    threads: state.threads.slice(-MAX_THREADS_KEPT),
  };
}

export function withPostedItems(state: State, dateKey: string, urls: string[]): State {
  const postedUrls = { ...state.postedUrls };
  for (const url of urls) postedUrls[url] = dateKey;
  return { ...state, postedUrls, lastPublishedDateKey: dateKey };
}
