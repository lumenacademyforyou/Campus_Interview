import { useEffect, useState } from 'react';
import { api, useAction, useApi } from '../../../src/lib/api.ts';
import { fmtDateTime } from '../../../src/lib/format.ts';
import { Avatar, Button, Card, ErrorNote, Field, Input, Loading, PageHeader, Tag, useToast } from '../../../src/ui/kit.tsx';
import { check } from '../../../../shared/validate.ts';

export const ROLE_LABEL: Record<string, string> = { campus_admin: 'Super admin', campus_coordinator: 'Drive coordinator', campus_proctor: 'Proctor', campus_interviewer: 'Interviewer', examiner: 'Question reviewer' };
export const ROLE_EMOJI: Record<string, string> = { campus_admin: '👑', campus_coordinator: '🧭', campus_proctor: '🛡️', campus_interviewer: '🎙️', examiner: '📝' };

/** What a staff member's own actions look like in a feed: "auth.login" reads as "Signed in". */
export const actionLabel = (a: string) => ({ 'auth.login': '🔑 Signed in', 'profile.update': '🪪 Updated profile', 'profile.password': '🔒 Changed password' } as Record<string, string>)[a]
  ?? a.replace(/[._]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export function Activity({ rows }: { rows: { action: string; entity?: string; at: string }[] }) {
  if (!rows.length) return <p className="text-sm text-muted">No activity yet 🌱</p>;
  return (
    <ol className="relative flex flex-col gap-3 border-l border-line pl-4">
      {rows.map((a, i) => (
        <li key={i} className="relative">
          <span className="absolute -left-[21px] top-1.5 size-2.5 rounded-full bg-brand-500 ring-4 ring-surface" />
          <div className="text-sm">{actionLabel(a.action)}</div>
          <div className="text-xs text-muted">{fmtDateTime(a.at)}</div>
        </li>
      ))}
    </ol>
  );
}

export function MyProfile() {
  const { data, loading, error, reload } = useApi<any>('/auth/me/profile');
  const [f, setF] = useState({ name: '', mobile: '', designation: '' });
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const toast = useToast();
  useEffect(() => { if (data) setF({ name: data.name ?? '', mobile: data.mobile ?? '', designation: data.designation ?? '' }); }, [data]);
  const errs = { name: check.name(f.name), mobile: f.mobile ? check.mobile(f.mobile) : null };
  const pwErr = pw.next && pw.next.length < 8 ? 'At least 8 characters' : pw.again && pw.again !== pw.next ? 'The two passwords differ' : null;
  const save = useAction(async () => { await api('/auth/me/profile', { method: 'PATCH', body: { name: f.name, mobile: f.mobile || null, designation: f.designation || null } }); toast('Profile saved ✨'); reload(); });
  const change = useAction(async () => { await api('/auth/me/password', { body: { current: pw.current, next: pw.next } }); setPw({ current: '', next: '', again: '' }); toast('Password changed 🔒'); reload(); });
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote error={error} retry={reload} />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="My profile" sub="Your details, password and recent activity" />
      <div className="relative overflow-hidden rounded-[28px] bg-navy-gradient p-6 text-on-navy shadow-elev-2">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name={data.name} className="size-16 text-xl" />
          <div className="min-w-0">
            <div className="text-xl font-semibold text-white">{data.name}</div>
            <div className="text-sm text-on-navy-soft">{data.designation || 'Add your designation'} · {data.email}</div>
            <div className="mt-2 flex flex-wrap gap-1">{data.roles.map((r: string) => <span key={r} className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-medium text-white">{ROLE_EMOJI[r]} {ROLE_LABEL[r] ?? r}</span>)}
              {data.extra_permissions.includes('campus-key:read') && <span className="rounded-full bg-gold/25 px-2.5 py-0.5 text-xs font-medium text-white">🔐 Key access</span>}</div>
          </div>
          <div className="ml-auto text-right text-xs text-on-navy-soft">Last sign-in<br /><b className="text-white">{data.last_login_at ? fmtDateTime(data.last_login_at) : '—'}</b><br />Member since {fmtDateTime(data.created_at)}</div>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Details 🪪" className="lg:col-span-2">
          <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!errs.name && !errs.mobile) save.run(); }}>
            <Field label="Full name" error={errs.name}>{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
            <Field label="Designation" hint="e.g. Placement officer">{(id) => <Input id={id} value={f.designation} maxLength={80} onChange={(e) => setF({ ...f, designation: e.target.value })} />}</Field>
            <Field label="Mobile" error={errs.mobile}>{(id) => <Input id={id} inputMode="numeric" value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) })} />}</Field>
            <Field label="Email" hint="Ask a super admin to change it">{(id) => <Input id={id} value={data.email} disabled />}</Field>
            <div className="flex items-center gap-3 sm:col-span-2"><Button type="submit" icon="save" busy={save.busy} disabled={!!errs.name || !!errs.mobile}>Save details</Button><ErrorNote error={save.error} /></div>
          </form>
        </Card>
        <Card title="Recent activity 🕒"><div className="max-h-80 overflow-y-auto pr-1"><Activity rows={data.activity} /></div></Card>
        <Card title="Password 🔒" className="lg:col-span-2">
          <form className="grid gap-4 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); if (!pwErr && pw.current && pw.next) change.run(); }}>
            <Field label="Current password">{(id) => <Input id={id} type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />}</Field>
            <Field label="New password" hint="At least 8 characters">{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />}</Field>
            <Field label="New password again" error={pwErr}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} />}</Field>
            <div className="flex items-center gap-3 sm:col-span-3"><Button type="submit" variant="secondary" icon="key" busy={change.busy} disabled={!pw.current || !pw.next || pw.next !== pw.again || !!pwErr}>Change password</Button><ErrorNote error={change.error} /></div>
          </form>
        </Card>
      </div>
    </div>
  );
}
