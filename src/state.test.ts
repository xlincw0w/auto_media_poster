import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  acquireLock,
  getRunPaths,
  readDraft,
  readVerdict,
  releaseLock,
  writeDraft,
  writeVerdict,
} from './mailbox.js';
import { emptyState, loadState, pruneState, saveState, wasPostedToday, withPostedItems } from './state.js';
import { atomicWriteJson, readJsonFile } from './fsutil.js';
import type { Draft, Verdict } from './types.js';
import { nextStepAfterVerdict } from './runner.js';
import { loadConfig } from './config.js';

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'amp-test-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('fsutil', () => {
  it('writes atomically and reads back JSON', () => {
    const file = join(tempDir(), 'nested', 'file.json');
    atomicWriteJson(file, { a: 1 });
    expect(readJsonFile<{ a: number }>(file)).toEqual({ a: 1 });
  });
});

describe('state', () => {
  it('roundtrips through disk', () => {
    const file = join(tempDir(), 'state.json');
    const state = withPostedItems(emptyState(), '2026-12-17', ['https://example.com/a']);
    saveState(file, state);
    const loaded = loadState(file);
    expect(loaded.lastPublishedDateKey).toBe('2026-12-17');
    expect(loaded.postedUrls['https://example.com/a']).toBe('2026-12-17');
    expect(wasPostedToday(loaded, '2026-12-17')).toBe(true);
    expect(wasPostedToday(loaded, '2026-12-18')).toBe(false);
  });

  it('returns an empty state when the file is missing or corrupt (and quarantines corrupt files)', () => {
    const dir = tempDir();
    expect(loadState(join(dir, 'missing.json')).version).toBe(1);

    const corrupt = join(dir, 'corrupt.json');
    writeFileSync(corrupt, '{not json', 'utf8');
    expect(loadState(corrupt)).toEqual(emptyState());
    expect(existsSync(corrupt)).toBe(false);
  });

  it('prunes posted URLs older than 60 days and keeps the last 30 threads', () => {
    const state = emptyState();
    state.postedUrls = {
      'https://old': '2026-09-01',
      'https://recent': '2026-12-10',
    };
    for (let i = 0; i < 35; i++) {
      state.threads.push({
        dateKey: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
        runId: `r${i}`,
        status: 'published',
        tweets: [],
        updatedAt: '2026-12-01T00:00:00.000Z',
      });
    }
    const pruned = pruneState(state, '2026-12-17');
    expect(pruned.postedUrls).toEqual({ 'https://recent': '2026-12-10' });
    expect(pruned.threads).toHaveLength(30);
    expect(pruned.threads.at(-1)!.runId).toBe('r34');
  });
});

describe('mailbox', () => {
  it('names run files per date and attempt', () => {
    const paths = getRunPaths(join('data', 'runs'), '2026-12-17');
    expect(paths.draft(2)).toMatch(/2026-12-17[/\\]draft\.a2\.json$/);
    expect(paths.verdict(1)).toMatch(/verdict\.a1\.json$/);
    expect(paths.sources(3)).toMatch(/sources\.a3\.json$/);
    expect(paths.audit).toMatch(/audit\.json$/);
  });

  it('roundtrips drafts and verdicts', () => {
    const paths = getRunPaths(tempDir(), '2026-12-17');
    const draft = { runId: 'r', dateKey: '2026-12-17', tweets: ['a'] } as unknown as Draft;
    writeDraft(paths.draft(1), draft);
    expect(readDraft(paths.draft(1))).toEqual(draft);

    const verdict = { runId: 'r', decision: 'approve', score: 90 } as unknown as Verdict;
    writeVerdict(paths.verdict(1), verdict);
    expect(readVerdict(paths.verdict(1))).toEqual(verdict);
  });

  it('acquires an exclusive lock and refuses a second live run', () => {
    const lock = join(tempDir(), 'run.lock');
    expect(acquireLock(lock)).toBe(true);
    expect(acquireLock(lock)).toBe(false);
    releaseLock(lock);
    expect(acquireLock(lock)).toBe(true);
    releaseLock(lock);
    expect(existsSync(lock)).toBe(false);
  });

  it('takes over a stale lock', () => {
    const lock = join(tempDir(), 'run.lock');
    writeFileSync(lock, 'stale', 'utf8');
    const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(lock, past, past);
    expect(acquireLock(lock, 60 * 60 * 1000)).toBe(true);
    releaseLock(lock);
  });
});

describe('runner decision helper', () => {
  const verdict = (decision: Verdict['decision']): Verdict => ({
    runId: 'r',
    dateKey: '2026-12-17',
    attempt: 1,
    decision,
    score: 90,
    issues: [],
    summary: '',
    judge: 'llm',
    createdAt: '2026-12-17T09:00:00.000Z',
  });

  it('approve → publish', () => {
    expect(nextStepAfterVerdict(verdict('approve'), 1, 2)).toBe('publish');
  });

  it('revise → retry while attempts remain, then fallback', () => {
    expect(nextStepAfterVerdict(verdict('revise'), 1, 2)).toBe('revise');
    expect(nextStepAfterVerdict(verdict('revise'), 2, 2)).toBe('revise');
    expect(nextStepAfterVerdict(verdict('revise'), 3, 2)).toBe('fallback');
  });

  it('reject → retry while attempts remain, then fallback', () => {
    expect(nextStepAfterVerdict(verdict('reject'), 1, 2)).toBe('revise');
    expect(nextStepAfterVerdict(verdict('reject'), 3, 2)).toBe('fallback');
  });

  it('missing verdict → fallback after last attempt', () => {
    expect(nextStepAfterVerdict(undefined, 1, 2)).toBe('revise');
    expect(nextStepAfterVerdict(undefined, 3, 2)).toBe('fallback');
  });
});

describe('config', () => {
  it('applies defaults for the Cheaper Inference / deepseek-v4.1-flash setup', () => {
    const config = loadConfig({});
    expect(config.llmBaseUrl).toBe('https://api.cheaperinference.com/v1');
    expect(config.llmModel).toBe('deepseek-v4.1-flash');
    expect(config.validatorModel).toBe('deepseek-v4.1-flash');
    expect(config.maxRevisions).toBe(2);
    expect(config.validationThreshold).toBe(85);
    expect(config.xMaxChars).toBe(280);
    expect(config.xMaxThread).toBe(6);
    expect(config.xTokenFile).toBe('data/x-oauth2.json');
    expect(config.xCallbackUrl).toBe('http://127.0.0.1:8765/callback');
    expect(config.dryRun).toBe(false);
  });

  it('accepts the CHEAPER_INFERENCE_API_KEY alias and parses booleans/numbers', () => {
    const config = loadConfig({
      CHEAPER_INFERENCE_API_KEY: 'ci_live_abc',
      DRY_RUN: 'true',
      MAX_REVISIONS: '1',
      VALIDATION_THRESHOLD: '80',
      FORCE_THEME: 'node',
      VALIDATOR_MODEL: 'other-model',
    });
    expect(config.llmApiKey).toBe('ci_live_abc');
    expect(config.dryRun).toBe(true);
    expect(config.maxRevisions).toBe(1);
    expect(config.validationThreshold).toBe(80);
    expect(config.forceTheme).toBe('node');
    expect(config.validatorModel).toBe('other-model');
  });

  it('rejects invalid values', () => {
    expect(() => loadConfig({ VALIDATION_THRESHOLD: '150' })).toThrow(/Invalid configuration/);
    expect(() => loadConfig({ FORCE_THEME: 'unknown' })).toThrow(/Invalid configuration/);
  });
});
