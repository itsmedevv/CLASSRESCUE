export type ClassGroup = 'SY-A' | 'SY-B';
export type SessionType = 'lecture' | 'lab';
export type RoomType = 'ordinary' | 'lab';
export type DisruptionKind = 'teacher' | 'room';

export interface TimeSlot {
  id: string;
  start: number;
  end: number;
  label: string;
}

export interface RoomInfo {
  id: string;
  label: string;
  type: RoomType;
  isWaitingRoom?: boolean;
}

export interface WaitingAssignment {
  slotId: string;
  startHour: number;
  endHour: number;
  room: string;
}

export interface SessionSnapshot {
  slotId: string;
  startHour: number;
  endHour: number;
  teacher: string;
  room: string;
  waiting?: WaitingAssignment;
}

export type SessionStatus = 'ok' | 'affected' | 'fixed' | 'rescheduled' | 'unfixable';

export interface ScheduledSession {
  id: string;
  classGroup: ClassGroup;
  subject: string;
  sessionType: SessionType;
  slotId: string;
  startHour: number;
  endHour: number;
  teacher: string;
  room: string;
  waiting?: WaitingAssignment;
  original: SessionSnapshot;
  previous?: SessionSnapshot;
  status: SessionStatus;
  appliedReasons: string[];
  /** Preserves original history label when a prior fix was overwritten. */
  fixHistory: Array<{ from: string; to: string; note: string }>;
}

export interface Disruption {
  id: string;
  kind: DisruptionKind;
  target: string;
  fromHour: number;
  toHour: number;
  rawText: string;
  source: 'gemini' | 'rule-based';
  createdAt: string;
}

export interface ParsedDisruptionItem {
  kind: DisruptionKind;
  target: string;
  fromHour: number;
  toHour: number;
}

export type ParseApiResponse =
  | {
      status: 'ok';
      source: 'gemini' | 'rule-based';
      disruptions: ParsedDisruptionItem[];
      summary: string;
      note?: string;
    }
  | {
      status: 'question';
      source: 'gemini' | 'rule-based';
      question: string;
      note?: string;
    };

export interface ClashCheckResult {
  ok: boolean;
  errors: string[];
}

export interface SuggestionOption {
  id: string;
  sessionId: string;
  kind: 'same-slot' | 'reschedule';
  newSlotId: string;
  newStartHour: number;
  newEndHour: number;
  newTeacher: string;
  newRoom: string;
  waiting?: WaitingAssignment;
  reasons: string[];
  title: string;
  summary: string;
  clashCheck: ClashCheckResult;
}

export interface ScheduleState {
  sessions: ScheduledSession[];
  disruptions: Disruption[];
}

export interface SessionResolution {
  session: ScheduledSession;
  reasonsAffected: string[];
  suggestions: SuggestionOption[];
  sameSlotExhausted: boolean;
  unfixableReason?: string;
}

