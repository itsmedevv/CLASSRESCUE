import type { RoomInfo, ScheduledSession, ScheduleState, TimeSlot } from './types';

export const DAY_START_HOUR = 10;
export const DAY_END_HOUR = 13;

export const TIME_SLOTS: TimeSlot[] = [
  { id: '10-11', start: 10, end: 11, label: '10:00–11:00' },
  { id: '11-12', start: 11, end: 12, label: '11:00–12:00' },
  { id: '12-13', start: 12, end: 13, label: '12:00–13:00' },
];

export const TEACHERS = ['Patil', 'Kulkarni', 'Joshi', 'Deshmukh'] as const;

export const ROOMS: RoomInfo[] = [
  { id: '301', label: 'Room 301', type: 'ordinary' },
  { id: '302', label: 'Room 302', type: 'ordinary' },
  { id: '303', label: 'Room 303', type: 'ordinary', isWaitingRoom: true },
  { id: 'Lab 1', label: 'Lab 1', type: 'lab' },
  { id: 'Lab 2', label: 'Lab 2', type: 'lab' },
];

export const ROOM_BY_ID: Record<string, RoomInfo> = Object.fromEntries(
  ROOMS.map((r) => [r.id, r]),
);

/**
 * Immutable free pool from the specification.
 * Vacated teachers and rooms are NEVER added here.
 */
export const BASE_FREE_TEACHER_SLOTS: Record<string, string[]> = {
  Joshi: ['10-11', '11-12'],
  Deshmukh: ['11-12', '12-13'],
  Kulkarni: ['12-13'],
  Patil: [],
};

/**
 * Immutable free room pool from the specification.
 * Vacated rooms (301, 302, Lab 2) are NEVER added here.
 */
export const BASE_FREE_ROOM_SLOTS: Record<string, string[]> = {
  '303': ['10-11', '11-12', '12-13'],
  'Lab 1': ['12-13'],
  '301': [],
  '302': [],
  'Lab 2': [],
};

export const SCHEDULE_ASSUMPTIONS: string[] = [
  'Teacher subject suitability: any free teacher can cover any subject for today’s emergency substitution.',
  'Room 303 is designated as the supervised waiting room for delayed (“No dead-end”) classes.',
  'A vacated room or teacher does NOT become free for other classes.',
  'Lab sessions must run in a lab room (Lab 1 or Lab 2).',
];

export function createInitialSessions(): ScheduledSession[] {
  return [
    {
      id: 'c1',
      classGroup: 'SY-A',
      subject: 'DSA',
      sessionType: 'lecture',
      slotId: '10-11',
      startHour: 10,
      endHour: 11,
      teacher: 'Patil',
      room: '301',
      original: { slotId: '10-11', startHour: 10, endHour: 11, teacher: 'Patil', room: '301' },
      status: 'ok',
      appliedReasons: [],
      fixHistory: [],
    },
    {
      id: 'c2',
      classGroup: 'SY-A',
      subject: 'DBMS Lab',
      sessionType: 'lab',
      slotId: '11-12',
      startHour: 11,
      endHour: 12,
      teacher: 'Kulkarni',
      room: 'Lab 2',
      original: { slotId: '11-12', startHour: 11, endHour: 12, teacher: 'Kulkarni', room: 'Lab 2' },
      status: 'ok',
      appliedReasons: [],
      fixHistory: [],
    },
    {
      id: 'c3',
      classGroup: 'SY-B',
      subject: 'DSA',
      sessionType: 'lecture',
      slotId: '11-12',
      startHour: 11,
      endHour: 12,
      teacher: 'Patil',
      room: '302',
      original: { slotId: '11-12', startHour: 11, endHour: 12, teacher: 'Patil', room: '302' },
      status: 'ok',
      appliedReasons: [],
      fixHistory: [],
    },
    {
      id: 'c4',
      classGroup: 'SY-B',
      subject: 'Maths',
      sessionType: 'lecture',
      slotId: '12-13',
      startHour: 12,
      endHour: 13,
      teacher: 'Joshi',
      room: '302',
      original: { slotId: '12-13', startHour: 12, endHour: 13, teacher: 'Joshi', room: '302' },
      status: 'ok',
      appliedReasons: [],
      fixHistory: [],
    },
  ];
}

export function createInitialState(): ScheduleState {
  return {
    sessions: createInitialSessions(),
    disruptions: [],
  };
}

export function formatRoomLabel(roomId: string): string {
  return ROOM_BY_ID[roomId]?.label ?? roomId;
}

export function formatSlotLabel(slotId: string): string {
  return TIME_SLOTS.find((s) => s.id === slotId)?.label ?? slotId;
}

export function formatHourRange(fromHour: number, toHour: number): string {
  return `${fromHour}:00–${toHour}:00`;
}

