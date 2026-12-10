/** The test screen's state, as a pure reducer so it can be unit-tested without a browser. */
export interface CandidateResponse { selected?: string[]; value?: string }
export interface Question {
  id: string; number: number; sectionId: string; type: 'single_correct' | 'msq' | 'numeric' | string; stem: string;
  options: { label: string; text: string }[]; passage: { id: string; title: string | null; body: string } | null; unit: string | null; marks: number;
}
export interface Section { id: string; name: string; questionIds: string[] }
export interface Answer { response: CandidateResponse | null; markedForReview: boolean; timeSpentMs: number; visited: boolean }
export interface SaveItem { seq: number; questionId: string; response: CandidateResponse | null; markedForReview: boolean; timeSpentMs: number }
export interface Payload {
  attemptId: string; clientId: string | null; isPractice: boolean; paperName: string; durationMinutes: number; deadlineAt: number; serverTime: number; status: string;
  warnings: { used: number; max: number }; sections: Section[]; questions: Question[];
  answers: Record<string, { response: CandidateResponse | null; markedForReview: boolean; timeSpentMs: number }>; savedSeq: number;
}
export interface State { questions: Question[]; sections: Section[]; current: number; answers: Record<string, Answer>; seq: number; pending: Record<string, SaveItem> }
export interface LocalCopy { seq: number; pending: Record<string, SaveItem>; current?: number }

export type Action =
  | { type: 'go'; index: number }
  | { type: 'choose'; label: string }
  | { type: 'value'; value: string }
  | { type: 'clear' }
  | { type: 'mark'; on?: boolean }
  | { type: 'tick'; ms: number }
  | { type: 'acked'; savedSeq: number };

export const NUMERIC_INPUT = /^-?\d{0,12}(\.\d{0,6})?$/;

export function emptyResponse(r: CandidateResponse | null | undefined) {
  return !r || ((!r.selected || r.selected.length === 0) && (r.value === undefined || r.value.trim() === '' || r.value.trim() === '-' || r.value.trim() === '.'));
}

/** Builds the state from the server payload, then replays any answers still waiting in this browser's outbox. */
export function init(p: Payload, local?: LocalCopy | null): State {
  const answers: Record<string, Answer> = {};
  for (const q of p.questions) {
    const a = p.answers[q.id];
    answers[q.id] = { response: a?.response ?? null, markedForReview: !!a?.markedForReview, timeSpentMs: a?.timeSpentMs ?? 0, visited: !!a };
  }
  const pending: Record<string, SaveItem> = {};
  let seq = p.savedSeq;
  if (local) {
    for (const it of Object.values(local.pending)) {
      if (it.seq <= p.savedSeq || !answers[it.questionId]) continue;
      pending[it.questionId] = it;
      answers[it.questionId] = { response: it.response, markedForReview: it.markedForReview, timeSpentMs: it.timeSpentMs, visited: true };
    }
    seq = Math.max(seq, local.seq);
  }
  const current = Math.min(Math.max(local?.current ?? 0, 0), Math.max(p.questions.length - 1, 0));
  if (p.questions[current]) answers[p.questions[current].id].visited = true;
  return { questions: p.questions, sections: p.sections, current, answers, seq, pending };
}

function touch(s: State, qid: string, patch: Partial<Answer>): State {
  const a = { ...s.answers[qid], ...patch, visited: true };
  const seq = s.seq + 1;
  return { ...s, seq, answers: { ...s.answers, [qid]: a }, pending: { ...s.pending, [qid]: { seq, questionId: qid, response: a.response, markedForReview: a.markedForReview, timeSpentMs: a.timeSpentMs } } };
}

export function reduce(s: State, act: Action): State {
  const q = s.questions[s.current];
  switch (act.type) {
    case 'go': {
      if (act.index < 0 || act.index >= s.questions.length || act.index === s.current) return s;
      // Leaving a question saves the time spent on it.
      let next = q && s.answers[q.id].timeSpentMs > 0 ? touch(s, q.id, {}) : s;
      const to = s.questions[act.index];
      next = { ...next, current: act.index, answers: { ...next.answers, [to.id]: { ...next.answers[to.id], visited: true } } };
      return next;
    }
    case 'choose': {
      if (!q || !q.options.some((o) => o.label === act.label)) return s;
      const cur = s.answers[q.id].response?.selected ?? [];
      if (q.type === 'msq') {
        const sel = cur.includes(act.label) ? cur.filter((x) => x !== act.label) : [...cur, act.label].sort();
        return touch(s, q.id, { response: sel.length ? { selected: sel } : null });
      }
      if (q.type === 'single_correct') return touch(s, q.id, { response: { selected: [act.label] } });
      return s;
    }
    case 'value': {
      if (!q || q.type !== 'numeric' || !NUMERIC_INPUT.test(act.value)) return s;
      return touch(s, q.id, { response: act.value === '' ? null : { value: act.value } });
    }
    case 'clear':
      return q ? touch(s, q.id, { response: null }) : s;
    case 'mark':
      return q ? touch(s, q.id, { markedForReview: act.on ?? !s.answers[q.id].markedForReview }) : s;
    case 'tick':
      return q ? { ...s, answers: { ...s.answers, [q.id]: { ...s.answers[q.id], timeSpentMs: s.answers[q.id].timeSpentMs + act.ms } } } : s;
    case 'acked': {
      const pending = Object.fromEntries(Object.entries(s.pending).filter(([, it]) => it.seq > act.savedSeq));
      return Object.keys(pending).length === Object.keys(s.pending).length ? s : { ...s, pending };
    }
  }
}

export type QStatus = 'not_visited' | 'not_answered' | 'answered' | 'marked' | 'answered_marked';
export function statusOf(a: Answer | undefined): QStatus {
  if (!a?.visited) return 'not_visited';
  const answered = !emptyResponse(a.response);
  if (a.markedForReview) return answered ? 'answered_marked' : 'marked';
  return answered ? 'answered' : 'not_answered';
}

export function counts(s: State, sectionId?: string) {
  const c: Record<QStatus, number> = { not_visited: 0, not_answered: 0, answered: 0, marked: 0, answered_marked: 0 };
  for (const q of s.questions) if (!sectionId || q.sectionId === sectionId) c[statusOf(s.answers[q.id])]++;
  return c;
}

/** Index of the next question, wrapping into the next section; null at the very end. */
export const nextIndex = (s: State) => (s.current + 1 < s.questions.length ? s.current + 1 : null);
export const prevIndex = (s: State) => (s.current > 0 ? s.current - 1 : null);
export const pendingItems = (s: State) => Object.values(s.pending).sort((a, b) => a.seq - b.seq);
