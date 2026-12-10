import { describe, expect, it } from 'vitest';
import { counts, init, nextIndex, pendingItems, reduce, statusOf, type Payload } from './attemptModel.ts';
import { classifyKey, makeDeduper } from './proctorGuard.ts';

const q = (id: string, type: string, sectionId = 's1') => ({ id, number: 0, sectionId, type, stem: id, options: type === 'numeric' ? [] : ['A', 'B', 'C', 'D'].map((label) => ({ label, text: label })), passage: null, unit: null, marks: 2 });
const payload = (over: Partial<Payload> = {}): Payload => ({
  attemptId: 'a1', clientId: 'c1', isPractice: false, paperName: 'P', durationMinutes: 90, deadlineAt: 0, serverTime: 0, status: 'in_progress', warnings: { used: 0, max: 2 },
  sections: [{ id: 's1', name: 'One', questionIds: ['q1', 'q2'] }, { id: 's2', name: 'Two', questionIds: ['q3'] }],
  questions: [q('q1', 'single_correct'), q('q2', 'msq'), q('q3', 'numeric', 's2')], answers: {}, savedSeq: 0, ...over,
});

describe('attempt model', () => {
  it('opens on the first question and marks it visited', () => {
    const s = init(payload());
    expect(s.current).toBe(0);
    expect(statusOf(s.answers.q1)).toBe('not_answered');
    expect(statusOf(s.answers.q2)).toBe('not_visited');
  });

  it('MCQ replaces, MSQ toggles and sorts, and each change bumps seq', () => {
    let s = init(payload());
    s = reduce(s, { type: 'choose', label: 'B' });
    s = reduce(s, { type: 'choose', label: 'C' });
    expect(s.answers.q1.response).toEqual({ selected: ['C'] });
    expect(s.seq).toBe(2);
    s = reduce(s, { type: 'go', index: 1 });
    s = reduce(s, { type: 'choose', label: 'D' });
    s = reduce(s, { type: 'choose', label: 'A' });
    expect(s.answers.q2.response).toEqual({ selected: ['A', 'D'] });
    s = reduce(s, { type: 'choose', label: 'A' });
    s = reduce(s, { type: 'choose', label: 'D' });
    expect(s.answers.q2.response).toBeNull();
    expect(s.pending.q2.seq).toBe(s.seq);
  });

  it('ignores labels the question does not have', () => {
    const s = init(payload());
    expect(reduce(s, { type: 'choose', label: 'Z' })).toBe(s);
  });

  it('numeric input accepts only number-like text', () => {
    let s = reduce(init(payload()), { type: 'go', index: 2 });
    s = reduce(s, { type: 'value', value: '-3.5' });
    expect(s.answers.q3.response).toEqual({ value: '-3.5' });
    const same = reduce(s, { type: 'value', value: '3e5' });
    expect(same).toBe(s);
    s = reduce(s, { type: 'value', value: '' });
    expect(s.answers.q3.response).toBeNull();
  });

  it('mark for review, clear and the palette statuses', () => {
    let s = init(payload());
    s = reduce(s, { type: 'mark' });
    expect(statusOf(s.answers.q1)).toBe('marked');
    s = reduce(s, { type: 'choose', label: 'A' });
    expect(statusOf(s.answers.q1)).toBe('answered_marked');
    s = reduce(s, { type: 'clear' });
    expect(statusOf(s.answers.q1)).toBe('marked');
    expect(counts(s, 's1')).toMatchObject({ marked: 1, not_visited: 1 });
  });

  it('acked drops only what the server has stored', () => {
    let s = init(payload());
    s = reduce(s, { type: 'choose', label: 'A' });
    s = reduce(s, { type: 'go', index: 2 });
    s = reduce(s, { type: 'value', value: '7' });
    expect(pendingItems(s).map((x) => x.questionId)).toEqual(['q1', 'q3']);
    s = reduce(s, { type: 'acked', savedSeq: 1 });
    expect(Object.keys(s.pending)).toEqual(['q3']);
  });

  it('time is counted on the open question and saved when leaving it', () => {
    let s = init(payload());
    s = reduce(s, { type: 'tick', ms: 1000 });
    s = reduce(s, { type: 'tick', ms: 1000 });
    expect(s.pending.q1).toBeUndefined();
    s = reduce(s, { type: 'go', index: 1 });
    expect(s.pending.q1.timeSpentMs).toBe(2000);
  });

  it('replays the local outbox over the server copy after a reload', () => {
    const server = payload({ answers: { q1: { response: { selected: ['A'] }, markedForReview: false, timeSpentMs: 5 } }, savedSeq: 3 });
    const local = { seq: 5, current: 1, pending: { q1: { seq: 2, questionId: 'q1', response: { selected: ['B'] }, markedForReview: false, timeSpentMs: 1 }, q2: { seq: 5, questionId: 'q2', response: { selected: ['C'] }, markedForReview: true, timeSpentMs: 9 } } };
    const s = init(server, local);
    expect(s.answers.q1.response).toEqual({ selected: ['A'] }); // older than what the server has
    expect(s.answers.q2.response).toEqual({ selected: ['C'] });
    expect(s.seq).toBe(5);
    expect(s.current).toBe(1);
    expect(Object.keys(s.pending)).toEqual(['q2']);
  });

  it('next stops at the end', () => {
    const s = reduce(init(payload()), { type: 'go', index: 2 });
    expect(nextIndex(s)).toBeNull();
  });
});

describe('proctor guard', () => {
  const k = (key: string, m: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...m });
  it('classifies blocked keys', () => {
    expect(classifyKey(k('F12'))).toBe('devtools_key');
    expect(classifyKey(k('I', { ctrlKey: true, shiftKey: true }))).toBe('devtools_key');
    expect(classifyKey(k('p', { metaKey: true }))).toBe('print_attempt');
    expect(classifyKey(k('v', { ctrlKey: true }))).toBe('paste');
    expect(classifyKey(k('a', { ctrlKey: true }))).toBe('blocked');
    expect(classifyKey(k('a'))).toBeNull();
    expect(classifyKey(k('ArrowRight'))).toBeNull();
  });
  it('folds violations within two seconds into one', () => {
    const d = makeDeduper();
    expect(d(1000)).toBe(true);
    expect(d(1500)).toBe(false);
    expect(d(3100)).toBe(true);
  });
});
