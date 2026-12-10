export const fmtDate = (d?: string | number | Date | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const fmtTime = (d?: string | number | Date | null) => (d ? new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtDateTime = (d?: string | number | Date | null) => (d ? `${fmtDate(d)}, ${fmtTime(d)}` : '—');
export const fmtClock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':');
};
export const toLocalInput = (d?: string | Date | null) => {
  if (!d) return '';
  const x = new Date(d);
  return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
export const fromLocalInput = (s: string) => (s ? new Date(s).toISOString() : null);

export const STAGE_LABEL: Record<string, string> = {
  registered: 'Registered', eligible: 'Eligible', ineligible: 'Not eligible', withdrawn: 'Withdrawn', scheduled: 'Test scheduled', tested: 'Test taken',
  absent: 'Absent', shortlisted: 'Shortlisted', not_shortlisted: 'Not shortlisted', interviewing: 'Interviewing', rejected: 'Not selected', selected: 'Selected',
  waitlisted: 'Waitlisted', offered: 'Offered', accepted: 'Accepted', declined: 'Declined', expired: 'Offer expired',
};
export const STAGE_TONE: Record<string, Tone> = {
  registered: 'grey', eligible: 'blue', ineligible: 'red', withdrawn: 'grey', scheduled: 'blue', tested: 'violet', absent: 'amber', shortlisted: 'green',
  not_shortlisted: 'grey', interviewing: 'violet', rejected: 'red', selected: 'green', waitlisted: 'amber', offered: 'blue', accepted: 'green', declined: 'grey', expired: 'amber',
};
export type Tone = 'green' | 'red' | 'amber' | 'violet' | 'blue' | 'grey' | 'brand';
export const DRIVE_STATUS_LABEL: Record<string, string> = { draft: 'Draft', registration_open: 'Registration open', registration_closed: 'Registration closed', testing: 'Testing', interviewing: 'Interviewing', closed: 'Closed' };
export const trackLabel = (track?: string | null, language?: string | null) => (track === 'marketing' ? 'Marketing' : track === 'technical' ? `Technical${language ? ` (${language === 'python' ? 'Python' : 'Java'})` : ''}` : '—');
export const SECTION_SHORT: Record<string, string> = { system_design: 'System Design', prog_python: 'Python', prog_java: 'Java', db_os_ds: 'DB, OS, DS', communication: 'Communication', marketing_plan_pm: 'Marketing & PM', digital_principles_people: 'Digital & People' };
export const REASON_LABEL: Record<string, string> = { manual: 'Manual', time_up: 'Time up', violations: 'Violations', proctor: 'Proctor' };
export const TYPE_SHORT: Record<string, string> = { single_correct: 'MCQ', msq: 'MSQ', numeric: 'NUM' };
export const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
