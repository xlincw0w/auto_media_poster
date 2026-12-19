import { closeSync, mkdirSync, openSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type {
  AuditRecord,
  Draft,
  SelectedSourceSnapshot,
  Verdict,
} from './types.js';
import { atomicWriteJson, readJsonFile } from './fsutil.js';

export interface RunPaths {
  runDir: string;
  audit: string;
  lock: string;
  draft: (attempt: number) => string;
  verdict: (attempt: number) => string;
  sources: (attempt: number) => string;
}

export function getRunPaths(runsDir: string, dateKey: string): RunPaths {
  const runDir = join(runsDir, dateKey);
  return {
    runDir,
    audit: join(runDir, 'audit.json'),
    lock: join(runDir, 'run.lock'),
    draft: (attempt) => join(runDir, `draft.a${attempt}.json`),
    verdict: (attempt) => join(runDir, `verdict.a${attempt}.json`),
    sources: (attempt) => join(runDir, `sources.a${attempt}.json`),
  };
}

export function writeDraft(filePath: string, draft: Draft): void {
  atomicWriteJson(filePath, draft);
}
export function readDraft(filePath: string): Draft {
  return readJsonFile<Draft>(filePath);
}
export function writeVerdict(filePath: string, verdict: Verdict): void {
  atomicWriteJson(filePath, verdict);
}
export function readVerdict(filePath: string): Verdict {
  return readJsonFile<Verdict>(filePath);
}
export function writeSources(filePath: string, snapshot: SelectedSourceSnapshot): void {
  atomicWriteJson(filePath, snapshot);
}
export function readSources(filePath: string): SelectedSourceSnapshot {
  return readJsonFile<SelectedSourceSnapshot>(filePath);
}
export function writeAudit(filePath: string, audit: AuditRecord): void {
  atomicWriteJson(filePath, audit);
}

/**
 * Creates an exclusive lock file. Returns false when another live run holds it.
 * Locks older than `staleMs` are considered stale and taken over.
 */
export function acquireLock(lockPath: string, staleMs = 60 * 60 * 1000): boolean {
  mkdirSync(dirname(lockPath), { recursive: true });
  const payload = JSON.stringify({ pid: process.pid, at: new Date().toISOString() });
  try {
    const fd = openSync(lockPath, 'wx');
    writeSync(fd, payload);
    closeSync(fd);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err;
    try {
      const age = Date.now() - statSync(lockPath).mtimeMs;
      if (age > staleMs) {
        writeFileSync(lockPath, payload, 'utf8');
        return true;
      }
    } catch {
      return true;
    }
    return false;
  }
}

export function releaseLock(lockPath: string): void {
  try {
    unlinkSync(lockPath);
  } catch {
    // already gone
  }
}
