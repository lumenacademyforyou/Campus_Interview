import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { fmtDate, fmtTime } from '../notify.ts';
import { fillLetter, letterVars, parseLetter, type Span } from '../../../shared/letter.ts';

// The Scored palette (web/src/index.css).
const INK = '#14213d';
const MUTED = '#5b6b84';
const BRAND = '#1554c9';
const NAVY = '#0f2e5c';
const ACCENT = '#f9a91b';
const LINE = '#dbe3ef';

function render(build: (doc: PDFKit.PDFDocument) => void | Promise<void>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    Promise.resolve(build(doc)).then(() => doc.end(), reject);
  });
}

/** Lets other requests run between pages of a long document. */
const breathe = () => new Promise((r) => setImmediate(r));
type Photo = { bytes: Buffer; mime: string } | null;

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
// pdfkit's built-in fonts have no rupee glyph.
const safe = (s: string) => s.replace(/₹/g, 'Rs. ');

export interface AdmitSnapshot {
  serial: number; tenantName: string; drive: string; candidateName: string; candidateCode: string; track: string; language: string | null;
  sessionName: string; windowStart: string; windowEnd: string; reportingAt: string; venue: string | null; instructions: string[];
}

/** `photo` may be a loader, so a whole session's photos are read one page at a time rather than all held in memory. */
type AdmitItem = { snapshot: AdmitSnapshot; verifyUrl: string; photo?: Photo | (() => Promise<Photo>) };
export const admitCardPdf = (snapshot: AdmitSnapshot, verifyUrl: string, photo?: { bytes: Buffer; mime: string } | null) => admitCardPdfMany([{ snapshot, verifyUrl, photo }]);

/** One page per card, for a single candidate or a whole session. */
export async function admitCardPdfMany(items: AdmitItem[]) {
  // A whole session is hundreds of pages, several seconds of work: drawn a few pages at a time, so the server keeps
  // answering candidates meanwhile (one go stalled every request on the process for 3.4 s at 1,000 cards).
  return render(async (doc) => { for (const [k, item] of items.entries()) {
    if (k % 5 === 4) await breathe();
    const { snapshot: s, verifyUrl } = item;
    const photo = typeof item.photo === 'function' ? await item.photo() : item.photo;
    const qr = await QRCode.toBuffer(verifyUrl, { margin: 1, width: 220 });
    if (k > 0) doc.addPage();
    doc.fillColor(BRAND).fontSize(20).text(s.tenantName, { continued: true }).fillColor(INK).text('  Admit card');
    doc.fontSize(11).fillColor(MUTED).text(s.drive).moveDown();
    const top = doc.y;
    if (photo && /jpeg|png/.test(photo.mime)) {
      try { doc.image(photo.bytes, 420, top, { fit: [110, 140] }); } catch { /* unreadable photo: card still prints */ }
    }
    doc.image(qr, 420, top + 150, { width: 110 });
    const row = (k: string, v: string) => doc.fillColor(MUTED).fontSize(9).text(k.toUpperCase()).fillColor(INK).fontSize(13).text(v).moveDown(0.4);
    row('Candidate', s.candidateName);
    row('Candidate ID', s.candidateCode);
    row('Track', `${s.track === 'technical' ? 'Technical' : 'Marketing'}${s.language ? ` (${s.language === 'python' ? 'Python' : 'Java'})` : ''}`);
    row('Session', s.sessionName);
    row('Date', fmtDate(s.windowStart));
    row('Reporting time', fmtTime(s.reportingAt));
    row('Test window', `${fmtTime(s.windowStart)} to ${fmtTime(s.windowEnd)}`);
    row('Venue', s.venue ?? 'To be announced');
    row('Card number', String(s.serial));
    doc.moveDown().fillColor(INK).fontSize(12).text('Instructions', 48);
    doc.fontSize(10).fillColor(INK);
    s.instructions.forEach((i, n) => doc.text(`${n + 1}. ${i}`, { width: 500 }));
    doc.moveDown().fillColor(MUTED).fontSize(8).text(`Scan the QR code at the lab door to verify this card. ${verifyUrl}`, { width: 500 });
  } });
}

export interface OfferSnapshot {
  number: string; version: number; company: string; candidateName: string; candidateCode: string; roleTitle: string;
  ctcAnnualPaise: number; breakup: { component: string; annualPaise: number }[]; location: string; joiningDate: string | null;
  probationMonths: number; terms: string; deadline: string; signatoryName: string; signatoryTitle: string | null; issuedAt: string;
  /** The template's letter source at issue time; absent for the built-in layout. */
  letterSource?: string | null;
}

