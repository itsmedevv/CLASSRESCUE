import {
  BASE_FREE_ROOM_SLOTS,
  BASE_FREE_TEACHER_SLOTS,
  formatHourRange,
  formatRoomLabel,
  formatSlotLabel,
  ROOM_BY_ID,
  ROOMS,
  TEACHERS,
  TIME_SLOTS,
} from './data';
import type {
  ClashCheckResult,
  Disruption,
  DisruptionKind,
  ScheduledSession,
  ScheduleState,
  SessionResolution,
  SuggestionOption,
  TimeSlot,
  WaitingAssignment,
} from './types';

function slotOverlaps(slot: TimeSlot, fromHour: number, toHour: number): boolean {
  return slot.start < toHour && slot.end > fromHour;
}

export function getSlotById(slotId: string): TimeSlot | undefined {
  return TIME_SLOTS.find((s) => s.id === slotId);
}

export function isResourceUnavailable(
  kind: DisruptionKind,
  target: string,
  slotId: string,
  disruptions: Disruption[],
): Disruption | undefined {
  const slot = getSlotById(slotId);
  if (!slot) return undefined;
  return disruptions.find(
    (d) => d.kind === kind && d.target === target && slotOverlaps(slot, d.fromHour, d.toHour),
  );
}

export function isTeacherInPoolForSession(
  teacher: string,
  session: ScheduledSession,
  slotId: string,
): boolean {
  const isOriginal = session.original.slotId === slotId && session.original.teacher === teacher;
  const isBaseFree = (BASE_FREE_TEACHER_SLOTS[teacher] ?? []).includes(slotId);
  return isOriginal || isBaseFree;
}

export function isRoomInPoolForSession(
  room: string,
  session: ScheduledSession,
  slotId: string,
): boolean {
  const isOriginal = session.original.slotId === slotId && session.original.room === room;
  const isBaseFree = (BASE_FREE_ROOM_SLOTS[room] ?? []).includes(slotId);
  return isOriginal || isBaseFree;
}

export interface PlacementCandidate {
  slotId: string;
  teacher: string;
  room: string;
  waiting?: WaitingAssignment;
}

/**
 * Deterministic hard-check verifier. Rejects ANY teacher, class, or room double-booking
 * (including waiting rooms), unavailability, room-type mismatch, or use of vacated resources.
 */
