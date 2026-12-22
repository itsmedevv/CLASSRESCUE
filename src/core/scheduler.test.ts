import { describe, expect, it } from 'vitest';
import { createInitialState } from './data';
import { parseWithRules, validateGeminiPayload } from './parser';
import {
  addDisruptions,
  analyzeSchedule,
  applySuggestion,
  buildStudentNotice,
  checkSessionPlacement,
} from './scheduler';

describe('parser equivalence and validation', () => {
  it('treats "after 11" and "post 11" identically', () => {
    const a = parseWithRules('Patil sir is on leave after 11');
    const b = parseWithRules("Patil sir won't be there post 11");
    expect(a.status).toBe('ok');
    expect(b.status).toBe('ok');
    if (a.status === 'ok' && b.status === 'ok') {
      expect(a.disruptions).toEqual(b.disruptions);
      expect(a.disruptions).toEqual([
        { kind: 'teacher', target: 'Patil', fromHour: 11, toHour: 13 },
      ]);
    }
  });

  it('defaults to all day (10-13) when no time is specified', () => {
    const r = parseWithRules('Lab 2 PCs are down today');
    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      expect(r.disruptions).toEqual([
        { kind: 'room', target: 'Lab 2', fromHour: 10, toHour: 13 },
      ]);
    }
  });

  it('asks a clarifying question on unknown teacher or unclear text', () => {
    const unknown = parseWithRules('Sharma sir is on leave');
    expect(unknown.status).toBe('question');
    const vague = parseWithRules('Someone is absent tomorrow');
    expect(vague.status).toBe('question');
    const empty = parseWithRules('   ');
    expect(empty.status).toBe('question');
    const halfDay = parseWithRules('Joshi sir is on leave half day');
    expect(halfDay.status).toBe('question');
  });

  it('validates Gemini JSON strictly and rejects unknown entities', () => {
    const ok = validateGeminiPayload({
      needsClarification: false,
      disruptions: [{ kind: 'teacher', target: 'Patil sir', fromHour: 11, toHour: 13 }],
      summary: 'Patil unavailable 11:00–13:00',
    });
    expect(ok.status).toBe('ok');
    if (ok.status === 'ok') {
      expect(ok.disruptions[0]).toEqual({
        kind: 'teacher',
        target: 'Patil',
        fromHour: 11,
        toHour: 13,
      });
    }

    const bad = validateGeminiPayload({
      needsClarification: false,
      disruptions: [{ kind: 'teacher', target: 'FakeProf', fromHour: 10, toHour: 13 }],
    });
    expect(bad.status).toBe('question');

    const badTime = validateGeminiPayload({
      needsClarification: false,
      disruptions: [{ kind: 'room', target: 'Lab 2', fromHour: 14, toHour: 16 }],
    });
    expect(badTime.status).toBe('question');
  });
});

describe('Demo A: Patil after 11 -> Lab 2 down today', () => {
  it('produces SY-A waiting in Room 303 11-12 and DBMS Lab in Lab 1 12-13 with Kulkarni', () => {
    let state = createInitialState();

    // Step 1: Patil sir is on leave after 11
    state = addDisruptions(
      state,
      [{ kind: 'teacher', target: 'Patil', fromHour: 11, toHour: 13 }],
      'Patil sir is on leave after 11',
      'rule-based',
    );
    let analysis = analyzeSchedule(state);
    expect(analysis.resolutions).toHaveLength(1);
    expect(analysis.resolutions[0].session.id).toBe('c3'); // SY-B DSA 11-12
    const pendingNotice = buildStudentNotice(analysis.resolutions[0].session);
    expect(pendingNotice).toBe('Fix pending for SY-B DSA 11:00-12:00. Please wait for an update.');
    expect(pendingNotice).not.toContain('runs as scheduled');
    const deshmukhOpt = analysis.resolutions[0].suggestions.find((s) => s.newTeacher === 'Deshmukh');
    expect(deshmukhOpt).toBeDefined();
    expect(deshmukhOpt?.clashCheck.ok).toBe(true);

    const applied1 = applySuggestion(state, deshmukhOpt!);
    expect(applied1.ok).toBe(true);
    if (!applied1.ok) return;
    state = applied1.state;

    // Step 2: Lab 2 PCs are down today
    state = addDisruptions(
      state,
      [{ kind: 'room', target: 'Lab 2', fromHour: 10, toHour: 13 }],
      'Lab 2 PCs are down today',
      'rule-based',
    );
    analysis = analyzeSchedule(state, { allowReschedule: true });
    expect(analysis.resolutions).toHaveLength(1);
    const labRes = analysis.resolutions[0];
    expect(labRes.session.id).toBe('c2'); // SY-A DBMS Lab 11-12
    expect(labRes.sameSlotExhausted).toBe(true);

    const waitOpt = labRes.suggestions.find(
      (s) =>
        s.kind === 'reschedule' &&
        s.waiting?.room === '303' &&
        s.waiting?.slotId === '11-12' &&
        s.newSlotId === '12-13' &&
        s.newRoom === 'Lab 1' &&
        s.newTeacher === 'Kulkarni',
    );
    expect(waitOpt).toBeDefined();

    const applied2 = applySuggestion(state, waitOpt!);
    expect(applied2.ok).toBe(true);
    if (!applied2.ok) return;
    state = applied2.state;

    const c2 = state.sessions.find((s) => s.id === 'c2')!;
    expect(c2.status).toBe('rescheduled');
    const notice = buildStudentNotice(c2);
    expect(notice).toContain('Room 303');
    expect(notice).toContain('11:00–12:00');
    expect(notice).toContain('12:00–13:00');
    expect(notice).toContain('Lab 1');
    expect(notice).toContain('Kulkarni');
  });
});

