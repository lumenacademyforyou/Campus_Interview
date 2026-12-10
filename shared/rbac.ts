export const PERMISSIONS = [
  'campus:manage', 'campus-candidate:read', 'campus-candidate:manage', 'campus-key:read', 'campus-test:proctor',
  'campus-test:reopen', 'campus-result:read', 'campus-shortlist:manage', 'campus-interview:manage', 'campus-interview:score',
  'campus-decision:make', 'campus-offer:issue', 'campus-test:attempt', 'campus:self',
  'question:read', 'question:author', 'question:review', 'paper:generate', 'paper:approve', 'staff:manage', 'audit:read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLES: Record<string, { label: string; permissions: Permission[] }> = {
  campus_admin: {
    label: 'Recruitment admin (Super Admin)',
    permissions: PERMISSIONS.filter((p) => p !== 'campus-test:attempt' && p !== 'campus:self'),
  },
  campus_coordinator: {
    label: 'Drive coordinator',
    permissions: [
      'campus:manage', 'campus-candidate:read', 'campus-candidate:manage', 'campus-test:proctor', 'campus-result:read',
      'campus-shortlist:manage', 'campus-interview:manage', 'campus-interview:score', 'campus-offer:issue', 'question:read', 'paper:generate',
    ],
  },
  campus_proctor: { label: 'Proctor', permissions: ['campus-test:proctor', 'campus-candidate:read'] },
  campus_interviewer: { label: 'Interviewer', permissions: ['campus-interview:score'] },
  examiner: { label: 'Question reviewer', permissions: ['question:read', 'question:author', 'question:review', 'paper:approve'] },
  candidate: { label: 'Candidate', permissions: ['campus:self', 'campus-test:attempt'] },
};

export function permissionsFor(roles: string[], extra: string[] = []): Permission[] {
  const set = new Set<Permission>();
  for (const r of roles) for (const p of ROLES[r]?.permissions ?? []) set.add(p);
  for (const p of extra) if ((PERMISSIONS as readonly string[]).includes(p)) set.add(p as Permission);
  return [...set];
}

/** Which app a role may sign in to. Staff use the console. */
export const APP_ACCEPTS = { campus: ['candidate'], console: ['campus_admin', 'campus_coordinator', 'campus_proctor', 'campus_interviewer', 'examiner'] };
