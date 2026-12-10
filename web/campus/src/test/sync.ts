import { api, ApiError, type SessionKey } from '../../../src/lib/api.ts';
import type { LocalCopy, SaveItem } from './attemptModel.ts';
import type { GuardEvent } from './proctorGuard.ts';

export interface Ack { savedSeq: number; serverTime: number; deadlineAt: number; status: string; warnings: { used: number; max: number } }
export type Closed = 'superseded' | 'closed' | 'auth';

const storeKey = (attemptId: string) => `campus-outbox:${attemptId}`;
export function readLocal(attemptId: string): LocalCopy | null {
  try {
    return JSON.parse(localStorage.getItem(storeKey(attemptId)) ?? 'null');
  } catch {
    return null;
  }
}
export const clearLocal = (attemptId: string) => localStorage.removeItem(storeKey(attemptId));

/**
 * Sends answers and proctoring events. Answers are batched (800 ms) and kept in localStorage until the server
 * acknowledges their seq, so a dropped connection or a reload loses nothing (§7.6).
 */
export class SyncEngine {
  private items: SaveItem[] = [];
  private events: GuardEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private beat: ReturnType<typeof setInterval>;
  private inFlight = false;
  private failures = 0;
  private stopped = false;
  online = true;

  constructor(
    private attemptId: string,
    private clientId: string,
    private key: SessionKey,
    private cb: { onAck: (a: Ack) => void; onWarnings: (w: { used: number; max: number }, status: string) => void; onClosed: (why: Closed, message: string) => void; onNet: (online: boolean, pending: number) => void },
  ) {
    this.beat = setInterval(() => this.flush(true), 30_000);
  }

  /** Called with the reducer's current pending set and seq after every change. */
  setPending(items: SaveItem[], local: LocalCopy) {
    this.items = items;
    try {
      localStorage.setItem(storeKey(this.attemptId), JSON.stringify(local));
    } catch {
      /* storage full: the server copy still counts */
    }
    this.schedule(800);
  }

  addEvent(e: GuardEvent) {
    this.events.push(e);
    this.schedule(200);
  }

  private schedule(ms: number) {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), ms);
  }

  async flush(heartbeat = false): Promise<boolean> {
    if (this.stopped || this.inFlight) return false;
    if (!heartbeat && !this.items.length && !this.events.length) return true;
    this.inFlight = true;
    const headers = { 'X-Client-Id': this.clientId };
    try {
      if (this.events.length) {
        const batch = this.events.splice(0, 50);
        try {
          const r = await api<{ warnings: { used: number; max: number }; status: string }>(`/campus/attempts/${this.attemptId}/events`, { method: 'POST', body: { events: batch }, key: this.key, headers });
          this.cb.onWarnings(r.warnings, r.status);
          if (r.status === 'submitted') return this.close('closed', 'Your test has been submitted.');
        } catch (e) {
          this.events.unshift(...batch);
          throw e;
        }
      }
      const items = this.items.slice(0, 100);
      if (items.length || heartbeat) {
        const ack = await api<Ack>(`/campus/attempts/${this.attemptId}/answers`, { method: 'PUT', body: { answers: items }, key: this.key, headers });
        this.cb.onAck(ack);
      }
      this.failures = 0;
      this.setOnline(true);
      return true;
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === 'superseded_client') return this.close('superseded', e.message);
        if (e.code === 'attempt_closed') return this.close('closed', e.message);
        if (e.status === 401 || e.status === 404) return this.close('auth', e.message);
      }
      this.failures++;
      this.setOnline(false);
      this.schedule(Math.min(30_000, 1000 * 2 ** Math.min(this.failures, 5)));
      return false;
    } finally {
      this.inFlight = false;
      if (!this.stopped && (this.items.length > 0 || this.events.length > 0) && this.failures === 0) this.schedule(800);
    }
  }

  private setOnline(on: boolean) {
    this.online = on;
    this.cb.onNet(on, this.items.length);
  }

  private close(why: Closed, msg: string) {
    this.stop();
    this.cb.onClosed(why, msg);
    return false;
  }

  /** Tries hard to get everything to the server before submitting. */
  async drain(tries = 3) {
    for (let i = 0; i < tries; i++) {
      while (this.inFlight) await new Promise((r) => setTimeout(r, 100));
      if (await this.flush(true)) return true;
      await new Promise((r) => setTimeout(r, 1000));
    }
    return false;
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    clearInterval(this.beat);
  }
}