describe('Demo B: Cascading leaves (Patil -> Deshmukh -> Joshi)', () => {
  it('marks SY-B DSA unfixable and allows Kulkarni to cover Maths', () => {
    let state = createInitialState();

    // 1. Patil after 11 -> approve Deshmukh
    state = addDisruptions(
      state,
      [{ kind: 'teacher', target: 'Patil', fromHour: 11, toHour: 13 }],
      'Patil sir is on leave after 11',
      'rule-based',
    );
    let analysis = analyzeSchedule(state);
    const deshmukhOpt = analysis.resolutions[0].suggestions.find((s) => s.newTeacher === 'Deshmukh')!;
    const a1 = applySuggestion(state, deshmukhOpt);
    expect(a1.ok).toBe(true);
    if (!a1.ok) return;
    state = a1.state;

    // 2. Deshmukh is on leave -> rechecks earlier fix, suggests Joshi
    state = addDisruptions(
      state,
      [{ kind: 'teacher', target: 'Deshmukh', fromHour: 10, toHour: 13 }],
      'Deshmukh is on leave',
      'rule-based',
    );
    analysis = analyzeSchedule(state);
    expect(analysis.resolutions).toHaveLength(1);
    expect(analysis.resolutions[0].session.id).toBe('c3');
    const joshiOpt = analysis.resolutions[0].suggestions.find((s) => s.newTeacher === 'Joshi')!;
    expect(joshiOpt).toBeDefined();
    const a2 = applySuggestion(state, joshiOpt);
    expect(a2.ok).toBe(true);
    if (!a2.ok) return;
    state = a2.state;

    // 3. Joshi sir is on leave -> c3 unfixable; c4 Maths covered by Kulkarni
    state = addDisruptions(
      state,
      [{ kind: 'teacher', target: 'Joshi', fromHour: 10, toHour: 13 }],
      'Joshi sir is on leave',
      'rule-based',
    );
    analysis = analyzeSchedule(state);
    const c3Res = analysis.resolutions.find((r) => r.session.id === 'c3')!;
    const c4Res = analysis.resolutions.find((r) => r.session.id === 'c4')!;

    expect(c3Res.session.status).toBe('unfixable');
    expect(c3Res.suggestions).toHaveLength(0);
    expect(c4Res.suggestions.map((s) => s.newTeacher)).toEqual(['Kulkarni']);

    const a3 = applySuggestion(state, c4Res.suggestions[0]);
    expect(a3.ok).toBe(true);
  });
});

describe('Hard clash & room-type constraints', () => {
  it('rejects putting a lab session in an ordinary room', () => {
    const state = createInitialState();
    const lab = state.sessions.find((s) => s.id === 'c2')!;
    const check = checkSessionPlacement(
      lab,
      { slotId: '11-12', teacher: 'Kulkarni', room: '303' },
      state.sessions,
      [],
    );
    expect(check.ok).toBe(false);
    expect(check.errors.some((e) => e.toLowerCase().includes('lab'))).toBe(true);
  });

  it('rejects teacher, room, and class double-booking', () => {
    const state = createInitialState();
    const c3 = state.sessions.find((s) => s.id === 'c3')!;
    // Kulkarni is teaching c2 at 11-12
    const teacherClash = checkSessionPlacement(
      c3,
      { slotId: '11-12', teacher: 'Kulkarni', room: '302' },
      state.sessions,
      [],
    );
    expect(teacherClash.ok).toBe(false);
    expect(teacherClash.errors.some((e) => e.includes('Teacher clash'))).toBe(true);

    // SY-B already has Maths at 12-13
    const classClash = checkSessionPlacement(
      c3,
      { slotId: '12-13', teacher: 'Deshmukh', room: '303' },
      state.sessions,
      [],
    );
    expect(classClash.ok).toBe(false);
    expect(classClash.errors.some((e) => e.includes('Class clash'))).toBe(true);
  });

  it('never treats a vacated room or teacher as free', () => {
    let state = createInitialState();
    // Move c3 to Joshi at 11-12; Patil is NOT free for c2 or anything else at 11-12 even without disruption
    const c2 = state.sessions.find((s) => s.id === 'c2')!;
    const checkPatil = checkSessionPlacement(
      c2,
      { slotId: '11-12', teacher: 'Patil', room: 'Lab 2' },
      state.sessions,
      [],
    );
    expect(checkPatil.ok).toBe(false);
    expect(checkPatil.errors.some((e) => e.includes('not in the free pool'))).toBe(true);

    // Room 302 is NOT in base free pool at 11-12 for another session
    const c1 = state.sessions.find((s) => s.id === 'c1')!;
    const checkRoom302 = checkSessionPlacement(
      c1,
      { slotId: '11-12', teacher: 'Joshi', room: '302' },
      state.sessions,
      [],
    );
    expect(checkRoom302.ok).toBe(false);
    expect(checkRoom302.errors.some((e) => e.includes('not in the free pool'))).toBe(true);
  });
});

