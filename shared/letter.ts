/**
 * Offer letters written as source, in the spirit of Overleaf: the template is plain text with a few
 * commands, `{{fields}}` fill in per candidate, and the same parser drives the live preview in the
 * console and the PDF on the server, so what you see is what is issued.
 *
 *   # Heading            ## Subheading           - bullet item
 *   **bold**  *italic*   ---  (a rule)           blank line = new paragraph
 *   \letterhead          the company name, logo and offer number band
 *   \ctctable            the CTC breakup as a table
 *   \signature           the signature image, name and title
 *   \right text          right-aligned line        \center text   centred line
 *   \vspace              extra space
 */

export const LETTER_FIELDS = {
  candidateName: 'Candidate’s full name',
  candidateCode: 'Candidate ID',
  firstName: 'Candidate’s first name',
  company: 'Company name',
  roleTitle: 'Role',
  ctc: 'Annual CTC, like ₹6,00,000',
  location: 'Work location',
  joiningDate: 'Joining date',
  probationMonths: 'Probation, in months',
  deadline: 'Last day to accept',
  offerNumber: 'Offer number',
  issuedDate: 'Date of issue',
  signatoryName: 'Signatory',
  signatoryTitle: 'Signatory’s title',
  terms: 'Terms from the template',
} as const;
export type LetterVars = Record<keyof typeof LETTER_FIELDS, string>;

export const DEFAULT_LETTER = String.raw`\letterhead

\right {{issuedDate}}

Dear **{{candidateName}}** ({{candidateCode}}),

# Offer of employment

We are delighted to offer you the role of **{{roleTitle}}** at {{company}}, based in {{location}}. We were impressed by your test and interviews, and we look forward to working with you.

## Compensation
Your annual cost to company is **{{ctc}}**, made up as follows:

\ctctable

## Joining
- Joining date: **{{joiningDate}}**
- Probation: {{probationMonths}} months
- Location: {{location}}

{{terms}}

Please accept or decline this offer online by **{{deadline}}**. After that date the offer expires.

\vspace
Warm regards,

\signature`;

export type Span = { text: string; bold?: boolean; italic?: boolean };
export type Block =
  | { kind: 'h1' | 'h2' | 'p' | 'li' | 'right' | 'center'; spans: Span[] }
  | { kind: 'hr' | 'ctc' | 'signature' | 'letterhead' | 'space' };

/** Replaces `{{field}}` with the candidate's value; unknown fields stay visible so a typo is easy to spot. */
export const fillLetter = (src: string, vars: Partial<LetterVars>) =>
  src.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => (k in vars ? String((vars as any)[k] ?? '') : m));

/** `**bold**` and `*italic*` inside a line. */
export function spans(line: string): Span[] {
  const out: Span[] = [];
  const re = /\*\*(.+?)\*\*|\*(.+?)\*/g;
  let at = 0;
  for (let m; (m = re.exec(line)); ) {
    if (m.index > at) out.push({ text: line.slice(at, m.index) });
    out.push(m[1] != null ? { text: m[1], bold: true } : { text: m[2], italic: true });
    at = re.lastIndex;
  }
  if (at < line.length) out.push({ text: line.slice(at) });
  return out;
}

export function parseLetter(src: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) blocks.push({ kind: 'p', spans: spans(para.join(' ')) }); para = []; };
  for (const raw of src.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    const cmd = /^\\(\w+)\s*(.*)$/.exec(line);
    if (!line) { flush(); continue; }
    if (cmd && ['letterhead', 'ctctable', 'signature', 'vspace'].includes(cmd[1])) {
      flush();
      blocks.push({ kind: cmd[1] === 'ctctable' ? 'ctc' : cmd[1] === 'vspace' ? 'space' : (cmd[1] as 'letterhead' | 'signature') });
    } else if (cmd && (cmd[1] === 'right' || cmd[1] === 'center')) { flush(); blocks.push({ kind: cmd[1], spans: spans(cmd[2]) }); }
    else if (line.startsWith('## ')) { flush(); blocks.push({ kind: 'h2', spans: spans(line.slice(3)) }); }
    else if (line.startsWith('# ')) { flush(); blocks.push({ kind: 'h1', spans: spans(line.slice(2)) }); }
    else if (/^[-*] /.test(line)) { flush(); blocks.push({ kind: 'li', spans: spans(line.slice(2)) }); }
    else if (/^-{3,}$/.test(line)) { flush(); blocks.push({ kind: 'hr' }); }
    else para.push(line);
  }
  flush();
  return blocks;
}

const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : 'to be confirmed');

/** The fields for one offer, from its snapshot. */
export function letterVars(s: {
  number: string; company: string; candidateName: string; candidateCode: string; roleTitle: string; ctcAnnualPaise: number; location: string;
  joiningDate: string | null; probationMonths: number; terms: string; deadline: string; signatoryName: string; signatoryTitle: string | null; issuedAt: string;
}): LetterVars {
  return {
    candidateName: s.candidateName, candidateCode: s.candidateCode, firstName: s.candidateName.split(/\s+/)[0] ?? s.candidateName, company: s.company,
    roleTitle: s.roleTitle, ctc: inr(s.ctcAnnualPaise), location: s.location, joiningDate: day(s.joiningDate), probationMonths: String(s.probationMonths),
    deadline: day(s.deadline), offerNumber: s.number, issuedDate: day(s.issuedAt), signatoryName: s.signatoryName, signatoryTitle: s.signatoryTitle ?? '', terms: s.terms,
  };
}
