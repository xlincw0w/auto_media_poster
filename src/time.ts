import type { ThemeId } from './types.js';

export const PARIS_TZ = 'Europe/Paris';

const dateKeyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: PARIS_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const frDateFormatter = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

/** Paris-local date key `YYYY-MM-DD` (DST-safe via IANA timezone). */
export function parisDateKey(date: Date = new Date()): string {
  return dateKeyFormatter.format(date);
}

export function isValidDateKey(dateKey: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateKey);
}

/** Parses a `YYYY-MM-DD` key as UTC noon (so weekday/formatting are stable). */
export function dateKeyToUtcNoon(dateKey: string): Date {
  if (!isValidDateKey(dateKey)) throw new Error(`Invalid dateKey: ${dateKey}`);
  return new Date(`${dateKey}T12:00:00.000Z`);
}

export function addDays(dateKey: string, days: number): string {
  const d = dateKeyToUtcNoon(dateKey);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOfDateKey(dateKey: string): number {
  return dateKeyToUtcNoon(dateKey).getUTCDay();
}

export function isWeekend(dateKey: string): boolean {
  const day = weekdayOfDateKey(dateKey);
  return day === 0 || day === 6;
}

/** Sunday is a rest day: the orchestrator skips it entirely (no run, no post). */
export function isSunday(dateKey: string): boolean {
  return weekdayOfDateKey(dateKey) === 0;
}

/** Theme rotation: Mon React, Tue Node, Wed Agentic AI, Thu System Design, Fri DevOps, Sat Recap — Sunday is a rest day (no run). */
export function themeForDateKey(dateKey: string): ThemeId {
  switch (weekdayOfDateKey(dateKey)) {
    case 1:
      return 'react';
    case 2:
      return 'node';
    case 3:
      return 'agentic-ai';
    case 4:
      return 'system-design';
    case 5:
      return 'devops';
    default:
      return 'recap';
  }
}

/** French label such as "jeudi 17 décembre". */
export function formatFrenchDate(dateKey: string): string {
  return frDateFormatter.format(dateKeyToUtcNoon(dateKey));
}
