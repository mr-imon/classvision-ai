import React from 'react';

/**
 * Present / absent / late / unknown counters.
 *
 * The numbers come from the session attendance rows in Supabase, which is
 * the authoritative de-duplicated set: a student is counted once per session
 * no matter how often the camera saw them.
 */

const CARDS = [
  { key: 'present', label: 'Present', tone: 'success', icon: '✓' },
  { key: 'late', label: 'Late', tone: 'warning', icon: '⏱' },
  { key: 'absent', label: 'Absent', tone: 'danger', icon: '✕' },
  { key: 'unknown', label: 'Unknown', tone: 'purple', icon: '?' },
];

export default function AttendanceCounters({
  counters = {},
  facesDetected = 0,
  averageEngagement = null,
  compact = false,
}) {
  const expected = counters.expected || 0;
  const marked = (counters.present || 0) + (counters.late || 0);

  return (
    <div className={`attendance-counters${compact ? ' attendance-counters-compact' : ''}`}>
      {CARDS.map((card) => (
        <div className={`attendance-counter attendance-counter-${card.tone}`} key={card.key}>
          <div className="attendance-counter-icon">{card.icon}</div>
          <div className="attendance-counter-body">
            <div className="attendance-counter-value">{counters[card.key] ?? 0}</div>
            <div className="attendance-counter-label">{card.label}</div>
          </div>
        </div>
      ))}

      <div className="attendance-counter attendance-counter-info">
        <div className="attendance-counter-icon">◎</div>
        <div className="attendance-counter-body">
          <div className="attendance-counter-value">
            {marked}
            <span className="attendance-counter-total">/{expected || '—'}</span>
          </div>
          <div className="attendance-counter-label">Counted</div>
        </div>
      </div>

      <div
        className={`attendance-counter attendance-counter-info${
          facesDetected > 0 ? ' attendance-counter-faces-active' : ''
        }`}
      >
        <div className="attendance-counter-icon" style={{ position: 'relative' }}>
          ◉
          {facesDetected > 0 && (
            <span className="attendance-counter-faces-dot" />
          )}
        </div>
        <div className="attendance-counter-body">
          <div
            className="attendance-counter-value"
            style={facesDetected > 0 ? { color: 'var(--accent-info)' } : {}}
          >
            {facesDetected ?? 0}
          </div>
          <div className="attendance-counter-label">Faces in view</div>
        </div>
      </div>

      {averageEngagement != null && (
        <div className="attendance-counter attendance-counter-info">
          <div className="attendance-counter-icon">▲</div>
          <div className="attendance-counter-body">
            <div className="attendance-counter-value">
              {Math.round(averageEngagement)}
              <span className="attendance-counter-total">%</span>
            </div>
            <div className="attendance-counter-label">Mean indicator</div>
          </div>
        </div>
      )}
    </div>
  );
}
