import { describe, expect, it } from 'vitest';
import {
  addDays,
  formatFrenchDate,
  isSunday,
  isWeekend,
  parisDateKey,
  themeForDateKey,
  weekdayOfDateKey,
} from './time.js';

describe('parisDateKey (Europe/Paris, DST-safe)', () => {
  it('returns the Paris-local date in YYYY-MM-DD', () => {
    expect(parisDateKey(new Date('2026-12-17T10:00:00Z'))).toBe('2026-12-17');
  });

  it('rolls over to the next day after Paris midnight (winter: UTC+1)', () => {
    expect(parisDateKey(new Date('2026-12-17T23:30:00Z'))).toBe('2026-12-18');
  });

  it('is stable around the spring DST switch (2026-03-29)', () => {
    expect(parisDateKey(new Date('2026-03-29T00:30:00Z'))).toBe('2026-03-29');
    expect(parisDateKey(new Date('2026-03-29T22:30:00Z'))).toBe('2026-03-30');
  });

  it('is stable around the autumn DST switch (2026-10-25)', () => {
    expect(parisDateKey(new Date('2026-10-24T22:30:00Z'))).toBe('2026-10-25');
    expect(parisDateKey(new Date('2026-10-25T23:30:00Z'))).toBe('2026-10-26');
  });
});

describe('theme rotation', () => {
  it('maps weekdays to themes (2026-01-05 is a Monday)', () => {
    expect(weekdayOfDateKey('2026-01-05')).toBe(1);
    expect(themeForDateKey('2026-01-05')).toBe('react');
    expect(themeForDateKey('2026-01-06')).toBe('node');
    expect(themeForDateKey('2026-01-07')).toBe('agentic-ai');
    expect(themeForDateKey('2026-01-08')).toBe('system-design');
    expect(themeForDateKey('2026-01-09')).toBe('devops');
    expect(themeForDateKey('2026-01-10')).toBe('recap');
    expect(themeForDateKey('2026-01-11')).toBe('recap');
  });

  it('detects weekends', () => {
    expect(isWeekend('2026-01-10')).toBe(true);
    expect(isWeekend('2026-01-11')).toBe(true);
    expect(isWeekend('2026-01-09')).toBe(false);
  });

  it('detects Sundays (rest day, no publication)', () => {
    expect(isSunday('2026-01-11')).toBe(true);
    expect(isSunday('2026-01-10')).toBe(false);
    expect(isSunday('2026-01-05')).toBe(false);
  });
});

describe('date helpers', () => {
  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-12-17', -60)).toBe('2026-10-18');
  });

  it('formats a French date label', () => {
    const label = formatFrenchDate('2026-12-17');
    expect(label).toContain('17');
    expect(label).toContain('décembre');
  });

  it('rejects invalid date keys', () => {
    expect(() => weekdayOfDateKey('17-12-2026')).toThrow(/Invalid dateKey/);
  });
});