export function checkSessionPlacement(
  session: ScheduledSession,
  candidate: PlacementCandidate,
  allSessions: ScheduledSession[],
  disruptions: Disruption[],
): ClashCheckResult {
  const errors: string[] = [];
  const slot = getSlotById(candidate.slotId);
  if (!slot) {
    return { ok: false, errors: [`Unknown time slot: ${candidate.slotId}.`] };
  }

  const roomInfo = ROOM_BY_ID[candidate.room];
  if (!roomInfo) {
    errors.push(`Unknown room: ${candidate.room}.`);
  } else if (session.sessionType === 'lab' && roomInfo.type !== 'lab') {
    errors.push(`${session.subject} is a lab session and cannot use ordinary ${roomInfo.label}.`);
  } else if (session.sessionType === 'lecture' && roomInfo.type === 'lab') {
    errors.push(`${session.subject} is a lecture and should use an ordinary room, not ${roomInfo.label}.`);
  }

  if (!TEACHERS.includes(candidate.teacher as (typeof TEACHERS)[number])) {
    errors.push(`Unknown teacher: ${candidate.teacher}.`);
  }

  const teacherOut = isResourceUnavailable('teacher', candidate.teacher, candidate.slotId, disruptions);
  if (teacherOut) {
    errors.push(
      `Teacher ${candidate.teacher} is unavailable ${formatHourRange(teacherOut.fromHour, teacherOut.toHour)}.`,
    );
  }

  const roomOut = isResourceUnavailable('room', candidate.room, candidate.slotId, disruptions);
  if (roomOut) {
    errors.push(
      `${formatRoomLabel(candidate.room)} is unavailable ${formatHourRange(roomOut.fromHour, roomOut.toHour)}.`,
    );
  }

  if (!isTeacherInPoolForSession(candidate.teacher, session, candidate.slotId)) {
    errors.push(
      `Teacher ${candidate.teacher} is not in the free pool for ${slot.label} (vacated teachers do not become free).`,
    );
  }

  if (!isRoomInPoolForSession(candidate.room, session, candidate.slotId)) {
    errors.push(
      `${formatRoomLabel(candidate.room)} is not in the free pool for ${slot.label} (vacated rooms do not become free).`,
    );
  }

  const others = allSessions.filter((s) => s.id !== session.id);

  for (const other of others) {
    if (other.slotId === candidate.slotId) {
      if (other.teacher === candidate.teacher) {
        errors.push(
          `Teacher clash: ${candidate.teacher} is already assigned to ${other.classGroup} ${other.subject} at ${slot.label}.`,
        );
      }
      if (other.classGroup === session.classGroup) {
        errors.push(
          `Class clash: ${session.classGroup} already has ${other.subject} at ${slot.label}.`,
        );
      }
      if (other.room === candidate.room) {
        errors.push(
          `Room clash: ${formatRoomLabel(candidate.room)} is already used by ${other.classGroup} ${other.subject} at ${slot.label}.`,
        );
      }
    }
    if (other.waiting && other.waiting.slotId === candidate.slotId) {
      if (other.waiting.room === candidate.room) {
        errors.push(
          `Room clash: ${formatRoomLabel(candidate.room)} is reserved as a waiting room for ${other.classGroup} at ${slot.label}.`,
        );
      }
      if (other.classGroup === session.classGroup) {
        errors.push(
          `Class clash: ${session.classGroup} is already waiting in ${formatRoomLabel(other.waiting.room)} at ${slot.label}.`,
        );
      }
    }
  }

  if (candidate.waiting) {
    const wSlot = getSlotById(candidate.waiting.slotId);
    const wRoom = ROOM_BY_ID[candidate.waiting.room];
    if (!wSlot) {
      errors.push(`Unknown waiting slot: ${candidate.waiting.slotId}.`);
    } else if (!wRoom) {
      errors.push(`Unknown waiting room: ${candidate.waiting.room}.`);
    } else {
      if (wRoom.type !== 'ordinary') {
        errors.push(`Waiting room must be an ordinary room, not ${wRoom.label}.`);
      }
      if (candidate.waiting.slotId === candidate.slotId) {
        errors.push(`Waiting slot cannot be the same as the new class slot.`);
      }
      const wRoomOut = isResourceUnavailable('room', wRoom.id, wSlot.id, disruptions);
      if (wRoomOut) {
        errors.push(
          `Waiting ${wRoom.label} is unavailable ${formatHourRange(wRoomOut.fromHour, wRoomOut.toHour)}.`,
        );
      }
      if (!(BASE_FREE_ROOM_SLOTS[wRoom.id] ?? []).includes(wSlot.id)) {
        errors.push(`Waiting ${wRoom.label} is not in the free pool for ${wSlot.label}.`);
      }
      for (const other of others) {
        if (other.slotId === wSlot.id) {
          if (other.room === wRoom.id) {
            errors.push(
              `Waiting room clash: ${wRoom.label} is used by ${other.classGroup} ${other.subject} at ${wSlot.label}.`,
            );
          }
          if (other.classGroup === session.classGroup) {
            errors.push(
              `Class clash: ${session.classGroup} already has ${other.subject} during wait slot ${wSlot.label}.`,
            );
          }
        }
        if (other.waiting && other.waiting.slotId === wSlot.id) {
          if (other.waiting.room === wRoom.id) {
            errors.push(
              `Waiting room clash: ${wRoom.label} is already reserved for ${other.classGroup} at ${wSlot.label}.`,
            );
          }
          if (other.classGroup === session.classGroup) {
            errors.push(
              `Class clash: ${session.classGroup} already has a waiting slot at ${wSlot.label}.`,
            );
          }
        }
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

export function getSessionIssues(
  session: ScheduledSession,
  allSessions: ScheduledSession[],
  disruptions: Disruption[],
): string[] {
  const issues: string[] = [];
  const teacherOut = isResourceUnavailable('teacher', session.teacher, session.slotId, disruptions);
  if (teacherOut) {
    issues.push(
      `${session.teacher} is unavailable ${formatHourRange(teacherOut.fromHour, teacherOut.toHour)}`,
    );
  }
  const roomOut = isResourceUnavailable('room', session.room, session.slotId, disruptions);
  if (roomOut) {
    issues.push(
      `${formatRoomLabel(session.room)} is unavailable ${formatHourRange(roomOut.fromHour, roomOut.toHour)}`,
    );
  }
  if (session.waiting) {
    const wOut = isResourceUnavailable('room', session.waiting.room, session.waiting.slotId, disruptions);
    if (wOut) {
      issues.push(
        `Waiting ${formatRoomLabel(session.waiting.room)} is unavailable ${formatHourRange(wOut.fromHour, wOut.toHour)}`,
      );
    }
  }

  // Also detect any clash across active sessions (defence in depth).
  const clash = checkSessionPlacement(
    session,
    {
      slotId: session.slotId,
      teacher: session.teacher,
      room: session.room,
      waiting: session.waiting,
    },
    allSessions,
    disruptions,
  );
  if (!clash.ok) {
    for (const err of clash.errors) {
      if (!issues.some((existing) => err.toLowerCase().includes(existing.toLowerCase()))) {
        if (err.startsWith('Teacher clash:') || err.startsWith('Class clash:') || err.startsWith('Room clash:') || err.startsWith('Waiting room clash:')) {
          issues.push(err);
        }
      }
    }
  }
  return issues;
}

export function isSessionModified(session: ScheduledSession): boolean {
  return (
    session.slotId !== session.original.slotId ||
    session.teacher !== session.original.teacher ||
    session.room !== session.original.room ||
    Boolean(session.waiting)
  );
}

/**
 * Generates clash-checked suggestions for a single affected session.
 * Same-slot fixes are returned first. If allowReschedule is true and no
 * same-slot fix exists, checks later slots today with a free waiting room.
 */
export function getSuggestionsForSession(
  session: ScheduledSession,
  allSessions: ScheduledSession[],
  disruptions: Disruption[],
  options: { allowReschedule?: boolean } = {},
): { suggestions: SuggestionOption[]; sameSlotExhausted: boolean } {
  const { allowReschedule = true } = options;
  const sameSlotSuggestions: SuggestionOption[] = [];
  const currentSlot = getSlotById(session.slotId);
  if (!currentSlot) {
    return { suggestions: [], sameSlotExhausted: true };
  }

  const candidateTeachers = [
    session.teacher,
    ...TEACHERS.filter((t) => t !== session.teacher),
  ];
  const candidateRooms = [
    session.room,
    ...ROOMS.map((r) => r.id).filter((r) => r !== session.room),
  ];

  // Same-slot suggestions (skip exact unchanged placement if it's failing).
  for (const teacher of candidateTeachers) {
    for (const room of candidateRooms) {
      if (teacher === session.teacher && room === session.room) continue;
      // Avoid unnecessary double-changes if keeping the original healthy resource works.
      const clashCheck = checkSessionPlacement(
        session,
        { slotId: currentSlot.id, teacher, room },
        allSessions,
        disruptions,
      );
      if (!clashCheck.ok) continue;

      const teacherChanged = teacher !== session.teacher;
      const roomChanged = room !== session.room;
      // Only suggest room change if room is currently unavailable or invalid;
      // only suggest teacher change if teacher is currently unavailable.
      const teacherCurrentlyOut = Boolean(
        isResourceUnavailable('teacher', session.teacher, currentSlot.id, disruptions),
      );
      const roomCurrentlyOut = Boolean(
        isResourceUnavailable('room', session.room, currentSlot.id, disruptions),
      );
      if (teacherChanged && !teacherCurrentlyOut) continue;
      if (roomChanged && !roomCurrentlyOut) continue;

      const reasons: string[] = [];
      if (teacherChanged) {
        reasons.push(`Teacher ${teacher} is free ${currentSlot.id} (not disrupted, no clash)`);
      } else {
        reasons.push(`Teacher ${teacher} stays assigned (available ${currentSlot.id})`);
      }
      reasons.push(`Class ${session.classGroup} is free ${currentSlot.id}`);
      if (roomChanged) {
        reasons.push(`${formatRoomLabel(room)} is free ${currentSlot.id} (not disrupted, no clash)`);
      } else {
        reasons.push(`${formatRoomLabel(room)} stays assigned (available ${currentSlot.id})`);
      }
      const roomType = ROOM_BY_ID[room]?.type ?? 'ordinary';
      reasons.push(
        session.sessionType === 'lab'
          ? `Room type matches lab (${formatRoomLabel(room)} is a ${roomType})`
          : `Room type matches lecture (${formatRoomLabel(room)} is an ${roomType} room)`,
      );

      const parts: string[] = [];
      if (teacherChanged) parts.push(`Assign ${teacher}`);
      if (roomChanged) parts.push(`Move to ${formatRoomLabel(room)}`);

      sameSlotSuggestions.push({
        id: `${session.id}:${currentSlot.id}:${teacher}:${room}`,
        sessionId: session.id,
        kind: 'same-slot',
        newSlotId: currentSlot.id,
        newStartHour: currentSlot.start,
        newEndHour: currentSlot.end,
        newTeacher: teacher,
        newRoom: room,
        reasons,
        title: parts.join(' · ') || 'Update assignment',
        summary: `${session.classGroup} ${session.subject} (${currentSlot.label}) with ${teacher} in ${formatRoomLabel(room)}`,
        clashCheck,
      });
    }
  }

  if (sameSlotSuggestions.length > 0 || !allowReschedule) {
    return {
      suggestions: sameSlotSuggestions,
      sameSlotExhausted: sameSlotSuggestions.length === 0,
    };
  }

  // EXTRA: "No dead-end periods" — search later slots today with a free ordinary waiting room.
  const rescheduleSuggestions: SuggestionOption[] = [];
  const laterSlots = TIME_SLOTS.filter((s) => s.start > currentSlot.start);
  const waitingRoomCandidates = ROOMS.filter((r) => r.type === 'ordinary').sort((a, b) =>
    a.isWaitingRoom === b.isWaitingRoom ? 0 : a.isWaitingRoom ? -1 : 1,
  );

  for (const newSlot of laterSlots) {
    for (const wRoom of waitingRoomCandidates) {
      const waiting: WaitingAssignment = {
        slotId: currentSlot.id,
        startHour: currentSlot.start,
        endHour: currentSlot.end,
        room: wRoom.id,
      };
      // Prefer keeping original/current teacher if free in later slot, then others.
      const teacherOrder = [
        session.teacher,
        ...TEACHERS.filter((t) => t !== session.teacher),
      ];
      for (const teacher of teacherOrder) {
        const roomOrder = ROOMS.filter((r) =>
          session.sessionType === 'lab' ? r.type === 'lab' : r.type === 'ordinary',
        );
        for (const roomObj of roomOrder) {
          const clashCheck = checkSessionPlacement(
            session,
            { slotId: newSlot.id, teacher, room: roomObj.id, waiting },
            allSessions,
            disruptions,
          );
          if (!clashCheck.ok) continue;

          const reasons = [
            `No same-slot fix exists at ${currentSlot.label}`,
            `Waiting room: ${wRoom.label} is a free ordinary room at ${currentSlot.label}`,
            `Class ${session.classGroup} is free at ${newSlot.label}`,
            `Teacher ${teacher} is free at ${newSlot.label} (not disrupted, no clash)`,
            `${roomObj.label} is free at ${newSlot.label} (type: ${roomObj.type})`,
          ];

          rescheduleSuggestions.push({
            id: `${session.id}:${newSlot.id}:${teacher}:${roomObj.id}:wait-${wRoom.id}`,
            sessionId: session.id,
            kind: 'reschedule',
            newSlotId: newSlot.id,
            newStartHour: newSlot.start,
            newEndHour: newSlot.end,
            newTeacher: teacher,
            newRoom: roomObj.id,
            waiting,
            reasons,
            title: `Wait in ${wRoom.label} (${currentSlot.id}) → ${newSlot.id} in ${roomObj.label} with ${teacher}`,
            summary: `${session.classGroup} waits in ${wRoom.label} (${currentSlot.label}), then runs ${session.subject} at ${newSlot.label} in ${roomObj.label} with ${teacher}`,
            clashCheck,
          });
        }
      }
    }
  }

  return {
    suggestions: rescheduleSuggestions,
    sameSlotExhausted: true,
  };
}

/**
 * Recomputes status for every session and returns full resolution plans
 * for every currently affected session (including earlier fixes broken by new disruptions).
 */
export function analyzeSchedule(
  state: ScheduleState,
  options: { allowReschedule?: boolean } = {},
): {
  sessions: ScheduledSession[];
  resolutions: SessionResolution[];
  integrity: ClashCheckResult;
} {
  const { allowReschedule = true } = options;
  const resolutions: SessionResolution[] = [];
  const nextSessions: ScheduledSession[] = [];

  for (const session of state.sessions) {
    const issues = getSessionIssues(session, state.sessions, state.disruptions);
    if (issues.length > 0) {
      const { suggestions, sameSlotExhausted } = getSuggestionsForSession(
        session,
        state.sessions,
        state.disruptions,
        { allowReschedule },
      );
      const isUnfixable = suggestions.length === 0;
      const updated: ScheduledSession = {
        ...session,
        status: isUnfixable ? 'unfixable' : 'affected',
      };
      nextSessions.push(updated);
      resolutions.push({
        session: updated,
        reasonsAffected: issues,
        suggestions,
        sameSlotExhausted,
        unfixableReason: isUnfixable
          ? `No valid free teacher, room, or later slot exists today for ${session.classGroup} ${session.subject} (${formatSlotLabel(session.slotId)}).`
          : undefined,
      });
    } else if (session.waiting) {
      nextSessions.push({ ...session, status: 'rescheduled' });
    } else if (isSessionModified(session)) {
      nextSessions.push({ ...session, status: 'fixed' });
    } else {
      nextSessions.push({ ...session, status: 'ok' });
    }
  }

  // Overall schedule check (only checking non-disrupted sessions for clashes).
  const integrityErrors: string[] = [];
  for (const s of nextSessions) {
    const check = checkSessionPlacement(
      s,
      { slotId: s.slotId, teacher: s.teacher, room: s.room, waiting: s.waiting },
      nextSessions,
      state.disruptions,
    );
    if (!check.ok) {
      integrityErrors.push(...check.errors.map((e) => `${s.classGroup} ${s.subject}: ${e}`));
    }
  }

  return {
    sessions: nextSessions,
    resolutions,
    integrity: { ok: integrityErrors.length === 0, errors: integrityErrors },
  };
}

/**
 * Applies a disruption(s) to the current updated schedule, keeping all earlier
 * unavailability and re-checking every existing fix.
 */
export function addDisruptions(
  state: ScheduleState,
  newItems: Array<{ kind: DisruptionKind; target: string; fromHour: number; toHour: number }>,
  rawText: string,
  source: 'gemini' | 'rule-based',
): ScheduleState {
  const createdAt = new Date().toISOString();
  const additions: Disruption[] = [];

  for (let i = 0; i < newItems.length; i++) {
    const item = newItems[i];
    const alreadyExact = state.disruptions.some(
      (d) =>
        d.kind === item.kind &&
        d.target === item.target &&
        d.fromHour === item.fromHour &&
        d.toHour === item.toHour,
    );
    if (!alreadyExact) {
      additions.push({
        id: `d-${Date.now()}-${state.disruptions.length + i}`,
        kind: item.kind,
        target: item.target,
        fromHour: item.fromHour,
        toHour: item.toHour,
        rawText,
        source,
        createdAt,
      });
    }
  }

  const nextState: ScheduleState = {
    sessions: state.sessions,
    disruptions: [...state.disruptions, ...additions],
  };

  const analyzed = analyzeSchedule(nextState);
  return {
    sessions: analyzed.sessions,
    disruptions: nextState.disruptions,
  };
}

/**
 * Applies a coordinator-approved suggestion ONLY after re-running all hard clash checks.
 */
export function applySuggestion(
  state: ScheduleState,
  suggestion: SuggestionOption,
): { ok: true; state: ScheduleState } | { ok: false; errors: string[] } {
  const target = state.sessions.find((s) => s.id === suggestion.sessionId);
  if (!target) {
    return { ok: false, errors: [`Session ${suggestion.sessionId} not found.`] };
  }

  const recheck = checkSessionPlacement(
    target,
    {
      slotId: suggestion.newSlotId,
      teacher: suggestion.newTeacher,
      room: suggestion.newRoom,
      waiting: suggestion.waiting,
    },
    state.sessions,
    state.disruptions,
  );

  if (!recheck.ok) {
    return { ok: false, errors: recheck.errors };
  }

  const updatedSessions = state.sessions.map((s) => {
    if (s.id !== target.id) return s;
    const prevDesc = `${s.teacher}, ${formatRoomLabel(s.room)}, ${s.slotId}`;
    const nextDesc = suggestion.waiting
      ? `Wait ${formatRoomLabel(suggestion.waiting.room)} ${suggestion.waiting.slotId} → ${suggestion.newTeacher}, ${formatRoomLabel(suggestion.newRoom)}, ${suggestion.newSlotId}`
      : `${suggestion.newTeacher}, ${formatRoomLabel(suggestion.newRoom)}, ${suggestion.newSlotId}`;
    return {
      ...s,
      previous: {
        slotId: s.slotId,
        startHour: s.startHour,
        endHour: s.endHour,
        teacher: s.teacher,
        room: s.room,
        waiting: s.waiting,
      },
      slotId: suggestion.newSlotId,
      startHour: suggestion.newStartHour,
      endHour: suggestion.newEndHour,
      teacher: suggestion.newTeacher,
      room: suggestion.newRoom,
      waiting: suggestion.waiting,
      status: suggestion.kind === 'reschedule' ? ('rescheduled' as const) : ('fixed' as const),
      appliedReasons: suggestion.reasons,
      fixHistory: [
        ...s.fixHistory,
        { from: prevDesc, to: nextDesc, note: suggestion.kind === 'reschedule' ? 'Rescheduled' : 'Covered' },
      ],
    };
  });

  const analyzed = analyzeSchedule({
    sessions: updatedSessions,
    disruptions: state.disruptions,
  });

  return {
    ok: true,
    state: {
      sessions: analyzed.sessions,
      disruptions: state.disruptions,
    },
  };
}

export function buildStudentNotice(session: ScheduledSession): string {
  if (session.status === 'unfixable') {
    return `NOTICE (${session.classGroup}): ${session.subject} (${formatSlotLabel(session.slotId)}) cannot run today — no free teacher or room is available. Please check with the department coordinator.`;
  }

  if (session.status === 'affected') {
    return `Fix pending for ${session.classGroup} ${session.subject} ${session.startHour}:00-${session.endHour}:00. Please wait for an update.`;
  }

  if (session.waiting) {
    return `NOTICE (${session.classGroup}): ${session.subject} cannot run at ${formatSlotLabel(session.waiting.slotId)}. Please wait in ${formatRoomLabel(session.waiting.room)} from ${formatSlotLabel(session.waiting.slotId)}. Your class will run from ${formatSlotLabel(session.slotId)} in ${formatRoomLabel(session.room)} with ${session.teacher}.`;
  }

  if (isSessionModified(session)) {
    const changes: string[] = [];
    if (session.teacher !== session.original.teacher) {
      changes.push(`new teacher: ${session.teacher}`);
    }
    if (session.room !== session.original.room) {
      changes.push(`new room: ${formatRoomLabel(session.room)}`);
    }
    return `NOTICE (${session.classGroup}): ${session.subject} (${formatSlotLabel(session.slotId)}) updated — ${changes.join(', ')}.`;
  }

  return `NOTICE (${session.classGroup}): ${session.subject} runs as scheduled at ${formatSlotLabel(session.slotId)} in ${formatRoomLabel(session.room)} with ${session.teacher}.`;
}

export function buildAllNotices(sessions: ScheduledSession[]): string {
  const relevant = sessions.filter((s) => s.status !== 'ok');
  if (relevant.length === 0) {
    return 'All classes are running as scheduled today.';
  }
  return relevant.map(buildStudentNotice).join('\n\n');
}

