import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z, ZodError, type ZodType } from 'zod';
import { asSystem, withTenant, type Tx } from './db.ts';
import { verify } from './security.ts';
import { permissionsFor } from '../../shared/rbac.ts';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string, public extra?: Record<string, unknown>) {
    super(message ?? code);
  }
}
export const badRequest = (code: string, message?: string, extra?: Record<string, unknown>) => new HttpError(400, code, message, extra);
export const notFound = (what = 'Not found') => new HttpError(404, 'not_found', what);
export const conflict = (code: string, message?: string, extra?: Record<string, unknown>) => new HttpError(409, code, message, extra);
export const forbidden = (message = 'You do not have permission for this') => new HttpError(403, 'forbidden', message);

export interface Principal {
  kind: 'user' | 'test';
  tenantId: string;
  userId?: string;
  name: string;
  roles: string[];
  perms: Set<string>;
  candidateId?: string;
  registrationId?: string;
  sessionId?: string;
}

declare global {
  namespace Express {
    interface Request { p?: Principal }
  }
}


export interface Tenant { id: string; slug: string; name: string; settings: Record<string, any>; features: string[] }
let tenantCache = new Map<string, Tenant>();
export async function loadTenants() {
  const rows = await asSystem((t) => t.q<Tenant>('SELECT id, slug, name, settings, features FROM tenants'));
  tenantCache = new Map(rows.flatMap((r) => [[r.id, r], [`slug:${r.slug}`, r]] as [string, Tenant][]));
}
export const tenantById = (id: string) => tenantCache.get(id);
export function tenantBySlug(slug: string): Tenant {
  const t = tenantCache.get(`slug:${slug}`);
  if (!t) throw notFound('Unknown organisation');
  return t;
}

/** Reads a bearer token (or ?token= for EventSource and file links) and loads the principal. */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const raw = header?.startsWith('Bearer ') ? header.slice(7) : typeof req.query.token === 'string' ? req.query.token : null;
  const tok = verify<{ k: string; tid: string; sub?: string; cid?: string; rid?: string; sid?: string; name?: string }>(raw);
  if (!tok) return next();
  const tenant = tenantById(tok.tid);
  if (!tenant) return next();
  if (tok.k === 'test') {
    req.p = { kind: 'test', tenantId: tok.tid, name: tok.name ?? '', roles: ['candidate'], perms: new Set(['campus-test:attempt']), candidateId: tok.cid, registrationId: tok.rid, sessionId: tok.sid };
    return next();
  }
  if (tok.k !== 'user' || !tok.sub) return next();
  const user = await withTenant(tok.tid, (t) => t.one('SELECT id, name, roles, extra_permissions, active FROM users WHERE id = $1', [tok.sub]));
  if (!user?.active) return next();
  const candidate = user.roles.includes('candidate')
    ? await withTenant(tok.tid, (t) => t.one('SELECT id FROM campus_candidates WHERE user_id = $1', [user.id]))
    : undefined;
  req.p = { kind: 'user', tenantId: tok.tid, userId: user.id, name: user.name, roles: user.roles, perms: new Set(permissionsFor(user.roles, user.extra_permissions)), candidateId: candidate?.id };
  next();
}

export function need(...perms: string[]): RequestHandler<any> {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.p) return next(new HttpError(401, 'unauthenticated', 'Sign in again'));
    const t = tenantById(req.p.tenantId);
    if (!t?.features.includes('campus_recruitment')) return next(new HttpError(404, 'feature_off', 'Campus recruitment is not enabled'));
    if (!perms.every((p) => req.p!.perms.has(p))) return next(forbidden());
    next();
  };
}
export function needAny(...perms: string[]): RequestHandler<any> {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.p) return next(new HttpError(401, 'unauthenticated', 'Sign in again'));
    if (!perms.some((p) => req.p!.perms.has(p))) return next(forbidden());
    next();
  };
}

export const has = (req: Request, perm: string) => !!req.p?.perms.has(perm);
export const tx = <T>(req: Request, fn: (t: Tx) => Promise<T>) => withTenant(req.p!.tenantId, fn);
export const parse = <S extends ZodType>(schema: S, data: unknown): z.output<S> => schema.parse(data);
export const uuid = z.string().uuid();

export function page(req: Request) {
  const limit = Math.min(500, Math.max(1, Number(req.query.limit ?? 100)));
  const offset = Math.max(0, Number(req.query.offset ?? 0));
  return { limit, offset };
}

export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: { code: err.code, message: err.message, ...err.extra } });
  if (err instanceof ZodError) {
    const first = err.issues[0];
    // Our own checks already speak to the person; zod's defaults need the field name for context.
    const own = first.code === 'custom';
    return res.status(400).json({ error: { code: 'validation_failed', message: own ? first.message : `${first.path.join('.') || 'input'}: ${first.message}`, field: first.path.join('.'), issues: err.issues } });
  }
  if (err?.code === '23505') {
    // Name what clashed, so nobody is left with a bare "already exists".
    const what = /email/.test(err.constraint ?? '') ? 'That email is already in use' : /mobile/.test(err.constraint ?? '') ? 'That mobile number is already in use'
      : /code|slug/.test(err.constraint ?? '') ? 'That code is already in use' : 'That already exists';
    return res.status(409).json({ error: { code: 'duplicate', message: what, detail: err.detail } });
  }
  if (err?.code === '23514' || err?.code === '23502' || err?.code === '22P02' || err?.code === '23503') {
    return res.status(400).json({ error: { code: 'invalid', message: String(err.message).replace(/^.*?: /, '') } });
  }
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'too_large', message: 'The upload is too large' } });
  // A cancelled statement (statement_timeout) or a lost connection is the server's fault, and worth a retry.
  if (err?.code === '57014') return res.status(503).json({ error: { code: 'busy', message: 'The server is busy. Try again in a moment.', requestId: (req as any).id } });
  console.error(`[error] ${(req as any).id ?? ''} ${req.method} ${req.path}`, err);
  res.status(500).json({ error: { code: 'internal', message: 'Something went wrong', requestId: (req as any).id } });
}
