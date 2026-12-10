export type QType = 'single_correct' | 'msq' | 'numeric';
export type Track = 'technical' | 'marketing';
export type Language = 'python' | 'java';

/** A candidate's answer, always in the bank's own option-label space (§6.6). */
export interface CandidateResponse {
  selected?: string[];
  value?: string;
}

export const STAGES = [
  'registered', 'eligible', 'ineligible', 'withdrawn', 'scheduled', 'tested', 'absent', 'shortlisted',
  'not_shortlisted', 'interviewing', 'rejected', 'selected', 'waitlisted', 'offered', 'accepted', 'declined', 'expired',
] as const;
export type Stage = (typeof STAGES)[number];

/** The candidate-facing timeline (§5), in order. */
export const TIMELINE: { stage: Stage; label: string }[] = [
  { stage: 'registered', label: 'Registered' },
  { stage: 'eligible', label: 'Eligible' },
  { stage: 'scheduled', label: 'Test scheduled' },
  { stage: 'tested', label: 'Test taken' },
  { stage: 'shortlisted', label: 'Shortlisted' },
  { stage: 'interviewing', label: 'Interviews' },
  { stage: 'selected', label: 'Selected' },
  { stage: 'offered', label: 'Offer' },
  { stage: 'accepted', label: 'Accepted' },
];

export const DRIVE_STATUSES = ['draft', 'registration_open', 'registration_closed', 'testing', 'interviewing', 'closed'] as const;
export type DriveStatus = (typeof DRIVE_STATUSES)[number];

export const VIOLATION_KINDS = ['fullscreen_exit', 'tab_hidden', 'window_blur'] as const;
export const CLIENT_EVENT_KINDS = [
  ...VIOLATION_KINDS, 'copy', 'cut', 'paste', 'context_menu', 'print_attempt', 'devtools_key', 'offline', 'online',
] as const;
export type ClientEventKind = (typeof CLIENT_EVENT_KINDS)[number];

export const RECOMMENDATIONS = ['strong_hire', 'hire', 'hold', 'no_hire'] as const;
export type Recommendation = (typeof RECOMMENDATIONS)[number];

export const patternCodeFor = (track: Track, language: Language | null) =>
  track === 'marketing' ? 'CAMPUS_MKT' : language === 'java' ? 'CAMPUS_TECH_JAVA' : 'CAMPUS_TECH_PY';
