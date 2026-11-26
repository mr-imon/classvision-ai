import React from 'react';
import { BEHAVIOR_EVENTS } from '../data/mockData';

const SEVERITY_CONFIG = {
  high:   { cls: 'high',   badge: 'badge-danger',  badgeLabel: 'HIGH'   },
  medium: { cls: 'medium', badge: 'badge-warning', badgeLabel: 'MEDIUM' },
  low:    { cls: 'low',    badge: 'badge-info',    badgeLabel: 'INFO'   },
};

const TYPE_ICONS = {
  drowsiness: '😴',
  phone: '📱',
  talking: '💬',
  gaze: '👁️',
  low_engagement: '📉',
  face_not_visible: '🚫',
};

function formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * Compact alert list.
 *
 * `alerts` holds real rows from `behavior_alerts`. When it is not supplied
 * the component falls back to the demo events so the legacy pages keep
 * working.
 */
export default function AlertFeed({ limit, alerts = null }) {
  const source = alerts && alerts.length ? alerts : BEHAVIOR_EVENTS;
  const events = limit ? source.slice(0, limit) : source;

  if (!events.length) {
    return (
      <div className="attendance-empty">
        No behaviour alerts recorded yet. Alerts are raised by the live session
        pipeline.
      </div>
    );
  }

  return (
    <div>
      {events.map((event) => {
        const cfg = SEVERITY_CONFIG[event.severity] || SEVERITY_CONFIG.low;
        const icon = event.icon || TYPE_ICONS[event.alert_type] || '•';
        const student = event.student || event.title || event.alert_type || 'Class';
        const label = event.event || event.message || '';
        const time = event.time || formatTime(event.event_time || event.created_at);
        return (
          <div key={event.id} className={`alert-item ${cfg.cls}`}>
            <span className="alert-icon">{icon}</span>
            <div className="alert-text">
              <strong>{student}</strong>
              <span>{label}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
              <span className={`badge ${cfg.badge}`}>{cfg.badgeLabel}</span>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{time}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
