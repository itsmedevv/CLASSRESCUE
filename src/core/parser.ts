import { DAY_END_HOUR, DAY_START_HOUR, ROOMS, TEACHERS } from './data';
import type { DisruptionKind, ParseApiResponse, ParsedDisruptionItem } from './types';

export function normalizeTargetName(
  rawKind: string | undefined,
  rawTarget: string,
): { kind: DisruptionKind; target: string } | null {
  const cleaned = rawTarget
    .trim()
    .toLowerCase()
    .replace(/\b(sir|ma'am|maam|madam|prof\.?|professor|mr\.?|mrs\.?|ms\.?|dr\.?|the|pcs?|computers?|projector|room)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;

  // Check teachers first when kind is teacher or unspecified
  if (rawKind !== 'room') {
    for (const teacher of TEACHERS) {
      if (cleaned === teacher.toLowerCase() || cleaned.includes(teacher.toLowerCase())) {
        return { kind: 'teacher', target: teacher };
      }
    }
  }

  // Check rooms
  if (rawKind !== 'teacher') {
    for (const room of ROOMS) {
      const rLow = room.id.toLowerCase();
      const rCompact = rLow.replace(/\s+/g, '');
      const cCompact = cleaned.replace(/\s+/g, '');
      if (cCompact === rCompact || cleaned === rLow || new RegExp(`\\b${rLow}\\b`).test(cleaned)) {
        return { kind: 'room', target: room.id };
      }
    }
  }

  return null;
}

export function clampHours(fromHour: number, toHour: number): { fromHour: number; toHour: number } | null {
  if (!Number.isFinite(fromHour) || !Number.isFinite(toHour)) return null;
  let f = Math.round(fromHour);
  let t = Math.round(toHour);
  if (f >= 1 && f <= 5) f += 12;
  if (t >= 1 && t <= 5) t += 12;
  f = Math.max(DAY_START_HOUR, Math.min(DAY_END_HOUR, f));
  t = Math.max(DAY_START_HOUR, Math.min(DAY_END_HOUR, t));
  if (f >= t) return null;
  return { fromHour: f, toHour: t };
}

/**
 * Validates raw JSON parsed from Gemini output. Never trusts unvalidated strings or hours.
 */
export function validateGeminiPayload(raw: unknown): ParseApiResponse {
  if (!raw || typeof raw !== 'object') {
    return {
      status: 'question',
      source: 'gemini',
      question: 'I could not understand that update. Which teacher or room is unavailable, and from what time?',
    };
  }

  const obj = raw as Record<string, unknown>;
  if (obj.needsClarification === true) {
    const q =
      typeof obj.question === 'string' && obj.question.trim().length > 0
        ? obj.question.trim()
        : 'Could you clarify which teacher or room is unavailable and from when?';
    return { status: 'question', source: 'gemini', question: q };
  }

  const items = Array.isArray(obj.disruptions) ? obj.disruptions : [];
  if (items.length === 0) {
    return {
      status: 'question',
      source: 'gemini',
      question:
        'Which teacher (Patil, Kulkarni, Joshi, Deshmukh) or room (301, 302, 303, Lab 1, Lab 2) is unavailable?',
    };
  }

  const validated: ParsedDisruptionItem[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawKind = rec.kind === 'teacher' || rec.kind === 'room' ? rec.kind : undefined;
    const rawTarget = typeof rec.target === 'string' ? rec.target : '';
    const norm = normalizeTargetName(rawKind, rawTarget);
    if (!norm) {
      return {
        status: 'question',
        source: 'gemini',
        question: `I don't recognize "${rawTarget || 'that resource'}". Known teachers: ${TEACHERS.join(', ')}. Known rooms: ${ROOMS.map((r) => r.label).join(', ')}.`,
      };
    }

    const rawFrom = typeof rec.fromHour === 'number' ? rec.fromHour : DAY_START_HOUR;
    const rawTo = typeof rec.toHour === 'number' ? rec.toHour : DAY_END_HOUR;
    const hours = clampHours(rawFrom, rawTo);
    if (!hours) {
      return {
        status: 'question',
        source: 'gemini',
        question: `The time range for ${norm.target} is outside today's schedule (10:00–13:00). Please clarify the time.`,
      };
    }

    validated.push({ kind: norm.kind, target: norm.target, fromHour: hours.fromHour, toHour: hours.toHour });
  }

  if (validated.length === 0) {
    return {
      status: 'question',
      source: 'gemini',
      question: 'Please name a teacher or room from today’s timetable and when they are unavailable.',
    };
  }

  const summary =
    typeof obj.summary === 'string' && obj.summary.trim().length > 0
      ? obj.summary.trim()
      : validated.map((d) => `${d.target} unavailable ${d.fromHour}:00–${d.toHour}:00`).join('; ');

  return {
    status: 'ok',
    source: 'gemini',
    disruptions: validated,
    summary,
  };
}

function to24Hour(hourStr: string, meridiem?: string): number {
  let h = parseInt(hourStr, 10);
  const m = meridiem?.toLowerCase();
  if (m === 'pm' && h < 12) h += 12;
  else if (!m && h >= 1 && h <= 5) h += 12;
  return h;
}

/**
 * Labelled deterministic rule-based parser used as fallback when Gemini is unavailable or fails.
 */
export function parseWithRules(text: string, note?: string): ParseApiResponse {
  const input = text.trim();
  if (!input) {
    return {
      status: 'question',
      source: 'rule-based',
      question: 'Please describe the disruption, e.g. "Patil sir is on leave after 11" or "Lab 2 PCs are down today".',
      note,
    };
  }

  const lower = input.toLowerCase();

  // Check for negation/availability uncertainty or gibberish
  const hasUnavailSignal =
    /\b(leave|absent|unavailable|not available|won't be|wont be|cannot|can't|cant|down|broken|issue|problem|out|sick|off|busy|not coming|missing|closed|maintenance|power|pc|pcs|repair|occupied)\b/.test(
      lower,
    );

  // Detect teachers
  const found: Array<{ kind: DisruptionKind; target: string }> = [];
  for (const teacher of TEACHERS) {
    const regex = new RegExp(`\\b${teacher.toLowerCase()}\\b`);
    if (regex.test(lower)) {
      found.push({ kind: 'teacher', target: teacher });
    }
  }
  // Detect rooms
  for (const room of ROOMS) {
    const compact = room.id.toLowerCase().replace(/\s+/g, '\\s*');
    const regex = new RegExp(`\\b${compact}\\b`);
    if (regex.test(lower)) {
      found.push({ kind: 'room', target: room.id });
    }
  }

  if (found.length === 0) {
    return {
      status: 'question',
      source: 'rule-based',
      question: `I couldn't find a matching teacher or room in "${input}". Known teachers: ${TEACHERS.join(', ')}. Known rooms: ${ROOMS.map((r) => r.label).join(', ')}.`,
      note,
    };
  }

  if (!hasUnavailSignal && !/\b(from|after|post|before|today|all day|\d{1,2})\b/.test(lower)) {
    return {
      status: 'question',
      source: 'rule-based',
      question: `Is ${found.map((f) => f.target).join(', ')} unavailable today, and from what time?`,
      note,
    };
  }

  // Parse time window
  let fromHour = DAY_START_HOUR;
  let toHour = DAY_END_HOUR;

  // Range: "11-12", "11 to 12", "between 11 and 12"
  const rangeMatch = lower.match(
    /(?:between\s+)?(\d{1,2})(?::00)?\s*(am|pm)?\s*(?:-|–|to|and)\s*(\d{1,2})(?::00)?\s*(am|pm)?/,
  );
  // After / post / from / starting / onwards
  const afterMatch = lower.match(
    /\b(?:after|post|from|starting(?:\s+at)?|since)\s+(\d{1,2})(?::00)?\s*(am|pm)?/,
  );
  const onwardsMatch = lower.match(/\b(\d{1,2})(?::00)?\s*(am|pm)?\s*(?:onwards|onward)\b/);
  // Before / till / until
  const beforeMatch = lower.match(/\b(?:before|till|until|up to|upto)\s+(\d{1,2})(?::00)?\s*(am|pm)?/);
  // Single slot "at 11"
  const atMatch = lower.match(/\bat\s+(\d{1,2})(?::00)?\s*(am|pm)?\b/);

  if (rangeMatch) {
    fromHour = to24Hour(rangeMatch[1], rangeMatch[2]);
    toHour = to24Hour(rangeMatch[3], rangeMatch[4]);
  } else if (afterMatch) {
    fromHour = to24Hour(afterMatch[1], afterMatch[2]);
    toHour = DAY_END_HOUR;
  } else if (onwardsMatch) {
    fromHour = to24Hour(onwardsMatch[1], onwardsMatch[2]);
    toHour = DAY_END_HOUR;
  } else if (beforeMatch) {
    fromHour = DAY_START_HOUR;
    toHour = to24Hour(beforeMatch[1], beforeMatch[2]);
  } else if (atMatch) {
    fromHour = to24Hour(atMatch[1], atMatch[2]);
    toHour = fromHour + 1;
  } else if (/\b(half day|morning|afternoon)\b/.test(lower)) {
    return {
      status: 'question',
      source: 'rule-based',
      question: `Could you give the exact time (10, 11, or 12) when ${found[0].target} is unavailable?`,
      note,
    };
  }

  const hours = clampHours(fromHour, toHour);
  if (!hours) {
    return {
      status: 'question',
      source: 'rule-based',
      question: `That time is outside today's timetable (10:00–13:00). From what hour is ${found[0].target} unavailable?`,
      note,
    };
  }

  const disruptions: ParsedDisruptionItem[] = found.map((f) => ({
    kind: f.kind,
    target: f.target,
    fromHour: hours.fromHour,
    toHour: hours.toHour,
  }));

  const summary = disruptions
    .map((d) => `${d.target} unavailable ${d.fromHour}:00–${d.toHour}:00`)
    .join('; ');

  return {
    status: 'ok',
    source: 'rule-based',
    disruptions,
    summary,
    note,
  };
}

