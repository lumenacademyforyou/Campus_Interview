import type { QType } from './types.ts';

export interface MarkRule {
  correct: { ofMarks?: string; points?: string };
  incorrect: { points: string };
}
export interface Slot { count: number; marks: number; types: QType[] }
export interface PatternSection { id: string; name: string; slots: Slot[] }
export interface Pattern {
  code: string;
  year: number;
  name: string;
  durationMinutes: number;
  navigation: 'free';
  calculator: 'none';
  totalQuestions: number;
  totalMarks: number;
  markingRules: Record<string, MarkRule>;
  rules: Record<QType, string>;
  sections: PatternSection[];
  source: string;
}

/** Checks the totals so a typo fails at start-up, not on test day (§6.3). */
export function definePattern(p: Pattern): Pattern {
  let questions = 0;
  let marks = 0;
  for (const s of p.sections) for (const slot of s.slots) {
    questions += slot.count;
    marks += slot.count * slot.marks;
    for (const t of slot.types) if (!p.markingRules[p.rules[t]]) throw new Error(`${p.code}: no marking rule for ${t}`);
  }
  if (questions !== p.totalQuestions) throw new Error(`${p.code}: sections have ${questions} questions, expected ${p.totalQuestions}`);
  if (marks !== p.totalMarks) throw new Error(`${p.code}: sections have ${marks} marks, expected ${p.totalMarks}`);
  return p;
}

const campusRule: Record<string, MarkRule> = {
  // Full marks of the question when correct, nothing otherwise: no negative marking, MSQ all or nothing.
  campus_mark: { correct: { ofMarks: '1' }, incorrect: { points: '0' } },
};
const campusRules = { single_correct: 'campus_mark', msq: 'campus_mark', numeric: 'campus_mark' } as const;

const slotsOf = (mcq: number, msq: number, num: number, marks: number): Slot[] => [
  { count: mcq, marks, types: ['single_correct'] },
  { count: msq, marks, types: ['msq'] },
  { count: num, marks, types: ['numeric'] },
];

const communication: PatternSection = { id: 'communication', name: 'Communication', slots: slotsOf(15, 3, 2, 1) };

const technical = (code: 'CAMPUS_TECH_PY' | 'CAMPUS_TECH_JAVA', language: 'Python' | 'Java'): Pattern => ({
  code,
  year: 2027,
  name: `Scored Campus Recruitment 2027 — Technical (${language})`,
  durationMinutes: 90, // Q1
  navigation: 'free',
  calculator: 'none', // Q9
  totalQuestions: 70,
  totalMarks: 120,
  markingRules: campusRule,
  rules: campusRules,
  sections: [
    { id: 'system_design', name: 'Section A: System Design', slots: slotsOf(19, 6, 5, 2) },
    { id: language === 'Python' ? 'prog_python' : 'prog_java', name: `Section B: Programming and OOP (${language})`, slots: slotsOf(6, 2, 2, 2) },
    { id: 'db_os_ds', name: 'Section C: Database, Operating Systems and Data Structures', slots: slotsOf(7, 2, 1, 2) },
    { ...communication, name: 'Section D: Communication' },
  ],
  source: 'Scored Campus Recruitment Technical sample paper and answer key, received 10 Dec 2026',
});

export const CAMPUS_PATTERNS: Pattern[] = ([
  technical('CAMPUS_TECH_PY', 'Python'),
  technical('CAMPUS_TECH_JAVA', 'Java'),
  {
    code: 'CAMPUS_MKT',
    year: 2027,
    name: 'Scored Campus Recruitment 2027 — Marketing',
    durationMinutes: 90,
    navigation: 'free',
    calculator: 'none',
    totalQuestions: 70,
    totalMarks: 120,
    markingRules: campusRule,
    rules: campusRules,
    sections: [
      { id: 'marketing_plan_pm', name: 'Section A: Marketing Plan and Product Management', slots: slotsOf(20, 4, 6, 2) },
      { id: 'digital_principles_people', name: 'Section B: Digital Marketing, Principles, Materials, Negotiation and People Management', slots: slotsOf(12, 6, 2, 2) },
      { ...communication, name: 'Section C: Communication' },
    ],
    source: 'Scored Campus Recruitment Marketing sample paper and answer key, received 10 Dec 2026',
  },
] as Pattern[]).map(definePattern);

export const PATTERNS: Record<string, Pattern> = Object.fromEntries(CAMPUS_PATTERNS.map((p) => [p.code, p]));

export function patternByCode(code: string): Pattern {
  const p = PATTERNS[code];
  if (!p) throw new Error(`Unknown pattern ${code}`);
  return p;
}

/** Exam targets and the topic tree for each section (§6.5). */
export const EXAM_CONFIGS: Record<string, { target: string; sections: Record<string, { subject: string; topics: string[] }> }> = {
  CAMPUS_TECH: {
    target: 'CAMPUS_TECH',
    sections: {
      system_design: { subject: 'System Design', topics: ['Scalability', 'Load balancing', 'Caching', 'CDN', 'Queues and pub/sub', 'Databases', 'Consistency and CAP', 'APIs and gateways', 'Reliability', 'Capacity estimation', 'Real-time protocols'] },
      prog_python: { subject: 'Python', topics: ['Types and built-ins', 'Operators', 'Collections', 'Strings and slicing', 'Comprehensions', 'OOP'] },
      prog_java: { subject: 'Java', topics: ['Program structure', 'Types', 'Operators', 'Control flow', 'Interfaces and inheritance', 'Strings', 'Collections'] },
      db_os_ds: { subject: 'DBMS, OS and DS', topics: ['SQL clauses', 'Joins', 'Keys', 'ACID', 'Normalisation', 'Scheduling', 'Deadlock', 'Memory', 'Complexity', 'Linear structures', 'Non-linear structures', 'Searching'] },
      communication: { subject: 'Communication', topics: ['Grammar', 'Vocabulary', 'Reading comprehension', 'Punctuation', 'Business email', 'Idioms', 'Interview skills', 'Listening'] },
    },
  },
  CAMPUS_MKT: {
    target: 'CAMPUS_MKT',
    sections: {
      marketing_plan_pm: { subject: 'Marketing Plan and PM', topics: ['Marketing mix', 'STP', 'PLC', 'BCG', 'Unit economics', 'Pricing', 'GTM', 'Funnel', 'Segmentation', 'SMART goals', 'Positioning', 'Prioritisation', 'MVP', 'KPIs', 'TAM', 'Personas', 'Competitive response'] },
      digital_principles_people: { subject: 'Digital, Principles and People', topics: ['SEO/SEM', 'Paid metrics', 'Organic channels', 'VFX and SFX', 'Marketing concept', 'USP', 'Brand equity', 'PESTLE', 'Market share', 'Collateral', 'Version control', 'Negotiation', 'Delegation', 'Conflict', 'Motivation'] },
      communication: { subject: 'Communication', topics: ['Grammar', 'Vocabulary', 'Reading comprehension', 'Punctuation', 'Business email', 'Idioms', 'Interview skills', 'Listening'] },
    },
  },
};

export const TYPE_LABEL: Record<QType, string> = {
  single_correct: 'Single correct',
  msq: 'Select all that apply',
  numeric: 'Numerical: type the number',
};

/** Required count per (section, type) for a pattern. */
export function blueprint(p: Pattern): { sectionId: string; type: QType; count: number; marks: number }[] {
  return p.sections.flatMap((s) => s.slots.map((slot) => ({ sectionId: s.id, type: slot.types[0], count: slot.count, marks: slot.marks })));
}
