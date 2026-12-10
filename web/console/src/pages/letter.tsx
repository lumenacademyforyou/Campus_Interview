import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, openFile, useAction } from '../../../src/lib/api.ts';
import { Button, cx, ErrorNote, Icon, IconButton, Select, useToast } from '../../../src/ui/kit.tsx';
import { DEFAULT_LETTER, fillLetter, LETTER_FIELDS, letterVars, parseLetter, type Block, type Span } from '../../../../shared/letter.ts';

const SNIPPETS: { label: string; icon: string; text: string }[] = [
  { label: 'Letterhead', icon: 'badge', text: '\\letterhead\n' },
  { label: 'Heading', icon: 'title', text: '# Heading\n' },
  { label: 'Subheading', icon: 'title', text: '## Subheading\n' },
  { label: 'Bold', icon: 'format_bold', text: '**bold text**' },
  { label: 'Bullet', icon: 'format_list_bulleted', text: '- Item\n' },
  { label: 'Rule', icon: 'horizontal_rule', text: '---\n' },
  { label: 'CTC table', icon: 'table', text: '\\ctctable\n' },
  { label: 'Signature', icon: 'signature', text: '\\signature\n' },
  { label: 'Right', icon: 'format_align_right', text: '\\right ' },
  { label: 'Space', icon: 'expand_more', text: '\\vspace\n' },
];

const Spans = ({ s }: { s: Span[] }) => <>{s.map((x, i) => (x.bold ? <b key={i}>{x.text}</b> : x.italic ? <i key={i}>{x.text}</i> : <span key={i}>{x.text}</span>))}</>;

/** One A4 page drawn from the same blocks the server turns into the PDF. */
function Paper({ blocks, snap }: { blocks: Block[]; snap: any }) {
  const inr = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
  return (
    <div className="mx-auto aspect-[210/297] w-full max-w-[620px] overflow-hidden rounded-md bg-white px-[8%] py-[7%] text-[11px] leading-relaxed text-[#14213d] shadow-elev-3 [font-family:Helvetica,Arial,sans-serif]">
      {blocks.map((b, i) => {
        switch (b.kind) {
          case 'letterhead': return (
            <div key={i} className="-mx-[11.5%] -mt-[10%] mb-5 border-t-[5px] border-[#f9a91b] px-[11.5%] pt-[6%]">
              <div className="text-[18px] font-bold text-[#0f2e5c]">{snap.company}</div>
              <div className="text-[9px] text-[#5b6b84]">Offer {snap.number}</div>
              <div className="mt-2 h-px bg-[#dbe3ef]" />
            </div>
          );
          case 'h1': return <h1 key={i} className="mt-3 mb-1 text-[16px] font-bold text-[#1554c9]"><Spans s={b.spans} /></h1>;
          case 'h2': return <h2 key={i} className="mt-3 mb-0.5 text-[12.5px] font-bold text-[#0f2e5c]"><Spans s={b.spans} /></h2>;
          case 'p': return <p key={i} className="mb-2.5"><Spans s={b.spans} /></p>;
          case 'li': return <div key={i} className="mb-0.5 flex gap-2 pl-2"><span>•</span><span><Spans s={b.spans} /></span></div>;
          case 'right': return <p key={i} className="mb-2 text-right"><Spans s={b.spans} /></p>;
          case 'center': return <p key={i} className="mb-2 text-center"><Spans s={b.spans} /></p>;
          case 'hr': return <hr key={i} className="my-3 border-[#dbe3ef]" />;
          case 'space': return <div key={i} className="h-4" />;
          case 'ctc': return (
            <table key={i} className="mb-3 w-full">
              <tbody>
                {snap.breakup.map((x: any) => <tr key={x.component}><td className="py-0.5 pl-3">{x.component}</td><td className="pr-3 text-right">{inr(x.annualPaise)}</td></tr>)}
                <tr className="bg-[#eef4fd] font-bold"><td className="py-1 pl-3">Total annual CTC</td><td className="pr-3 text-right">{inr(snap.ctcAnnualPaise)}</td></tr>
              </tbody>
            </table>
          );
          case 'signature': return (
            <div key={i} className="mt-2">
              <div className="mb-1 font-[cursive] text-[18px] text-[#0f2e5c]/70">{snap.signatoryName}</div>
              <div className="font-bold">{snap.signatoryName}</div>
              {snap.signatoryTitle && <div className="text-[10px] text-[#5b6b84]">{snap.signatoryTitle}</div>}
            </div>
          );
        }
      })}
    </div>
  );
}

/**
 * The offer-letter studio: source on the left, the letter for a real or sample candidate on the right,
 * updated as you type. Saving stores the source on the template; every offer issued from it afterwards
 * is laid out this way.
 */
