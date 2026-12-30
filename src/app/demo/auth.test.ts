import { describe, expect, it } from 'vitest';
import { evaluateEligibility } from './auth';

describe('evaluateEligibility', () => {
  it.each([
    { birthDate: '2012-06-15', today: '2025-06-14', expected: 'restricted' },
    { birthDate: '2012-06-15', today: '2025-06-15', expected: 'guardian' },
    { birthDate: '2012-06-15', today: '2028-06-14', expected: 'guardian' },
    { birthDate: '2012-06-15', today: '2028-06-15', expected: 'eligible' },

    // A Feb 29 birth reaches 13 on Mar 1 in a non-leap year and 16 on Feb 29 in a leap year.
    { birthDate: '2012-02-29', today: '2025-02-28', expected: 'restricted' },
    { birthDate: '2012-02-29', today: '2025-03-01', expected: 'guardian' },
    { birthDate: '2012-02-29', today: '2028-02-28', expected: 'guardian' },
    { birthDate: '2012-02-29', today: '2028-02-29', expected: 'eligible' },
  ])('returns $expected on $today for a birth date of $birthDate', ({ birthDate, today, expected }) => {
    // Use local time to match the calendar fields used by the demo policy.
    const now = new Date(`${today}T12:00:00`);
    expect(evaluateEligibility(birthDate, now)).toBe(expected);
  });

  it.each([
    '',
    '2012-6-15',
    '2012-13-01',
    '2012-04-31',
    '2013-02-29',
    '1899-12-31',
    '2025-06-16',
  ])('rejects invalid or future birth date "%s"', birthDate => {
    const now = new Date('2025-06-15T12:00:00');
    expect(evaluateEligibility(birthDate, now)).toBeUndefined();
  });
});
