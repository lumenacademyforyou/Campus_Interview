import type { Response } from 'express';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Tx } from './db.ts';
import { config } from './config.ts';
import { sign } from './security.ts';
import { badRequest } from './http.ts';
import type { Stage } from '../../shared/types.ts';

export async function audit(t: Tx, actorId: string | null | undefined, action: string, entity: string, entityId: string | null, detail: Record<string, unknown> = {}) {
  await t.q('INSERT INTO audit_log (actor_id, action, entity, entity_id, detail) VALUES ($1, $2, $3, $4, $5)', [actorId ?? null, action, entity, entityId, detail]);
}

/** Moves a registration to a new stage and appends the history row (§5). */
export async function setStage(t: Tx, registrationId: string, to: Stage, byUserId: string | null | undefined, reason?: string) {
  const reg = await t.one<{ stage: Stage }>('SELECT stage FROM campus_registrations WHERE id = $1 FOR UPDATE', [registrationId]);
  if (!reg || reg.stage === to) return;
  await t.q('UPDATE campus_registrations SET stage = $2, updated_at = now() WHERE id = $1', [registrationId, to]);
  await t.q('INSERT INTO campus_stage_history (registration_id, from_stage, to_stage, by_user_id, reason) VALUES ($1, $2, $3, $4, $5)', [registrationId, reg.stage, to, byUserId ?? null, reason ?? null]);
}

/** Next number in a series, locked by the row (numberingRepository). */
export async function nextSerial(t: Tx, series: string, key = ''): Promise<number> {
  const row = await t.one<{ last: number }>(
    `INSERT INTO numbering (series, key, last) VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, series, key) DO UPDATE SET last = numbering.last + 1 RETURNING last`,
    [series, key],
  );
  return row!.last;
}

// ---------- documents: stored on disk, served through signed short-lived links ----------

export interface Upload { filename: string; mime: string; dataBase64: string }
const LIMITS: Record<string, { mimes: string[]; max: number }> = {
  resume: { mimes: ['application/pdf'], max: 2 * 1024 * 1024 },
  photo: { mimes: ['image/jpeg', 'image/png'], max: 500 * 1024 },
  logo: { mimes: ['image/jpeg', 'image/png'], max: 1024 * 1024 },
  signature: { mimes: ['image/jpeg', 'image/png'], max: 500 * 1024 },
};

export async function saveDocument(t: Tx, kind: keyof typeof LIMITS, up: Upload): Promise<string> {
  const rule = LIMITS[kind];
  if (!rule.mimes.includes(up.mime)) throw badRequest('bad_file_type', `${kind} must be ${rule.mimes.join(' or ')}`);
  const bytes = Buffer.from(up.dataBase64, 'base64');
  if (bytes.length > rule.max) throw badRequest('file_too_large', `${kind} must be at most ${Math.round(rule.max / 1024)} KB`);
  const key = `${t.tenantId}/${randomUUID()}`;
  mkdirSync(join(config.uploadsDir, t.tenantId), { recursive: true });
  writeFileSync(join(config.uploadsDir, key), bytes);
  const row = await t.one('INSERT INTO documents (kind, filename, mime, size, storage_key) VALUES ($1, $2, $3, $4, $5) RETURNING id', [kind, up.filename.slice(0, 200), up.mime, bytes.length, key]);
  return row.id;
}

export const documentUrl = (tenantId: string, documentId: string | null | undefined, ttl = 600) =>
  documentId ? `/api/files/${sign({ k: 'file', tid: tenantId, did: documentId }, ttl)}` : null;

export async function readDocument(t: Tx, id: string): Promise<{ mime: string; filename: string; bytes: Buffer } | null> {
  const d = await t.one('SELECT mime, filename, storage_key FROM documents WHERE id = $1', [id]);
  if (!d) return null;
  try {
    return { mime: d.mime, filename: d.filename, bytes: readFileSync(join(config.uploadsDir, d.storage_key)) };
  } catch {
    return null;
  }
}

// ---------- live events (SSE) ----------

const listeners = new Map<string, Set<Response>>();
export function subscribe(tenantId: string, res: Response) {
  const set = listeners.get(tenantId) ?? new Set();
  set.add(res);
  listeners.set(tenantId, set);
  res.on('close', () => set.delete(res));
}
export function publish(tenantId: string, event: string, data: Record<string, unknown>) {
  for (const res of listeners.get(tenantId) ?? []) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export const normaliseName = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
export const toCsv = (rows: Record<string, unknown>[]) => {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => {
    const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
};

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, newlines in quotes). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== '')) rows.push(row);
  const [head, ...body] = rows;
  if (!head) return [];
  const keys = head.map((h) => h.trim());
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}
