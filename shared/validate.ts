/**
 * Field checks shared by the forms and the API. Each returns a message to show,
 * or null when the value is acceptable.
 */
type Check = (v: string) => string | null;

const trim = (v: unknown) => String(v ?? '').trim();

export const check = {
  required: (label: string): Check => (v) => (trim(v) ? null : `${label} is required`),

  mobile: ((v) => {
    const s = trim(v);
    if (!s) return 'Enter your mobile number';
    if (/\D/.test(s)) return 'Use digits only, without +91 or spaces';
    if (s.length !== 10) return `Enter all 10 digits (${s.length} so far)`;
    if (!/^[6-9]/.test(s)) return 'An Indian mobile number starts with 6, 7, 8 or 9';
    return null;
  }) as Check,

  otp: ((v) => (/^\d{6}$/.test(trim(v)) ? null : 'Enter the 6-digit code')) as Check,

  name: ((v) => {
    const s = trim(v);
    if (!s) return 'Enter your full name';
    if (s.length < 2) return 'The name is too short';
    if (s.length > 120) return 'Keep the name under 120 characters';
    if (!/^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(s)) return 'Use letters, spaces, dots, hyphens and apostrophes only';
    return null;
  }) as Check,

  email: ((v) => {
    const s = trim(v);
    if (!s) return 'Enter your email';
    if (s.length > 254) return 'That email is too long';
    if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(s)) return 'Enter a valid email, like name@example.com';
    return null;
  }) as Check,

  /** A real calendar date, not in the future, and an age between min and max years. */
  dateOfBirth: (min = 15, max = 45): Check => (v) => {
    const s = trim(v);
    if (!s) return 'Enter your date of birth';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (!m || !d || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return 'Enter a valid date';
    const now = new Date();
    if (d > now) return 'The date of birth can’t be in the future';
    let age = now.getUTCFullYear() - d.getUTCFullYear();
    if (now.getUTCMonth() < d.getUTCMonth() || (now.getUTCMonth() === d.getUTCMonth() && now.getUTCDate() < d.getUTCDate())) age--;
    if (age < min) return `You must be at least ${min} years old`;
    if (age > max) return 'Check the year of birth';
    return null;
  },

  year: ((v) => {
    const s = trim(v);
    if (!s) return 'Enter the year';
    if (!/^\d{4}$/.test(s)) return 'Enter a 4-digit year, like 2027';
    if (+s < 2000 || +s > 2100) return 'Enter a year between 2000 and 2100';
    return null;
  }) as Check,

  aggregate: (scale: 'percent' | 'cgpa10'): Check => (v) => {
    const s = trim(v);
    if (!s) return 'Enter your aggregate';
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return 'Enter a number with up to 2 decimals';
    const n = Number(s);
    if (scale === 'cgpa10' && n > 10) return 'A CGPA is out of 10. Choose “Percentage” if this is a percentage.';
    if (n > 100) return 'A percentage can’t be over 100';
    return null;
  },

  backlogs: ((v) => {
    const s = trim(v);
    if (!s) return 'Enter 0 if you have none';
    if (!/^\d{1,2}$/.test(s)) return 'Enter a whole number';
    if (+s > 60) return 'Enter 60 or fewer';
    return null;
  }) as Check,

  candidateId: ((v) => {
    const s = trim(v).toUpperCase();
    if (!s) return 'Enter your Candidate ID';
    if (s.length !== 9) return `The Candidate ID has 9 characters (${s.length} so far)`;
    if (!/^[A-Z0-9]{3}\d{6}$/.test(s)) return 'It looks like SRM010042: 3 letters, then 6 digits';
    return null;
  }) as Check,

  sessionCode: ((v) => (/^[A-Z0-9]{6}$/i.test(trim(v)) ? null : 'The session code has 6 letters or digits')) as Check,

  password: ((v) => (String(v ?? '').length ? null : 'Enter your password')) as Check,
};