export function LetterStudio({ template, company, candidates, onClose, onSaved }: {
  template: any; company: string; candidates: { id: string; full_name: string; candidate_code: string }[]; onClose: () => void; onSaved: () => void;
}) {
  const [src, setSrc] = useState<string>(template.letterSource ?? DEFAULT_LETTER);
  const [who, setWho] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const toast = useToast();
  const person = candidates.find((c) => c.id === who);
  const snap = useMemo(() => ({
    number: 'CO-00042', version: 1, company, candidateName: person?.full_name ?? 'Asha Raman', candidateCode: person?.candidate_code ?? 'SRM010042', roleTitle: template.roleTitle,
    ctcAnnualPaise: Math.round(Number(template.ctcAnnualRupees) * 100), breakup: (template.ctcBreakup ?? []).map((b: any) => ({ component: b.component, annualPaise: Math.round(Number(b.annualRupees) * 100) })),
    location: template.location, joiningDate: template.joiningDate || null, probationMonths: Number(template.probationMonths), terms: template.terms ?? '',
    deadline: new Date(Date.now() + Number(template.deadlineDays) * 86400_000).toISOString(), signatoryName: template.signatoryName, signatoryTitle: template.signatoryTitle || null, issuedAt: new Date().toISOString(),
  }), [template, company, person]);
  const blocks = useMemo(() => parseLetter(fillLetter(src, letterVars(snap))), [src, snap]);
  const unknown = [...new Set([...src.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).filter((k) => !(k in LETTER_FIELDS)))];

  const insert = (text: string) => {
    const el = area.current!;
    const [a, b] = [el.selectionStart, el.selectionEnd];
    const next = src.slice(0, a) + text + src.slice(b);
    setSrc(next);
    requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = a + text.length; });
  };
  const save = useAction(async () => {
    const { id, driveId, hasSignature, ...rest } = template;
    await api(`/campus/offer-templates/${id}`, { method: 'PATCH', body: {
      ...rest, ctcAnnualRupees: Number(rest.ctcAnnualRupees), probationMonths: Number(rest.probationMonths), deadlineDays: Number(rest.deadlineDays),
      joiningDate: rest.joiningDate ? String(rest.joiningDate).slice(0, 10) : null, signatoryTitle: rest.signatoryTitle || null,
      ctcBreakup: (rest.ctcBreakup ?? []).map((b: any) => ({ component: b.component, annualRupees: Number(b.annualRupees) })), letterSource: src,
    } });
    toast('Letter saved ✅ New offers from this template use it');
    onSaved();
  });
  const lines = src.split('\n').length;

  return createPortal(
    <div className="fixed inset-0 z-50 flex animate-fade-in flex-col bg-canvas" role="dialog" aria-modal aria-label="Offer letter studio">
      <header className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-2.5">
        <IconButton icon="close" label="Close" onClick={onClose} />
        <div className="mr-auto">
          <div className="font-semibold">Offer letter studio ✍️</div>
          <div className="text-xs text-muted">{template.roleTitle} · write on the left, the letter updates on the right</div>
        </div>
        <Select aria-label="Preview for" className="w-60" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">Preview with a sample candidate</option>
          {candidates.map((c) => <option key={c.id} value={c.id}>{c.candidate_code} · {c.full_name}</option>)}
        </Select>
        <Button variant="ghost" icon="restart_alt" onClick={() => setSrc(DEFAULT_LETTER)}>Default</Button>
        <Button variant="secondary" icon="picture_as_pdf" onClick={async () => { await save.run(); openFile(`/campus/offer-templates/${template.id}/preview.pdf`, 'offer-preview.pdf'); }}>Save and open PDF</Button>
        <Button icon="save" busy={save.busy} onClick={() => save.run()}>Save letter</Button>
      </header>
      <ErrorNote error={save.error} />
      <div className="grid min-h-0 flex-1 lg:grid-cols-2">
        <section className="flex min-h-0 flex-col border-r border-line">
          <div className="flex flex-wrap gap-1 border-b border-line bg-surface/70 px-3 py-2">
            {SNIPPETS.map((s) => (
              <button key={s.label} type="button" title={s.label} onClick={() => insert(s.text)} className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-ink-soft hover:bg-sunken">
                <Icon name={s.icon} className="text-base" />{s.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1 border-b border-line px-3 py-2">
            <span className="mr-1 self-center text-xs text-muted">Fields:</span>
            {Object.entries(LETTER_FIELDS).map(([k, label]) => (
              <button key={k} type="button" title={label} onClick={() => insert(`{{${k}}}`)} className="rounded-full bg-brand-50 px-2 py-0.5 font-mono text-[11px] text-brand-700 hover:bg-brand-100">{`{{${k}}}`}</button>
            ))}
          </div>
          <div className="relative flex min-h-0 flex-1 overflow-auto bg-surface font-mono text-[13px] leading-6">
            <div aria-hidden className="sticky left-0 select-none border-r border-line bg-sunken/60 px-2 py-3 text-right text-faint">
              {Array.from({ length: lines }, (_, i) => <div key={i}>{i + 1}</div>)}
            </div>
            <textarea ref={area} aria-label="Letter source" spellCheck={false} value={src} onChange={(e) => setSrc(e.target.value)}
              style={{ height: `${lines * 24 + 24}px` }}
              className="min-h-full flex-1 resize-none whitespace-pre bg-transparent px-3 py-3 text-ink outline-none" />
          </div>
          {unknown.length > 0 && <p className="border-t border-line bg-status-amber-soft px-3 py-2 text-xs text-status-amber">Unknown field{unknown.length > 1 ? 's' : ''}: {unknown.map((u) => `{{${u}}}`).join(', ')}. They will print as written.</p>}
        </section>
        <section className={cx('min-h-0 overflow-auto bg-sunken/50 p-4 sm:p-8')}>
          <Paper blocks={blocks} snap={snap} />
          <p className="mx-auto mt-3 max-w-[620px] text-center text-xs text-muted">The PDF uses the same layout. The signature image and logo appear in the PDF when uploaded.</p>
        </section>
      </div>
    </div>,
    document.body,
  );
}
