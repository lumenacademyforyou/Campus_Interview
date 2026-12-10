import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { fmtDate, fmtTime } from '../notify.ts';

const INK = '#1f2937';
const MUTED = '#6b7280';
const BRAND = '#4338ca';

function render(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc);
    doc.end();
  });
}

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
// pdfkit's built-in fonts have no rupee glyph.
const safe = (s: string) => s.replace(/₹/g, 'Rs. ');

export interface AdmitSnapshot {
  serial: number; tenantName: string; drive: string; candidateName: string; candidateCode: string; track: string; language: string | null;
  sessionName: string; windowStart: string; windowEnd: string; reportingAt: string; venue: string | null; instructions: string[];
}

type AdmitItem = { snapshot: AdmitSnapshot; verifyUrl: string; photo?: { bytes: Buffer; mime: string } | null };
export const admitCardPdf = (snapshot: AdmitSnapshot, verifyUrl: string, photo?: { bytes: Buffer; mime: string } | null) => admitCardPdfMany([{ snapshot, verifyUrl, photo }]);

/** One page per card, for a single candidate or a whole session. */
export async function admitCardPdfMany(items: AdmitItem[]) {
  const qrs = await Promise.all(items.map((i) => QRCode.toBuffer(i.verifyUrl, { margin: 1, width: 220 })));
  return render((doc) => items.forEach(({ snapshot: s, verifyUrl, photo }, k) => {
    if (k > 0) doc.addPage();
    const qr = qrs[k];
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
  }));
}

export interface OfferSnapshot {
  number: string; version: number; company: string; candidateName: string; candidateCode: string; roleTitle: string;
  ctcAnnualPaise: number; breakup: { component: string; annualPaise: number }[]; location: string; joiningDate: string | null;
  probationMonths: number; terms: string; deadline: string; signatoryName: string; signatoryTitle: string | null; issuedAt: string;
}

export function offerPdf(s: OfferSnapshot, logo?: Buffer | null, signature?: Buffer | null) {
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