export function offerPdf(s: OfferSnapshot, logo?: Buffer | null, signature?: Buffer | null) {
  if (s.letterSource) return letterPdf(s, logo, signature);
  return render((doc) => {
    if (logo) try { doc.image(logo, 48, 40, { fit: [120, 48] }); doc.moveDown(3); } catch { /* skip bad logo */ }
    doc.fillColor(BRAND).fontSize(18).text(s.company).fillColor(MUTED).fontSize(9).text(`Offer ${s.number}${s.version > 1 ? ` (version ${s.version})` : ''} · Issued ${fmtDate(s.issuedAt)}`);
    doc.moveDown().fillColor(INK).fontSize(12).text(`Dear ${s.candidateName} (${s.candidateCode}),`).moveDown(0.5);
    doc.fontSize(11).text(`We are pleased to offer you the role of ${s.roleTitle} at ${s.company}, based in ${s.location}.`, { width: 500 });
    doc.moveDown(0.5).text(safe(`Annual cost to company: ${rupees(s.ctcAnnualPaise)}.`));
    if (s.breakup.length) {
      doc.moveDown(0.5).fontSize(10);
      for (const b of s.breakup) doc.text(safe(`${b.component}: ${rupees(b.annualPaise)} per year`), { indent: 16 });
      doc.fontSize(11);
    }
    doc.moveDown(0.5).text(`Joining date: ${s.joiningDate ? fmtDate(s.joiningDate) : 'to be confirmed'}. Probation: ${s.probationMonths} months.`);
    if (s.terms) doc.moveDown(0.5).fontSize(10).text(s.terms, { width: 500 }).fontSize(11);
    doc.moveDown().text(`Please accept or decline this offer online by ${fmtDate(s.deadline)}. After that date the offer expires.`, { width: 500 });
    doc.moveDown(2);
    if (signature) try { doc.image(signature, { fit: [140, 50] }); } catch { /* skip bad signature */ }
    doc.text(s.signatoryName);
    if (s.signatoryTitle) doc.fillColor(MUTED).fontSize(10).text(s.signatoryTitle);
  });
}

/** An offer letter from its source (shared/letter.ts): the same blocks the console previews. */
function letterPdf(s: OfferSnapshot, logo?: Buffer | null, signature?: Buffer | null) {
  const blocks = parseLetter(fillLetter(s.letterSource!, letterVars(s)));
  const W = 499; // A4 width less the margins
  const write = (doc: PDFKit.PDFDocument, sp: Span[], o: PDFKit.Mixins.TextOptions = {}) => {
    sp.forEach((x, i) => doc.font(x.bold ? 'Helvetica-Bold' : x.italic ? 'Helvetica-Oblique' : 'Helvetica').text(safe(x.text), { width: W, ...o, continued: i < sp.length - 1 }));
    if (!sp.length) doc.text('');
    doc.font('Helvetica');
  };
  return render((doc) => {
    doc.fillColor(INK).fontSize(11);
    for (const b of blocks) {
      if (b.kind === 'letterhead') {
        doc.rect(0, 0, doc.page.width, 6).fill(ACCENT);
        if (logo) try { doc.image(logo, 48, 28, { fit: [120, 44] }); } catch { /* skip bad logo */ }
        doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(18).text(safe(s.company), 48, logo ? 78 : 36, { width: W });
        doc.font('Helvetica').fillColor(MUTED).fontSize(9).text(`Offer ${s.number}${s.version > 1 ? ` (version ${s.version})` : ''}`, { width: W });
        doc.moveTo(48, doc.y + 8).lineTo(48 + W, doc.y + 8).strokeColor(LINE).stroke();
        doc.moveDown(1.5).fillColor(INK).fontSize(11);
      } else if (b.kind === 'h1') { doc.moveDown(0.6).fillColor(BRAND).fontSize(16); write(doc, b.spans); doc.fillColor(INK).fontSize(11).moveDown(0.3); }
      else if (b.kind === 'h2') { doc.moveDown(0.5).fillColor(NAVY).fontSize(12.5); write(doc, b.spans); doc.fillColor(INK).fontSize(11).moveDown(0.2); }
      else if (b.kind === 'p') { write(doc, b.spans, { lineGap: 2 }); doc.moveDown(0.6); }
      else if (b.kind === 'li') { doc.text('•  ', 56, doc.y, { continued: true }); write(doc, b.spans, { width: W - 8 }); doc.x = 48; doc.moveDown(0.15); }
      else if (b.kind === 'right') { write(doc, b.spans, { align: 'right' }); doc.moveDown(0.4); }
      else if (b.kind === 'center') { write(doc, b.spans, { align: 'center' }); doc.moveDown(0.4); }
      else if (b.kind === 'hr') { doc.moveTo(48, doc.y + 4).lineTo(48 + W, doc.y + 4).strokeColor(LINE).stroke(); doc.moveDown(0.8); }
      else if (b.kind === 'space') doc.moveDown(1.2);
      else if (b.kind === 'ctc') {
        const rows = [...s.breakup.map((x) => [x.component, rupees(x.annualPaise)]), ['Total annual CTC', rupees(s.ctcAnnualPaise)]];
        doc.moveDown(0.2);
        rows.forEach(([k, v], i) => {
          const y = doc.y, last = i === rows.length - 1;
          if (last) doc.rect(48, y - 3, W, 20).fill('#eef4fd').fillColor(INK);
          doc.font(last ? 'Helvetica-Bold' : 'Helvetica').text(safe(k), 60, y, { width: 300 }).text(safe(v), 360, y, { width: 175, align: 'right' });
          doc.y = y + 20;
        });
        doc.font('Helvetica').x = 48;
        doc.moveDown(0.6);
      } else if (b.kind === 'signature') {
        if (signature) try { doc.image(signature, { fit: [140, 50] }); } catch { /* skip bad signature */ }
        doc.font('Helvetica-Bold').text(safe(s.signatoryName), 48).font('Helvetica');
        if (s.signatoryTitle) doc.fillColor(MUTED).fontSize(10).text(safe(s.signatoryTitle)).fillColor(INK).fontSize(11);
      }
    }
  });
}

