import { createHash, createHmac, randomBytes, randomInt, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { config } from './config.ts';

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** Compact HMAC-signed token: base64url(json).base64url(sig). */
export function sign(payload: Record<string, unknown>, ttlSeconds: number): string {
  const body = b64(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds }));
  return `${body}.${b64(createHmac('sha256', config.secret).update(body).digest())}`;
}

export function verify<T = Record<string, any>>(token: string | undefined | null): (T & { exp: number }) | null {
  if (!token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const want = createHmac('sha256', config.secret).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() / 1000 ? p : null;
  } catch {
    return null;
  }
}

export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString('hex')}:${scryptSync(pw, salt, 32).toString('hex')}`;
}

/** Async: scrypt takes ~50 ms of CPU, which the synchronous version would take from every other request. */
export async function checkPassword(pw: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [, salt, hash] = stored.split(':');
  const got = await new Promise<Buffer>((res, rej) => scrypt(pw, Buffer.from(salt, 'hex'), 32, (e, k) => (e ? rej(e) : res(k))));
  return timingSafeEqual(got, Buffer.from(hash, 'hex'));
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** 31 characters with no look-alikes (no I, L, O, 0, 1). */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** The session code is derived from the server secret, so the database holds only its hash and a salt. */
export function sessionCode(sessionId: string, salt: string): string {
  const bytes = createHmac('sha256', config.secret).update(`${sessionId}:${salt}`).digest();
  return Array.from(bytes.subarray(0, 6), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}
export const sessionCodeHash = (sessionId: string, code: string) => sha256(`${sessionId}:${code.trim().toUpperCase()}`);

export const otpCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
export const randomToken = (n = 18) => randomBytes(n).toString('base64url');
