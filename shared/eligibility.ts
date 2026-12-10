import type { Track } from './types.ts';

export interface AllowedProgramme { degree: string; departments?: string[] }
export interface EligibilityRules {
  passingYears: number[];
  programmes: Record<Track, AllowedProgramme[]>;
  minPercent: number;
  minCgpa: number;
  maxActiveBacklogs: number;
}
export interface EligibilityInput {
  collegeId: string;
  departmentCode: string;
  degree: string;
  passingYear: number;
  aggregateValue: number;
  aggregateScale: 'percent' | 'cgpa10';
  activeBacklogs: number;
  track: Track;
}
export interface RuleResult { rule: string; pass: boolean; message: string }

export const DEFAULT_ELIGIBILITY: EligibilityRules = {
  passingYears: [2026, 2027],
  programmes: {
    technical: [
      { degree: 'B.E.', departments: ['01', '02', '03'] },
      { degree: 'B.Tech', departments: ['01', '02', '03'] },
      { degree: 'MCA' },
    ],
    marketing: [{ degree: 'MBA' }, { degree: 'BBA' }, { degree: 'B.Com' }],
  },
  minPercent: 60,
  minCgpa: 6,
  maxActiveBacklogs: 0,
};

export const CGPA_RULE = 'CGPA is compared directly with the CGPA minimum; percentages with the percentage minimum. No conversion is applied.';

export function checkEligibility(rules: EligibilityRules, input: EligibilityInput, driveCollegeIds: string[]): { eligible: boolean; results: RuleResult[] } {
  const programmes = rules.programmes[input.track] ?? [];
  const progOk = programmes.some((p) => p.degree === input.degree && (!p.departments?.length || p.departments.includes(input.departmentCode)));
  const min = input.aggregateScale === 'cgpa10' ? rules.minCgpa : rules.minPercent;
  const results: RuleResult[] = [
    { rule: 'college', pass: driveCollegeIds.includes(input.collegeId), message: 'Your college is not part of this drive' },
    { rule: 'passing_year', pass: rules.passingYears.includes(Number(input.passingYear)), message: `Passing year must be ${rules.passingYears.join(' or ')}` },
    {
      rule: 'programme',
      pass: progOk,
      message: `For this track the degree must be one of: ${programmes.map((p) => (p.departments?.length ? `${p.degree} (departments ${p.departments.join(', ')})` : p.degree)).join('; ')}`,
    },
    { rule: 'aggregate', pass: Number(input.aggregateValue) >= min, message: input.aggregateScale === 'cgpa10' ? `Minimum CGPA is ${rules.minCgpa}` : `Minimum aggregate is ${rules.minPercent}%` },
    { rule: 'backlogs', pass: Number(input.activeBacklogs) <= rules.maxActiveBacklogs, message: `At most ${rules.maxActiveBacklogs} active backlogs` },
  ];
  return { eligible: results.every((r) => r.pass), results };
}
