import { useState } from 'react';
import { api, downloadCsv, useAction, useApi } from '../../../src/lib/api.ts';
import { fmtDateTime, REASON_LABEL, SECTION_SHORT, STAGE_LABEL, STAGE_TONE } from '../../../src/lib/format.ts';
import { Button, Card, Checkbox, cx, DataTable, Dialog, Drawer, ErrorNote, Field, Input, Loading, Notice, PageHeader, StatTile, Tabs, Tag, useToast } from '../../../src/ui/kit.tsx';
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
          <Button variant="secondary" disabled={!d?.rows.length} onClick={() => downloadCsv(`${drive.slug}-${track}-merit`, d.rows.map((r: any) => ({ rank: r.rank, candidate_id: r.candidateCode, name: r.name, college: r.college, department: r.department, language: r.language, total: r.total, percentile: r.percentile, ...Object.fromEntries(sectionIds.map((s) => [s, r.sections[s]?.score ?? ''])), warnings: r.warnings, submitted: REASON_LABEL[r.submitReason], minutes: r.timeTakenMinutes, stage: r.stage })))}>Export merit list</Button>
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
      {paper && <AttemptPaper row={paper} withKey={can('campus-key:read')} onClose={() => setPaper(null)} />}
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

function AttemptPaper({ row, withKey, onClose }: { row: any; withKey: boolean; onClose: () => void }) {
  const { data, error, loading } = useApi<any>(`/campus/attempts/${row.attemptId}/paper`);
  const fmt = (q: any, r: any) => (!r ? '—' : q.type === 'numeric' ? r.value ?? '—' : (r.selected ?? []).join(', ') || '—');
  return (
    <Drawer open onClose={onClose} title={`${row.name} · ${row.candidateCode} · ${row.total}/120`}>
      {loading ? <Loading /> : error ? <ErrorNote error={error} /> : (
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
  const { drive } = useConsole();
  const [track, setTrack] = useState<Track>('technical');
  const res = useApi<any>(drive ? `/campus/drives/${drive.id}/results?track=${track}` : null);
  const runs = useApi<any[]>(drive ? `/campus/drives/${drive.id}/shortlist` : null);
  const [rules, setRules] = useState<{ minTotal: string; topN: string; collegeQuota: string; excludeViolations: boolean; sectionMinimums: Record<string, string> }>({ minTotal: '', topN: '', collegeQuota: '', excludeViolations: true, sectionMinimums: {} });
  const [preview, setPreview] = useState<any>(null);
  const [confirm, setConfirm] = useState<'apply' | 'publish' | null>(null);
  const [single, setSingle] = useState<{ row: any; reason: string } | null>(null);
  const toast = useToast();
  const body = () => ({ track, rules: {
    minTotal: rules.minTotal === '' ? null : Number(rules.minTotal), topN: rules.topN === '' ? null : Number(rules.topN), collegeQuota: rules.collegeQuota === '' ? null : Number(rules.collegeQuota),
    excludeViolations: rules.excludeViolations, sectionMinimums: Object.fromEntries(Object.entries(rules.sectionMinimums).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)])),
  } });
  const doPreview = useAction(async () => setPreview(await api(`/campus/drives/${drive!.id}/shortlist/preview`, { body: body() })));
  const apply = useAction(async () => { await api(`/campus/drives/${drive!.id}/shortlist/apply`, { body: body() }); toast('Shortlist applied. Candidates are not told until you publish.'); setConfirm(null); runs.reload(); res.reload(); });
  const publish = useAction(async () => { const r = await api<any>(`/campus/drives/${drive!.id}/shortlist/publish`, { body: { track } }); toast(`Published; ${r.messages} candidates notified`); setConfirm(null); runs.reload(); });
  const change = useAction(async () => {
    const shortlisted = single!.row.stage !== 'shortlisted';
    await api(`/campus/registrations/${single!.row.registrationId}/shortlist`, { body: { shortlisted, reason: single!.reason } });
    toast(shortlisted ? 'Moved into the shortlist' : 'Moved out of the shortlist'); setSingle(null); res.reload();
  });
  if (!drive) return <Notice>Choose a drive.</Notice>;
  const run = runs.data?.find((r) => r.track === track);
  const published = !!run?.published_at;
  const sectionIds: string[] = res.data?.sections.map((s: any) => s.id) ?? [];
  const list = (rows: any[]) => <ul className="text-sm">{rows.map((r) => <li key={r.registrationId}>#{r.rank} <span className="font-mono">{r.candidateCode}</span> · {r.total}</li>)}</ul>;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Shortlist" sub={run ? `${published ? 'Published' : 'Applied, not published'} ${fmtDateTime(run.published_at ?? run.applied_at)} · ${run.counts.shortlisted} shortlisted` : 'Not applied yet'} />
      <Tabs tabs={TRACK_TABS} value={track} onChange={(t) => { setTrack(t); setPreview(null); }} />
      {published && <Notice tone="blue">This shortlist is published. Change individual candidates below; each change needs a reason and notifies the candidate.</Notice>}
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
          <div className="mt-4 flex gap-2">
            <Button variant="secondary" busy={doPreview.busy} onClick={() => doPreview.run()}>Preview</Button>
            <Button disabled={!preview} onClick={() => setConfirm('apply')}>Apply</Button>
            {run?.applied_at && !published && <Button variant="secondary" onClick={() => setConfirm('publish')}>Publish to candidates</Button>}
          </div>
          <div className="mt-3"><ErrorNote error={doPreview.error ?? publish.error} /></div>
        </Card>
      )}
      {preview && !published && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Result"><div className="text-3xl font-semibold">{preview.shortlisted}<span className="text-base font-normal text-muted"> of {preview.total}</span></div></Card>
          <Card title="Just in">{list(preview.boundary.justIn)}</Card>
          <Card title="Just out">{list(preview.boundary.justOut)}</Card>
          <Card title="By college" pad={false} className="lg:col-span-3">
            <DataTable rows={preview.perCollege} rowKey={(r: any) => r.collegeId} columns={[{ key: 'collegeName', label: 'College' }, { key: 'eligible', label: 'Tested' }, { key: 'shortlisted', label: 'Shortlisted' }]} />
          </Card>
        </div>
      )}
      <Card title="Candidates" pad={false}>
        {res.loading && !res.data ? <Loading /> : (
          <DataTable rows={res.data?.rows ?? []} rowKey={(r: any) => r.attemptId} empty="No results yet" columns={[
            { key: 'rank', label: 'Rank', sort: (r: any) => r.rank }, { key: 'candidateCode', label: 'Candidate', render: (r: any) => <><span className="font-mono">{r.candidateCode}</span> <span className="text-muted">{r.name}</span></> },
            { key: 'college', label: 'College' }, { key: 'total', label: 'Total', sort: (r: any) => r.total },
            { key: 'stage', label: 'Stage', render: (r: any) => <Tag tone={STAGE_TONE[r.stage]}>{STAGE_LABEL[r.stage]}</Tag> },
            { key: 'x', label: '', render: (r: any) => ['tested', 'shortlisted', 'not_shortlisted'].includes(r.stage) && run?.applied_at ? <Button size="sm" variant="ghost" onClick={() => setSingle({ row: r, reason: '' })}>{r.stage === 'shortlisted' ? 'Move out' : 'Move in'}</Button> : null },
          ]} />
        )}
      </Card>
      <Dialog open={!!confirm} onClose={() => setConfirm(null)} title={confirm === 'apply' ? 'Apply the shortlist?' : 'Publish the shortlist?'}
        footer={<Button busy={apply.busy || publish.busy} onClick={() => (confirm === 'apply' ? apply.run() : publish.run())}>{confirm === 'apply' ? 'Apply' : 'Publish'}</Button>}>
        <p className="text-sm">{confirm === 'apply' ? `${preview?.shortlisted ?? 0} candidates move to Shortlisted and the rest to Not shortlisted. Nobody is told yet; you can re-apply until you publish.` : 'Every tested candidate in this track is told the outcome by their chosen channels. After this, change individuals one at a time with a reason.'}</p>
        <ErrorNote error={apply.error ?? publish.error} />
      </Dialog>
      <Dialog open={!!single} onClose={() => setSingle(null)} title={single ? `${single.row.stage === 'shortlisted' ? 'Move out' : 'Move in'}: ${single.row.name}` : ''} footer={<Button busy={change.busy} disabled={(single?.reason.length ?? 0) < 3} onClick={() => change.run()}>Confirm</Button>}>
        {single && <div className="flex flex-col gap-3"><Field label="Reason">{(id) => <Input id={id} value={single.reason} onChange={(e) => setSingle({ ...single, reason: e.target.value })} />}</Field><ErrorNote error={change.error} /></div>}
      </Dialog>
    </div>
  );
}
