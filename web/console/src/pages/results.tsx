import { useState } from 'react';
import { api, useAction, useApi } from '../../../src/lib/api.ts';
import { fmtDateTime, REASON_LABEL, SECTION_SHORT, STAGE_LABEL, STAGE_TONE } from '../../../src/lib/format.ts';
import { Button, Card, Checkbox, cx, DataTable, Dialog, Drawer, Empty, ErrorNote, Field, Input, Loading, Notice, PageHeader, StatTile, Tabs, Tag, useToast, ExportButtons } from '../../../src/ui/kit.tsx';
import { Bars, histData, useConsole } from '../ctx.tsx';

type Track = 'technical' | 'marketing';
const TRACK_TABS = [{ id: 'technical' as const, label: 'Technical' }, { id: 'marketing' as const, label: 'Marketing' }];

export function Results() {
  const { drive, can } = useConsole();
  const [track, setTrack] = useState<Track>('technical');
  const res = useApi<any>(drive ? `/campus/drives/${drive.id}/results?track=${track}` : null);
  const [paper, setPaper] = useState<any>(null);
  const [remark, setRemark] = useState<'confirm' | any | null>(null);
  const doRemark = useAction(async () => setRemark(await api(`/campus/drives/${drive!.id}/remark`, { body: {} })));
  if (!drive) return <Notice>Choose a drive.</Notice>;
  const d = res.data;
  const sectionIds: string[] = d?.sections.map((s: any) => s.id) ?? [];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Results" sub={d?.lastRemark && `Last re-mark ${fmtDateTime(d.lastRemark.at)}: ${d.lastRemark.changed_totals} totals and ${d.lastRemark.changed_ranks} ranks changed`}
        actions={<>
          <ExportButtons name={`${drive.slug}-${track}-merit`} rows={() => d.rows.map((r: any) => ({ rank: r.rank, candidate_id: r.candidateCode, name: r.name, college: r.college, department: r.department, language: r.language, total: r.total, percentile: r.percentile, ...Object.fromEntries(sectionIds.map((s) => [s, r.sections[s]?.score ?? ''])), warnings: r.warnings, submitted: REASON_LABEL[r.submitReason], minutes: r.timeTakenMinutes, stage: r.stage }))} disabled={!d?.rows.length} label="Export merit list" />
          {can('campus-key:read') && can('campus:manage') && <Button variant="secondary" onClick={() => setRemark('confirm')}>Re-mark</Button>}
        </>} />
      <Tabs tabs={TRACK_TABS} value={track} onChange={setTrack} />
      {res.loading && !d ? <Loading /> : res.error ? <ErrorNote error={res.error} retry={res.reload} /> : !d.rows.length ? <Notice tone="grey">No submitted attempts for this track yet.</Notice> : (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <StatTile label="Candidates" value={d.stats.n} /><StatTile label="Mean" value={d.stats.mean} sub="out of 120" /><StatTile label="Median" value={d.stats.median} /><StatTile label="Std. deviation" value={d.stats.sd} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Total score distribution"><Bars label="Number of candidates by total score" data={histData(d.stats.histogram)} /></Card>
            <Card title="Sections" pad={false}>
              <DataTable rows={d.sections} rowKey={(s: any) => s.id} columns={[
                { key: 'id', label: 'Section', render: (s: any) => SECTION_SHORT[s.id] ?? s.id }, { key: 'max', label: 'Max' }, { key: 'mean', label: 'Mean' }, { key: 'median', label: 'Median' },
              ]} />
            </Card>
          </div>
          <Card title="Merit list" pad={false}>
            <DataTable rows={d.rows} rowKey={(r: any) => r.attemptId} onRow={(r) => setPaper(r)} columns={[
              { key: 'rank', label: 'Rank', sort: (r: any) => r.rank },
              { key: 'candidateCode', label: 'Candidate', sort: (r: any) => r.candidateCode, render: (r: any) => <><span className="font-mono">{r.candidateCode}</span><div className="text-xs text-muted">{r.name}</div></> },
              { key: 'college', label: 'College', sort: (r: any) => r.college },
              { key: 'total', label: 'Total', sort: (r: any) => r.total, render: (r: any) => <b>{r.total}</b> },
              ...sectionIds.map((s) => ({ key: s, label: SECTION_SHORT[s] ?? s, sort: (r: any) => r.sections[s]?.score ?? -1, render: (r: any) => r.sections[s] ? <span title={`Section rank ${r.sectionRanks[s]}`}>{r.sections[s].score}</span> : '—' })),
              { key: 'percentile', label: 'Pctl', sort: (r: any) => r.percentile },
              { key: 'warnings', label: 'Flags', render: (r: any) => <div className="flex flex-wrap gap-1">{r.submitReason === 'violations' && <Tag tone={r.violationsCleared ? 'grey' : 'red'}>{r.violationsCleared ? 'Cleared' : 'Auto-submitted'}</Tag>}{r.warnings > 0 && r.submitReason !== 'violations' && <Tag tone="amber">{r.warnings} warnings</Tag>}</div> },
              { key: 'stage', label: 'Stage', render: (r: any) => <Tag tone={STAGE_TONE[r.stage]}>{STAGE_LABEL[r.stage]}</Tag> },
            ]} />
          </Card>
        </>
      )}
      {paper && <AttemptPaper row={paper} withKey={can('campus-key:read')} sections={d?.sections} total={d?.rows.length} onClose={() => setPaper(null)} />}
      <Dialog open={!!remark} onClose={() => setRemark(null)} title="Re-mark every attempt" footer={remark === 'confirm' && <Button busy={doRemark.busy} onClick={() => doRemark.run()}>Re-mark now</Button>}>
        {remark === 'confirm' ? (
          <div className="flex flex-col gap-3 text-sm">
            <p>Marks every submitted attempt in this drive against the current key versions. A published shortlist is not changed; you’ll see who would now cross the cut-off.</p>
            <ErrorNote error={doRemark.error} />
          </div>
        ) : remark && (
          <div className="flex flex-col gap-3 text-sm">
            <p>{remark.attempts} attempts re-marked. {remark.changedTotals} totals and {remark.changedRanks} ranks changed.{remark.wouldCross ? ` ${remark.wouldCross} candidates would now fall on the other side of a published shortlist.` : ''}</p>
            {remark.changes.length > 0 && <ul className="max-h-60 overflow-y-auto font-mono text-xs">{remark.changes.map((c: any) => <li key={c.candidateId}>{c.candidateId}: {c.before.total} (#{c.before.rank}) → {c.after.total} (#{c.after.rank})</li>)}</ul>}
            <Button variant="secondary" onClick={() => { setRemark(null); res.reload(); }}>Done</Button>
          </div>
        )}
      </Dialog>
    </div>
  );
}

function AttemptPaper({ row, withKey, onClose, sections = [], total }: { row: any; withKey: boolean; onClose: () => void; sections?: { id: string; max: number }[]; total?: number }) {
  const { data, error, loading } = useApi<any>(row.attemptId ? `/campus/attempts/${row.attemptId}/paper` : null);
  const fmt = (q: any, r: any) => (!r ? '—' : q.type === 'numeric' ? r.value ?? '—' : (r.selected ?? []).join(', ') || '—');
  const outcomes = (data?.questions ?? []).reduce((a: Record<string, number>, q: any) => ({ ...a, [q.outcome ?? 'unanswered']: (a[q.outcome ?? 'unanswered'] ?? 0) + 1 }), {});
  return (
    <Drawer open onClose={onClose} title={`${row.name} · ${row.candidateCode} · ${row.total}/120`}>
      <Card title="Performance 📊" className="mb-3">
        <div className="mb-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-sunken p-2"><div className="text-xl font-semibold">{row.total}</div><div className="text-xs text-muted">of 120</div></div>
          <div className="rounded-xl bg-sunken p-2"><div className="text-xl font-semibold">#{row.rank}</div><div className="text-xs text-muted">{total ? `of ${total}` : 'rank'}</div></div>
          <div className="rounded-xl bg-sunken p-2"><div className="text-xl font-semibold">{total && total > 1 ? Math.round(((total - row.rank) / (total - 1)) * 100) : 100}</div><div className="text-xs text-muted">percentile</div></div>
        </div>
        <div className="flex flex-col gap-2">
          {(sections.length ? sections.filter((s) => row.sections?.[s.id]) : Object.keys(row.sections ?? {}).map((id) => ({ id, max: row.sections[id].max }))).map((s) => {
            const v = row.sections?.[s.id]?.score ?? 0; const pct = s.max ? Math.max(0, Math.min(100, (v / s.max) * 100)) : 0;
            return (
              <div key={s.id}>
                <div className="flex justify-between text-sm"><span>{SECTION_SHORT[s.id] ?? s.id}</span><span><b>{v}</b><span className="text-muted">/{s.max}</span></span></div>
                <div className="mt-1 h-2 rounded-full bg-sunken"><div className={cx('h-full rounded-full', pct < 30 ? 'bg-status-amber' : 'bg-brand-500')} style={{ width: `${pct}%` }} /></div>
              </div>
            );
          })}
        </div>
        {data && <p className="mt-3 text-xs text-muted">✅ {outcomes.correct ?? 0} correct · ❌ {outcomes.incorrect ?? 0} wrong · ⏭️ {(outcomes.unanswered ?? 0) + (outcomes.unattempted ?? 0) + (outcomes.skipped ?? 0)} left</p>}
        {row.submitReason === 'violations' && <p className="mt-2 text-xs text-status-red">⚠️ Auto-submitted for test-rule violations</p>}
      </Card>
      {!row.attemptId ? null : loading ? <Loading /> : error ? <ErrorNote error={error} /> : (
        <div className="flex flex-col gap-3">
          {withKey && <Notice tone="amber">Showing keys: this view is recorded in the audit log.</Notice>}
          {data.questions.map((q: any) => (
            <Card key={q.number}>
              <div className="mb-1 flex flex-wrap gap-2 text-xs text-muted">
                <span className="font-semibold text-ink">Q{q.number}</span><span>{SECTION_SHORT[q.sectionId]}</span><span>{q.type === 'numeric' ? 'NUM' : q.type === 'msq' ? 'MSQ' : 'MCQ'} · {q.marks} marks</span>
                <span>{Math.round((q.timeSpentMs ?? 0) / 1000)} s</span>{q.markedForReview && <Tag tone="violet">Marked</Tag>}
                {q.outcome && <Tag tone={q.outcome === 'correct' ? 'green' : q.outcome === 'incorrect' ? 'red' : 'grey'}>{q.outcome}</Tag>}
              </div>
              <p className="whitespace-pre-wrap text-sm">{q.stem}</p>
              {q.type !== 'numeric' && <ul className="mt-2 text-sm">{q.options.map((o: any, i: number) => <li key={o.label} className={cx('rounded px-2 py-0.5', q.correct?.includes(o.label) && 'bg-status-green-soft', q.response?.selected?.includes(o.label) && !q.correct?.includes(o.label) && withKey && 'bg-status-red-soft')}><b>{'ABCDE'[i]}</b> <span className="text-xs text-faint">({o.label})</span> {o.text}</li>)}</ul>}
              <p className="mt-2 text-sm"><span className="text-muted">Answer (bank labels):</span> <b>{fmt(q, q.response)}</b>{withKey && <> · <span className="text-muted">Key:</span> {q.type === 'numeric' ? `${q.range.min}–${q.range.max}` : q.correct.join(', ')}</>}</p>
            </Card>
          ))}
        </div>
      )}
    </Drawer>
  );
}

// ---------- shortlist ----------
export function Shortlist() {
  const { drive, can } = useConsole();
  const [track, setTrack] = useState<Track>('technical');
  const res = useApi<any>(drive ? `/campus/drives/${drive.id}/results?track=${track}` : null);
  const runs = useApi<any[]>(drive ? `/campus/drives/${drive.id}/shortlist` : null);
  const [rules, setRules] = useState<Rules>(BLANK_RULES);
  const [preview, setPreview] = useState<any>(null);
  const [confirm, setConfirm] = useState<'apply' | 'publish' | null>(null);
  const [single, setSingle] = useState<{ row: any; reason: string } | null>(null);
  const [paper, setPaper] = useState<any>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [view, setView] = useState<string>('all');
  const [q, setQ] = useState('');
  const toast = useToast();
  const body = (r: Rules = rules) => ({ track, rules: {
    minTotal: r.minTotal === '' ? null : Number(r.minTotal), topN: r.topN === '' ? null : Number(r.topN), collegeQuota: r.collegeQuota === '' ? null : Number(r.collegeQuota),
    excludeViolations: r.excludeViolations, sectionMinimums: Object.fromEntries(Object.entries(r.sectionMinimums).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)])),
    includeIds: r.includeIds, excludeIds: r.excludeIds,
  } });
  const doPreview = useAction(async (r: Rules = rules) => { setRules(r); setPreview(await api(`/campus/drives/${drive!.id}/shortlist/preview`, { body: body(r) })); });
  const apply = useAction(async () => { await api(`/campus/drives/${drive!.id}/shortlist/apply`, { body: body() }); toast('Shortlist applied ✅ Candidates are not told until you publish.'); setConfirm(null); runs.reload(); res.reload(); });
  const publish = useAction(async () => { const r = await api<any>(`/campus/drives/${drive!.id}/shortlist/publish`, { body: { track } }); toast(`Published 📣 ${r.messages} candidates notified`); setConfirm(null); runs.reload(); });
  const change = useAction(async () => {
    const shortlisted = single!.row.stage !== 'shortlisted';
    await api(`/campus/registrations/${single!.row.registrationId}/shortlist`, { body: { shortlisted, reason: single!.reason } });
    toast(shortlisted ? 'Moved into the shortlist' : 'Moved out of the shortlist'); setSingle(null); res.reload();
  });
  if (!drive) return <Notice>Choose a drive.</Notice>;
  const run = runs.data?.find((r) => r.track === track);
  const published = !!run?.published_at;
  const d = res.data;
  const rows: any[] = d?.rows ?? [];
  const sections: { id: string; max: number }[] = d?.sections ?? [];
  const sectionIds = sections.map((s) => s.id);
  const n = rows.length;
  const tierOf = (r: any) => TIERS.find((t) => t.min <= (n <= 1 ? 1 : (n - r.rank) / (n - 1)))!;
  const gapOf = (r: any) => sections.filter((s) => s.max && r.sections[s.id] && r.sections[s.id].score < s.max * 0.3).map((s) => SECTION_SHORT[s.id] ?? s.id);
  const flagged = (r: any) => r.submitReason === 'violations' || gapOf(r).length > 0;
  const inSet = new Set<string>(preview?.inIds ?? []);
  const shown = rows.filter((r) => {
    if (q && !`${r.candidateCode} ${r.name} ${r.college}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (view === 'all') return true;
    if (view === 'flagged') return flagged(r);
    if (view === 'in') return inSet.has(r.registrationId);
    if (view === 'out') return preview && !inSet.has(r.registrationId);
    return tierOf(r).id === view;
  });
  const count = (id: string) => rows.filter((r) => (id === 'flagged' ? flagged(r) : tierOf(r).id === id)).length;

  // One-click rule sets, worked out from this track's own results.
  const target = (share: number) => String(Math.max(1, Math.ceil(n * share)));
  const colleges = new Set(rows.map((r) => r.collegeId)).size || 1;
  const sectionFloor = (share: number) => Object.fromEntries(sections.filter((s) => s.max).map((s) => [s.id, String(Math.floor(s.max * share))]));
  const PRESETS: { emoji: string; label: string; hint: string; rules: Rules }[] = [
    { emoji: '✨', label: 'Recommended', hint: 'Top quarter, at least 30% in every section, no violations', rules: { ...BLANK_RULES, topN: target(0.25), sectionMinimums: sectionFloor(0.3) } },
    { emoji: '🏆', label: 'Top 10%', hint: `The best ${target(0.1)}`, rules: { ...BLANK_RULES, topN: target(0.1) } },
    { emoji: '🎯', label: 'Top 25%', hint: `The best ${target(0.25)}`, rules: { ...BLANK_RULES, topN: target(0.25) } },
    { emoji: '📈', label: 'Above average', hint: `Total at least ${Math.ceil(d?.stats.mean ?? 0)}`, rules: { ...BLANK_RULES, minTotal: String(Math.ceil(d?.stats.mean ?? 0)) } },
    { emoji: '⚖️', label: 'Balanced', hint: 'Above the median and 40% in every section', rules: { ...BLANK_RULES, minTotal: String(d?.stats.median ?? 0), sectionMinimums: sectionFloor(0.4) } },
    { emoji: '🏫', label: 'Fair across colleges', hint: `Top quarter, at most ${Math.ceil(Number(target(0.25)) / colleges)} per college`, rules: { ...BLANK_RULES, topN: target(0.25), collegeQuota: String(Math.ceil(Number(target(0.25)) / colleges)) } },
  ];
  const pick = (kind: 'in' | 'out') => {
    const ids = [...picked];
    const next = { ...rules, includeIds: kind === 'in' ? [...new Set([...rules.includeIds, ...ids])] : rules.includeIds.filter((x) => !ids.includes(x)),
      excludeIds: kind === 'out' ? [...new Set([...rules.excludeIds, ...ids])] : rules.excludeIds.filter((x) => !ids.includes(x)) };
    setPicked(new Set());
    doPreview.run(next);
  };
  const hasRule = rules.minTotal !== '' || rules.topN !== '' || rules.collegeQuota !== '' || Object.values(rules.sectionMinimums).some((v) => v !== '') || rules.includeIds.length > 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Shortlist" sub={run ? `${published ? 'Published' : 'Applied, not published'} ${fmtDateTime(run.published_at ?? run.applied_at)} · ${run.counts.shortlisted} shortlisted` : 'Not applied yet'} />
      <Tabs tabs={TRACK_TABS} value={track} onChange={(t) => { setTrack(t); setPreview(null); setRules(BLANK_RULES); setPicked(new Set()); }} />
      {published && <Notice tone="blue">This shortlist is published. Change individual candidates below; each change needs a reason and notifies the candidate.</Notice>}
      {res.loading && !d ? <Loading /> : !n ? <Empty art="chart" title="No results in this track yet 📝">The shortlist opens once candidates have taken the test.</Empty> : (
        <>
          {!published && (
            <Card title="Smart shortlist ✨" actions={<span className="text-xs text-muted">One click sets the rules and previews</span>}>
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
                {PRESETS.map((p) => (
                  <button key={p.label} type="button" onClick={() => doPreview.run(p.rules)}
                    className="group flex items-start gap-3 rounded-2xl border border-line bg-surface p-3 text-left transition-all hover:-translate-y-0.5 hover:border-brand-400 hover:shadow-elev-2">
                    <span className="text-2xl transition-transform group-hover:scale-110" aria-hidden>{p.emoji}</span>
                    <span><span className="block font-medium">{p.label}</span><span className="text-xs text-muted">{p.hint}</span></span>
                  </button>
                ))}
              </div>
            </Card>
          )}
          {!published && (
            <Card title="Rules">
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Minimum total" hint="Out of 120">{(id) => <Input id={id} type="number" value={rules.minTotal} onChange={(e) => setRules({ ...rules, minTotal: e.target.value })} />}</Field>
                <Field label="Top N" hint="Ties at the boundary are all included">{(id) => <Input id={id} type="number" value={rules.topN} onChange={(e) => setRules({ ...rules, topN: e.target.value })} />}</Field>
                <Field label="Per-college quota">{(id) => <Input id={id} type="number" value={rules.collegeQuota} onChange={(e) => setRules({ ...rules, collegeQuota: e.target.value })} />}</Field>
                {sectionIds.map((s) => (
                  <Field key={s} label={`Minimum: ${SECTION_SHORT[s] ?? s}`}>{(id) => <Input id={id} type="number" value={rules.sectionMinimums[s] ?? ''} onChange={(e) => setRules({ ...rules, sectionMinimums: { ...rules.sectionMinimums, [s]: e.target.value } })} />}</Field>
                ))}
                <div className="flex items-end sm:col-span-3"><Checkbox label="Leave out attempts auto-submitted for violations (unless cleared)" checked={rules.excludeViolations} onChange={(e) => setRules({ ...rules, excludeViolations: e.target.checked })} /></div>
              </div>
              {(rules.includeIds.length > 0 || rules.excludeIds.length > 0) && (
                <p className="mt-3 text-sm text-ink-soft">Picked by hand: <b>{rules.includeIds.length}</b> always in, <b>{rules.excludeIds.length}</b> always out. <button type="button" className="text-brand-700 underline" onClick={() => doPreview.run({ ...rules, includeIds: [], excludeIds: [] })}>Clear picks</button></p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="secondary" icon="visibility" busy={doPreview.busy} disabled={!hasRule} onClick={() => doPreview.run()}>Preview</Button>
                <Button icon="check" disabled={!preview} onClick={() => setConfirm('apply')}>Apply</Button>
                <Button variant="ghost" icon="restart_alt" onClick={() => { setRules(BLANK_RULES); setPreview(null); }}>Reset</Button>
                {run?.applied_at && !published && <Button variant="secondary" icon="campaign" onClick={() => setConfirm('publish')}>Publish to candidates</Button>}
              </div>
              {!hasRule && <p className="mt-2 text-xs text-muted">Set a rule or choose a smart preset to preview.</p>}
              <div className="mt-3"><ErrorNote error={doPreview.error ?? publish.error} /></div>
            </Card>
          )}
          {preview && !published && (
            <div className="grid gap-4 lg:grid-cols-4">
              <StatTile label="Would be shortlisted" value={preview.shortlisted} sub={`of ${preview.total} tested · ${Math.round((preview.shortlisted / Math.max(1, preview.total)) * 100)}%`} />
              <Card title="Just in ⬆️" className="lg:col-span-1">{boundary(preview.boundary.justIn, setPaper, rows)}</Card>
              <Card title="Just out ⬇️" className="lg:col-span-1">{boundary(preview.boundary.justOut, setPaper, rows)}</Card>
              <Card title="By college 🏫" pad={false}>
                <DataTable rows={preview.perCollege} rowKey={(r: any) => r.collegeId} columns={[{ key: 'collegeName', label: 'College' }, { key: 'shortlisted', label: 'In', render: (r: any) => `${r.shortlisted}/${r.eligible}` }]} />
              </Card>
            </div>
          )}
          <Card title="Candidates" pad={false} actions={!published && picked.size > 0 ? (
            <div className="flex gap-2"><Button size="sm" icon="add" onClick={() => pick('in')}>Always in ({picked.size})</Button><Button size="sm" variant="secondary" icon="close" onClick={() => pick('out')}>Always out ({picked.size})</Button></div>
          ) : undefined}>
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
              {[{ id: 'all', label: `All ${n}` }, ...TIERS.map((t) => ({ id: t.id, label: `${t.emoji} ${t.label} ${count(t.id)}` })), { id: 'flagged', label: `⚠️ Needs a look ${count('flagged')}` },
                ...(preview ? [{ id: 'in', label: `✅ In ${preview.shortlisted}` }, { id: 'out', label: `⛔ Out ${preview.total - preview.shortlisted}` }] : [])].map((c) => (
                <button key={c.id} type="button" onClick={() => setView(c.id)}
                  className={cx('rounded-full border px-3 py-1 text-xs font-medium transition-colors', view === c.id ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-surface text-ink-soft hover:bg-sunken')}>{c.label}</button>
              ))}
              <Input aria-label="Search candidates" placeholder="Search name, ID or college" className="ml-auto w-60" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <DataTable rows={shown} rowKey={(r: any) => r.registrationId} onRow={(r) => setPaper(r)} empty="Nobody matches this filter"
              selected={published ? undefined : picked} onSelect={published ? undefined : setPicked}
              columns={[
                { key: 'rank', label: 'Rank', sort: (r: any) => r.rank },
                { key: 'candidateCode', label: 'Candidate', render: (r: any) => <div><div><span className="font-mono">{r.candidateCode}</span> {r.name}</div><div className="text-xs text-muted">{r.college}</div></div> },
                { key: 'tier', label: 'Tier', sort: (r: any) => r.rank, render: (r: any) => { const t = tierOf(r); return <Tag tone={t.tone}>{t.emoji} {t.label}</Tag>; } },
                { key: 'total', label: 'Total', sort: (r: any) => r.total, render: (r: any) => (
                  <div className="w-28"><div className="flex justify-between text-sm"><b>{r.total}</b><span className="text-xs text-muted">/120</span></div><div className="mt-1 h-1.5 rounded-full bg-sunken"><div className="h-full rounded-full bg-brand-500" style={{ width: `${(r.total / 120) * 100}%` }} /></div></div>
                ) },
                { key: 'flags', label: 'Notes', render: (r: any) => (
                  <div className="flex flex-wrap gap-1">
                    {r.submitReason === 'violations' && <Tag tone="red">Auto-submitted</Tag>}
                    {gapOf(r).map((g) => <Tag key={g} tone="amber">Low {g}</Tag>)}
                    {rules.includeIds.includes(r.registrationId) && <Tag tone="violet">Picked in</Tag>}
                    {rules.excludeIds.includes(r.registrationId) && <Tag tone="grey">Picked out</Tag>}
                  </div>
                ) },
                ...(preview ? [{ key: 'preview', label: 'Preview', render: (r: any) => (inSet.has(r.registrationId) ? <Tag tone="green">✅ In</Tag> : <span className="text-xs text-muted">⛔ {reasonText(preview.reasons[r.registrationId])}</span>) }] : []),
                { key: 'stage', label: 'Stage', render: (r: any) => <Tag tone={STAGE_TONE[r.stage]}>{STAGE_LABEL[r.stage]}</Tag> },
                { key: 'x', label: '', render: (r: any) => ['tested', 'shortlisted', 'not_shortlisted'].includes(r.stage) && run?.applied_at ? <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setSingle({ row: r, reason: '' }); }}>{r.stage === 'shortlisted' ? 'Move out' : 'Move in'}</Button> : null },
              ]} />
            <p className="border-t border-line px-4 py-2 text-xs text-muted">Click a candidate to see their performance and paper. Tick candidates to keep them in or out whatever the rules say.</p>
          </Card>
        </>
      )}
      {paper && <AttemptPaper row={paper} withKey={can('campus-key:read')} sections={sections} total={n} onClose={() => setPaper(null)} />}
      <Dialog open={!!confirm} onClose={() => setConfirm(null)} title={confirm === 'apply' ? 'Apply the shortlist?' : 'Publish the shortlist?'}
        footer={<Button busy={apply.busy || publish.busy} onClick={() => (confirm === 'apply' ? apply.run() : publish.run())}>{confirm === 'apply' ? 'Apply' : 'Publish'}</Button>}>
        <p className="text-sm">{confirm === 'apply' ? `${preview?.shortlisted ?? 0} candidates move to Shortlisted and the rest to Not shortlisted. Nobody is told yet; you can re-apply until you publish.` : 'Every tested candidate in this track is told the outcome by their chosen channels. This can’t be undone.'}</p>
        <ErrorNote error={apply.error ?? publish.error} />
      </Dialog>
      <Dialog open={!!single} onClose={() => setSingle(null)} title={single ? `${single.row.stage === 'shortlisted' ? 'Move out' : 'Move in'}: ${single.row.name}` : ''} footer={<Button busy={change.busy} disabled={(single?.reason.length ?? 0) < 3} onClick={() => change.run()}>Save</Button>}>
        {single && <div className="flex flex-col gap-3"><Field label="Reason">{(id) => <Input id={id} value={single.reason} autoFocus onChange={(e) => setSingle({ ...single, reason: e.target.value })} />}</Field><ErrorNote error={change.error} /></div>}
      </Dialog>
    </div>
  );
}

/** Server reasons name sections by id ("prog_java below 6"); show the short name. */
const reasonText = (x?: string) => (x ?? 'Out').replace(/^(\w+) below/, (m, id) => (SECTION_SHORT[id] ? `${SECTION_SHORT[id]} below` : m));
type Rules = { minTotal: string; topN: string; collegeQuota: string; excludeViolations: boolean; sectionMinimums: Record<string, string>; includeIds: string[]; excludeIds: string[] };
const BLANK_RULES: Rules = { minTotal: '', topN: '', collegeQuota: '', excludeViolations: true, sectionMinimums: {}, includeIds: [], excludeIds: [] };
/** Where a candidate sits in the track, by rank: the top tenth, the next fifth, the middle and the rest. */
const TIERS = [
  { id: 'star', label: 'Star', emoji: '⭐', tone: 'amber' as const, min: 0.9 },
  { id: 'strong', label: 'Strong', emoji: '💪', tone: 'green' as const, min: 0.7 },
  { id: 'promising', label: 'Promising', emoji: '🌱', tone: 'blue' as const, min: 0.4 },
  { id: 'developing', label: 'Developing', emoji: '🧩', tone: 'grey' as const, min: -1 },
];
const boundary = (list: any[], open: (r: any) => void, rows: any[]) => !list.length ? <p className="text-sm text-muted">Nobody</p> : (
  <ul className="flex flex-col gap-1 text-sm">
    {list.map((r) => (
      <li key={r.registrationId}><button type="button" className="w-full rounded-lg px-2 py-1 text-left hover:bg-sunken" onClick={() => open(rows.find((x) => x.registrationId === r.registrationId) ?? r)}>
        #{r.rank} <span className="font-mono">{r.candidateCode}</span> · <b>{r.total}</b>
      </button></li>
    ))}
  </ul>
);