export interface DigestVars {
  drive: string; college: string; day?: string; registered: number; eligible: number; tested: number; shortlisted: number; selected: number;
  departments?: { department: string; registered: number; eligible: number; tested: number; shortlisted: number; selected: number }[];
}

/** The TPO's daily digest: the college's funnel for one drive, then the same by department. */
export function tpoDigestPdf(v: DigestVars) {
  return render((doc) => {
    const W = doc.page.width;
    doc.rect(0, 0, W, 96).fill(NAVY);
    doc.rect(0, 96, W, 4).fill(ACCENT);
    doc.fillColor('#ffffff').fontSize(20).text('Scored Campus', 48, 30).fontSize(11).fillColor('#c9d6ee').text(`Daily placement digest${v.day ? ` · ${fmtDate(v.day)}` : ''}`, 48, 58);
    doc.fillColor(INK).fontSize(16).text(v.college, 48, 124).fillColor(MUTED).fontSize(11).text(v.drive).moveDown(1.2);

    const stages: [string, number][] = [['Registered', v.registered], ['Eligible', v.eligible], ['Tested', v.tested], ['Shortlisted', v.shortlisted], ['Selected', v.selected]];
    const max = Math.max(1, v.registered);
    const barX = 160, barW = W - 48 - barX - 90;
    let y = doc.y;
    doc.fillColor(INK).fontSize(12).text('Funnel', 48, y);
    y += 24;
    for (const [label, n] of stages) {
      doc.fillColor(INK).fontSize(10.5).text(label, 48, y + 3, { width: 100 });
      doc.roundedRect(barX, y, barW, 18, 4).fill('#eef3fb');
      if (n > 0) doc.roundedRect(barX, y, Math.max(6, (barW * n) / max), 18, 4).fill(label === 'Selected' ? ACCENT : BRAND);
      const pct = v.registered ? ` (${Math.round((100 * n) / v.registered)}%)` : '';
      doc.fillColor(INK).fontSize(10.5).text(`${n}${label === 'Registered' ? '' : pct}`, barX + barW + 10, y + 3, { width: 80 });
      y += 28;
    }

    const depts = (v.departments ?? []).filter((d) => d.registered > 0);
    if (depts.length) {
      y += 16;
      doc.fillColor(INK).fontSize(12).text('By department', 48, y);
      y += 22;
      const cols = [['Department', 175], ['Registered', 66], ['Eligible', 56], ['Tested', 52], ['Shortlisted', 72], ['Selected', 58]] as const;
      const row = (cells: (string | number)[], bold = false) => {
        if (y > doc.page.height - 80) { doc.addPage(); y = 48; }
        let x = 48;
        cells.forEach((c, i) => {
          doc.fillColor(bold ? MUTED : INK).fontSize(bold ? 8.5 : 10).text(String(c), x, y, { width: cols[i][1] - 6, align: i ? 'right' : 'left', lineBreak: false, ellipsis: true });
          x += cols[i][1];
        });
        y += bold ? 16 : 20;
        doc.moveTo(48, y - 5).lineTo(W - 48, y - 5).lineWidth(0.5).strokeColor(LINE).stroke();
      };
      row(cols.map((c) => c[0]), true);
      for (const d of depts) row([d.department, d.registered, d.eligible, d.tested, d.shortlisted, d.selected]);
    }

    doc.fillColor(MUTED).fontSize(8).text('Counts are candidates who have reached each stage, as of when this digest was made. Sent by Scored Campus; reply to the placement team with questions.', 48, doc.page.height - 96, { width: W - 96, lineBreak: true });
  });
}
