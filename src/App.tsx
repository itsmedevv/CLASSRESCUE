import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Info,
  MessageSquareText,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  createInitialState,
  formatHourRange,
  formatRoomLabel,
  formatSlotLabel,
  SCHEDULE_ASSUMPTIONS,
  TIME_SLOTS,
} from './core/data';
import {
  addDisruptions,
  analyzeSchedule,
  applySuggestion,
  buildAllNotices,
} from './core/scheduler';
import { parseWithRules } from './core/parser';
import type {
  ClassGroup,
  ParseApiResponse,
  ScheduledSession,
  ScheduleState,
  SuggestionOption,
} from './core/types';

const DEMO_PROMPTS = [
  'Patil sir is on leave after 11',
  'Lab 2 PCs are down today',
  'Deshmukh is on leave',
  'Joshi sir is on leave',
];

const FREE_POOL_ITEMS = [
  'Joshi: 10–12',
  'Deshmukh: 11–13',
  'Kulkarni: 12–13',
  'Room 303: 10–13',
  'Lab 1: 12–13',
];

const CLASS_GROUPS: ClassGroup[] = ['SY-A', 'SY-B'];

interface HealthStatus {
  geminiConfigured: boolean;
  model: string;
}

function SessionCard({ session, isMobile }: { session: ScheduledSession; isMobile?: boolean }) {
  const teacherChanged = session.teacher !== session.original.teacher;
  const roomChanged = session.room !== session.original.room;
  const slotChanged = session.slotId !== session.original.slotId;
  const valueClass =
    session.status === 'unfixable'
      ? 'broken-val'
      : session.status === 'affected'
        ? 'warn-val'
        : 'new-val';

  const badge = (() => {
    switch (session.status) {
      case 'fixed':
        return <span className="pill pill-green">Updated</span>;
      case 'rescheduled':
        return <span className="pill pill-green">Rescheduled</span>;
      case 'affected':
        return <span className="pill pill-amber">Needs fix</span>;
      case 'unfixable':
        return <span className="pill pill-red">Unfixable</span>;
      default:
        return session.sessionType === 'lab' ? (
          <span className="pill pill-accent">Lab</span>
        ) : null;
    }
  })();

  return (
    <div className={`session-cell status-${session.status}`}>
      <div className="session-top">
        <span className="session-subject">
          {isMobile ? `${session.classGroup} · ` : ''}
          {session.subject}
        </span>
        {badge}
      </div>

      <div className="session-meta">
        {slotChanged && (
          <div className="meta-row">
            <span className="meta-key">Time</span>
            <span className="old-val">{session.original.slotId}</span>
            <span className="arrow-sep">→</span>
            <span className={valueClass}>{session.slotId}</span>
          </div>
        )}

        <div className="meta-row">
          <span className="meta-key">Teacher</span>
          {teacherChanged ? (
            <>
              <span className="old-val">{session.original.teacher}</span>
              <span className="arrow-sep">→</span>
              <span className={valueClass}>{session.teacher}</span>
            </>
          ) : (
            <span>{session.teacher}</span>
          )}
        </div>

        <div className="meta-row">
          <span className="meta-key">Room</span>
          {roomChanged ? (
            <>
              <span className="old-val">{formatRoomLabel(session.original.room)}</span>
              <span className="arrow-sep">→</span>
              <span className={valueClass}>{formatRoomLabel(session.room)}</span>
            </>
          ) : (
            <span>{formatRoomLabel(session.room)}</span>
          )}
        </div>

        {session.waiting && (
          <div className="meta-row" style={{ marginTop: 2 }}>
            <span className="pill pill-accent">
              Wait: {formatRoomLabel(session.waiting.room)} ({session.waiting.slotId})
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function WaitingCard({ session, isMobile }: { session: ScheduledSession; isMobile?: boolean }) {
  if (!session.waiting) return null;
  return (
    <div className="session-cell waiting-cell">
      <div className="session-top">
        <span className="session-subject">
          {isMobile ? `${session.classGroup} · ` : ''}
          {session.subject} (Waiting)
        </span>
        <span className="pill pill-accent">No dead-end</span>
      </div>
      <div className="session-meta">
        <div className="meta-row">
          <span className="meta-key">Original</span>
          <span className="old-val">
            {formatRoomLabel(session.original.room)} · {session.original.teacher}
          </span>
        </div>
        <div className="meta-row">
          <span className="meta-key">Wait in</span>
          <span className="new-val">{formatRoomLabel(session.waiting.room)}</span>
          <span>({session.waiting.slotId})</span>
        </div>
        <div className="meta-row">
          <span className="meta-key">Runs at</span>
          <span className="new-val">
            {session.slotId} · {formatRoomLabel(session.room)}
          </span>
        </div>
      </div>
    </div>
  );
}

export function App() {
  const [state, setState] = useState<ScheduleState>(() => createInitialState());
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [lastParse, setLastParse] = useState<ParseApiResponse | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: HealthStatus | null) => {
        if (data && typeof data.geminiConfigured === 'boolean') {
          setHealth(data);
        }
      })
      .catch(() => {
        setHealth({ geminiConfigured: false, model: 'rule-based' });
      });
  }, []);

  const analysis = useMemo(
    () => analyzeSchedule(state, { allowReschedule: true }),
    [state],
  );

  const noticeText = useMemo(
    () => buildAllNotices(analysis.sessions),
    [analysis.sessions],
  );

  const hasChangesOrIssues = useMemo(
    () => analysis.sessions.some((s) => s.status !== 'ok'),
    [analysis.sessions],
  );
  const hasPendingFixes = useMemo(
    () => analysis.sessions.some((s) => s.status === 'affected'),
    [analysis.sessions],
  );

  async function submitDisruption(textOverride?: string) {
    const query = (textOverride ?? input).trim();
    if (!query) {
      setLastParse({
        status: 'question',
        source: 'rule-based',
        question: 'Type a disruption, e.g. "Patil sir is on leave after 11".',
      });
      return;
    }

    setLoading(true);
    setActionError(null);
    setCopied(false);

    let parsed: ParseApiResponse;
    try {
      const res = await fetch('/api/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: query }),
      });
      if (!res.ok) {
        parsed = parseWithRules(query, 'Parser endpoint unavailable — used local rule-based parser.');
      } else {
        parsed = (await res.json()) as ParseApiResponse;
      }
    } catch {
      parsed = parseWithRules(query, 'Network issue — used local rule-based parser.');
    }

    setLastParse(parsed);
    setLoading(false);

    if (parsed.status === 'ok') {
      setState((prev) => addDisruptions(prev, parsed.disruptions, query, parsed.source));
      setInput('');
    }
  }

  function handleApprove(option: SuggestionOption) {
    setActionError(null);
    setCopied(false);
    const result = applySuggestion(state, option);
    if (!result.ok) {
      setActionError(`Rejected by clash checker: ${result.errors.join(' ')}`);
      return;
    }
    setState(result.state);
  }

  function handleReset() {
    setState(createInitialState());
    setInput('');
    setLastParse(null);
    setActionError(null);
    setCopied(false);
  }

  async function handleCopyNotice() {
    try {
      await navigator.clipboard.writeText(noticeText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setActionError('Could not copy automatically. Please select and copy the notice text.');
    }
  }

  function renderSlotCell(slotId: string, group: ClassGroup, isMobile = false) {
    const active = analysis.sessions.find((s) => s.slotId === slotId && s.classGroup === group);
    const waiting = analysis.sessions.find(
      (s) => s.waiting?.slotId === slotId && s.classGroup === group,
    );

    if (!active && !waiting) {
      return <div className="empty-slot">Free</div>;
    }

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {waiting && <WaitingCard session={waiting} isMobile={isMobile} />}
        {active && <SessionCard session={active} isMobile={isMobile} />}
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <div className="brand-icon" aria-hidden="true">
            <ShieldCheck size={24} />
          </div>
          <div>
            <h1>ClassRescue</h1>
            <p>Clash-checked college timetable disruption helper</p>
          </div>
        </div>

        <div className="header-actions">
          <span className={`pill ${health?.geminiConfigured ? 'pill-accent' : ''}`}>
            <Sparkles size={14} />
            {health?.geminiConfigured ? `AI: ${health.model}` : 'Rule-based parser ready'}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleReset}>
            <RotateCcw size={15} />
            Reset demo
          </button>
        </div>
      </header>

      {/* Disruption input card */}
      <section className="card" aria-label="Report a disruption">
        <div className="card-header" style={{ marginBottom: 10 }}>
          <div>
            <h2 className="card-title">Report a disruption</h2>
            <p className="card-subtitle">
              Describe who or what is unavailable today (24-hour time, 10:00–13:00). No time means all day.
            </p>
          </div>
        </div>

        <form
          className="disruption-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submitDisruption();
          }}
        >
          <input
            type="text"
            className="disruption-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder='e.g. "Patil sir is on leave after 11" or "Lab 2 PCs are down today"'
            aria-label="Disruption description"
            disabled={loading}
          />
          <button type="submit" className="btn btn-primary" disabled={loading}>
            <Send size={16} />
            {loading ? 'Checking…' : 'Check impact'}
          </button>
        </form>

        <div className="chip-row">
          <span className="chip-label">Quick try:</span>
          {DEMO_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              className="chip"
              onClick={() => {
                setInput(prompt);
                void submitDisruption(prompt);
              }}
              disabled={loading}
            >
              {prompt}
            </button>
          ))}
        </div>

        {lastParse && lastParse.status === 'question' && (
          <div className="feedback-box question" role="status">
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Please clarify — nothing changed:</strong> {lastParse.question}
              <div style={{ marginTop: 4, fontSize: '0.82rem', opacity: 0.85 }}>
                Parser: {lastParse.source === 'gemini' ? 'Gemini AI' : 'Rule-based fallback'}
                {lastParse.note ? ` · ${lastParse.note}` : ''}
              </div>
            </div>
          </div>
        )}

        {lastParse && lastParse.status === 'ok' && (
          <div className="feedback-box info" role="status">
            <Info size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Parsed:</strong> {lastParse.summary}
              <div style={{ marginTop: 4, fontSize: '0.82rem', opacity: 0.9 }}>
                Parser: {lastParse.source === 'gemini' ? 'Gemini AI' : 'Rule-based fallback'}
                {lastParse.note ? ` · ${lastParse.note}` : ''}
              </div>
            </div>
          </div>
        )}

        {actionError && (
          <div className="feedback-box error" role="alert">
            <XCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>{actionError}</div>
          </div>
        )}

        {state.disruptions.length > 0 && (
          <div className="active-disruptions">
            <span className="active-label">Active unavailability (kept):</span>
            {state.disruptions.map((d) => (
              <span key={d.id} className="pill pill-red">
                {d.kind === 'room' ? formatRoomLabel(d.target) : d.target} ·{' '}
                {formatHourRange(d.fromHour, d.toHour)}
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Where should I go? departure board (11–13) */}
      <section className="departure-board" aria-label="Where should I go departure board">
        <div className="departure-head">
          <div>
            <h2 className="departure-title">Where should I go?</h2>
            <p className="departure-subtitle">Live journey from 11:00 to 13:00</p>
          </div>
          <div className="departure-legend">
            <span className="legend-dot dot-green">Confirmed</span>
            <span className="legend-dot dot-amber">Waiting / Pending</span>
            <span className="legend-dot dot-red">No solution</span>
          </div>
        </div>

        <div className="departure-grid">
          {CLASS_GROUPS.map((group) => {
            const wait11 = analysis.sessions.find(
              (s) => s.classGroup === group && s.waiting?.slotId === '11-12',
            );
            const active11 = analysis.sessions.find(
              (s) => s.classGroup === group && s.slotId === '11-12',
            );
            const active12 = analysis.sessions.find(
              (s) => s.classGroup === group && s.slotId === '12-13',
            );

            const renderStep = (
              slotId: string,
              session: ScheduledSession | undefined,
              isWaiting: boolean,
              isFirst: boolean,
            ) => {
              if (!session) {
                return (
                  <div className="dep-step dep-free">
                    <div className="dep-step-top">
                      <span className="dep-badge">FREE</span>
                      <span className="dep-time">{formatSlotLabel(slotId)}</span>
                    </div>
                    <div className="dep-room dep-room-muted">—</div>
                    <div className="dep-detail">No class scheduled</div>
                  </div>
                );
              }

              if (isWaiting && session.waiting) {
                return (
                  <div className="dep-step dep-amber">
                    <div className="dep-step-top">
                      <span className="dep-badge">WAIT</span>
                      <span className="dep-time">{formatSlotLabel(session.waiting.slotId)}</span>
                    </div>
                    <div className="dep-room">{formatRoomLabel(session.waiting.room)}</div>
                    <div className="dep-detail">
                      <strong>{session.subject}</strong> · {session.teacher}
                    </div>
                  </div>
                );
              }

              if (session.status === 'unfixable') {
                return (
                  <div className="dep-step dep-red">
                    <div className="dep-step-top">
                      <span className="dep-badge">NO SOLUTION</span>
                      <span className="dep-time">{formatSlotLabel(session.slotId)}</span>
                    </div>
                    <div className="dep-room">—</div>
                    <div className="dep-detail">
                      <strong>{session.subject}</strong> · No teacher/room
                    </div>
                  </div>
                );
              }

              if (session.status === 'affected') {
                return (
                  <div className="dep-step dep-amber">
                    <div className="dep-step-top">
                      <span className="dep-badge">PLEASE WAIT</span>
                      <span className="dep-time">{formatSlotLabel(session.slotId)}</span>
                    </div>
                    <div className="dep-room">Fix pending</div>
                    <div className="dep-detail">
                      <strong>{session.subject}</strong> · Update shortly
                    </div>
                  </div>
                );
              }

              return (
                <div className="dep-step dep-green">
                  <div className="dep-step-top">
                    <span className="dep-badge">{isFirst ? 'GO NOW' : 'THEN GO'}</span>
                    <span className="dep-time">{formatSlotLabel(session.slotId)}</span>
                  </div>
                  <div className="dep-room">{formatRoomLabel(session.room)}</div>
                  <div className="dep-detail">
                    <strong>{session.subject}</strong> · {session.teacher}
                  </div>
                </div>
              );
            };

            const firstNode = wait11
              ? renderStep('11-12', wait11, true, true)
              : renderStep('11-12', active11, false, true);
            const secondNode = renderStep('12-13', active12, false, false);

            return (
              <div key={group} className="dep-card">
                <div className="dep-card-group">{group}</div>
                <div className="dep-journey">
                  {firstNode}
                  <div className="dep-arrow" aria-hidden="true">
                    →
                  </div>
                  {secondNode}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Affected classes & suggestions */}
      {analysis.resolutions.length > 0 && (
        <section className="card" aria-label="Affected classes and suggestions">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                <AlertTriangle size={19} color="#a16207" />
                Affected classes ({analysis.resolutions.length})
              </h2>
              <p className="card-subtitle">
                Every suggestion is verified by code checks for teacher, class, room, and room-type clashes.
              </p>
            </div>
          </div>

          <div className="resolution-list">
            {analysis.resolutions.map((res) => {
              const s = res.session;
              const isUnfixable = s.status === 'unfixable';
              return (
                <div
                  key={s.id}
                  className={`resolution-item ${isUnfixable ? 'unfixable' : ''}`}
                >
                  <div className="resolution-head">
                    <div>
                      <h3 className="resolution-title">
                        {s.classGroup} · {s.subject} ({formatSlotLabel(s.slotId)})
                      </h3>
                      <p className="issue-text">
                        Currently: {s.teacher} in {formatRoomLabel(s.room)} —{' '}
                        {res.reasonsAffected.join('; ')}
                      </p>
                    </div>
                    {isUnfixable ? (
                      <span className="pill pill-red">Unfixable — no solution</span>
                    ) : (
                      <span className="pill pill-amber">Pick an option</span>
                    )}
                  </div>

                  {isUnfixable ? (
                    <p style={{ margin: '8px 0 0', color: 'var(--red)', fontWeight: 600 }}>
                      {res.unfixableReason}
                    </p>
                  ) : (
                    <>
                      {res.sameSlotExhausted && (
                        <div className="pill pill-accent" style={{ marginBottom: 8 }}>
                          <Clock size={14} />
                          No same-slot fix exists — showing No dead-end waiting & reschedule options
                        </div>
                      )}
                      <div className="suggestion-grid">
                        {res.suggestions.map((opt) => (
                          <div key={opt.id} className="suggestion-card">
                            <div>
                              <p className="suggestion-title">{opt.title}</p>
                              <ul className="reason-list">
                                {opt.reasons.map((reason) => (
                                  <li key={reason}>
                                    <CheckCircle2 size={14} className="reason-icon" />
                                    <span>{reason}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>

                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 8,
                                flexWrap: 'wrap',
                              }}
                            >
                              <span className="pill pill-green">
                                <ShieldCheck size={13} />
                                Clash-checked
                              </span>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => handleApprove(opt)}
                              >
                                Approve fix
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Today's Timetable */}
      <section className="card" aria-label="Today's timetable">
        <div className="card-header">
          <div>
            <h2 className="card-title">Today’s timetable (24-hour)</h2>
            <p className="card-subtitle">
              Changed fields show old struck through and new in green. Unfixable classes are marked in red.
            </p>
          </div>
          {analysis.resolutions.length === 0 && state.disruptions.length > 0 && (
            <span className="pill pill-green">
              <CheckCircle2 size={14} />
              No active clashes
            </span>
          )}
        </div>

        {/* Desktop table */}
        <table className="timetable-desktop">
          <thead>
            <tr>
              <th>Time</th>
              <th>SY-A</th>
              <th>SY-B</th>
            </tr>
          </thead>
          <tbody>
            {TIME_SLOTS.map((slot) => (
              <tr key={slot.id}>
                <td className="time-col">{slot.label}</td>
                {CLASS_GROUPS.map((group) => (
                  <td key={group}>{renderSlotCell(slot.id, group, false)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>

        {/* Mobile stacked view */}
        <div className="timetable-mobile">
          {TIME_SLOTS.map((slot) => (
            <div key={slot.id} className="mobile-slot-group">
              <div className="mobile-slot-header">{slot.label}</div>
              <div className="mobile-slot-body">
                {CLASS_GROUPS.map((group) => {
                  const active = analysis.sessions.find(
                    (s) => s.slotId === slot.id && s.classGroup === group,
                  );
                  const waiting = analysis.sessions.find(
                    (s) => s.waiting?.slotId === slot.id && s.classGroup === group,
                  );
                  if (!active && !waiting) return null;
                  return (
                    <div key={group} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {waiting && <WaitingCard session={waiting} isMobile />}
                      {active && <SessionCard session={active} isMobile />}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Copyable student notice */}
      {hasChangesOrIssues && (
        <section className="card" aria-label="Student notice">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                <MessageSquareText size={19} color="#3730a3" />
                Student notice
                {hasPendingFixes && <span className="pill pill-amber">Not final</span>}
              </h2>
              <p className="card-subtitle">
                {hasPendingFixes
                  ? 'Draft notice — not final while fixes are awaiting approval.'
                  : 'Short message ready to paste into WhatsApp or email.'}
              </p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyNotice}>
              {copied ? <Check size={15} color="#15803d" /> : <Copy size={15} />}
              {copied ? 'Copied!' : 'Copy notice'}
            </button>
          </div>
          <pre className="notice-box">{noticeText}</pre>
        </section>
      )}

      {/* Free pool & assumptions */}
      <section className="info-grid">
        <div className="card">
          <h2 className="card-title" style={{ marginBottom: 10 }}>
            Free pool (fixed)
          </h2>
          <div className="pool-chips">
            {FREE_POOL_ITEMS.map((item) => (
              <span key={item} className="pill">
                {item}
              </span>
            ))}
          </div>
          <p className="card-subtitle" style={{ marginTop: 10 }}>
            Only these teachers and rooms may be used as replacements. Vacating a slot never frees the old teacher or room.
          </p>
        </div>

        <div className="card">
          <h2 className="card-title" style={{ marginBottom: 10 }}>
            Assumptions
          </h2>
          <ul className="info-list">
            {SCHEDULE_ASSUMPTIONS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
