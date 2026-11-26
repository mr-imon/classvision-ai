import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  acknowledgeAlert,
  acknowledgeAllAlerts,
  listAlerts,
} from '../services/alertService';

/**
 * Alert center.
 *
 * The rows come from `behavior_alerts`, which is written by the live session
 * pipeline. Acknowledging an alert is persisted so the badge in the sidebar
 * and the state on this page always agree.
 */

const SEVERITY_STATS = [
  { key: 'high', label: 'Critical', icon: '🔴', color: 'var(--accent-danger)' },
  { key: 'medium', label: 'Warning', icon: '🟠', color: 'var(--accent-warning)' },
  { key: 'low', label: 'Info', icon: '🔵', color: 'var(--accent-info)' },
];

const TYPE_GUIDE = [
  { icon: '😴', title: 'Drowsiness', text: 'Eye-closure proxy stayed low for several frames.' },
  { icon: '📱', title: 'Phone', text: 'A phone-like object was detected in the frame.' },
  { icon: '💬', title: 'Talking', text: 'Sustained mouth movement was observed.' },
  { icon: '👁️', title: 'Gaze', text: 'Gaze stayed away from the board or camera.' },
  { icon: '📉', title: 'Low engagement', text: 'The engagement indicator stayed low.' },
  { icon: '🚫', title: 'Face not visible', text: 'A registered student left the camera view.' },
];

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function AlertCenter() {
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('all');
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: loadError } = await listAlerts({ limit: 200 });
    if (loadError) setError(loadError.message);
    else setError(null);
    setAlerts(data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const stats = useMemo(() => {
    const open = alerts.filter((alert) => !alert.acknowledged);
    return {
      high: open.filter((alert) => alert.severity === 'high').length,
      medium: open.filter((alert) => alert.severity === 'medium').length,
      low: open.filter((alert) => alert.severity === 'low').length,
    };
  }, [alerts]);

  const visible = useMemo(() => {
    if (filter === 'all') return alerts;
    if (filter === 'open') return alerts.filter((alert) => !alert.acknowledged);
    return alerts.filter((alert) => alert.severity === filter);
  }, [alerts, filter]);

  async function handleAcknowledge(alertId) {
    setBusyId(alertId);
    const { error: ackError } = await acknowledgeAlert(alertId);
    if (ackError) setError(ackError.message);
    await load();
    setBusyId('');
  }

  async function handleAcknowledgeAll() {
    const { error: ackError } = await acknowledgeAllAlerts();
    if (ackError) setError(ackError.message);
    await load();
  }

  return (
    <div className="fade-in" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="grid-3">
        {SEVERITY_STATS.map((stat) => (
          <button
            key={stat.key}
            type="button"
            className="metric-card"
            style={{
              textAlign: 'left',
              cursor: 'pointer',
              border: filter === stat.key ? `1px solid ${stat.color}` : undefined,
              background: 'var(--bg-card)',
              fontFamily: 'inherit',
            }}
            onClick={() => setFilter(filter === stat.key ? 'all' : stat.key)}
          >
            <div className="metric-card-icon" style={{ background: `${stat.color}22`, color: stat.color }}>
              {stat.icon}
            </div>
            <div className="metric-value">{stats[stat.key]}</div>
            <div className="metric-label">{stat.label}</div>
          </button>
        ))}
      </div>

      <div className="card">
        <div className="section-header">
          <div>
            <div className="section-title">Behaviour alerts</div>
            <div className="section-subtitle">
              {visible.length} shown · {alerts.length} total
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {['all', 'open', 'high', 'medium', 'low'].map((value) => (
              <button
                key={value}
                type="button"
                className={`btn btn-sm ${filter === value ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setFilter(value)}
              >
                {value[0].toUpperCase() + value.slice(1)}
              </button>
            ))}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleAcknowledgeAll}
              disabled={!alerts.some((alert) => !alert.acknowledged)}
            >
              ✓ Acknowledge all
            </button>
          </div>
        </div>

        {error && (
          <div className="camera-message camera-message-error" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}

        {loading && alerts.length === 0 ? (
          <div className="attendance-empty">Loading alerts…</div>
        ) : visible.length === 0 ? (
          <div className="attendance-empty">
            No alerts match this filter. Alerts appear here when the live
            session observes a behaviour event.
          </div>
        ) : (
          visible.map((alert) => (
            <div className="alert-item" key={alert.id}>
              <span className="alert-icon">{alert.icon || '•'}</span>
              <div className="alert-text">
                <strong>{alert.student?.full_name || alert.title || 'Class'}</strong>
                <span>{alert.message || alert.alert_type}</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
                <span className={`badge badge-${alert.severity === 'high' ? 'danger' : alert.severity === 'medium' ? 'warning' : 'info'}`}>
                  {alert.severity}
                </span>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {formatTime(alert.event_time)}
                </span>
              </div>
              {!alert.acknowledged && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => handleAcknowledge(alert.id)}
                  disabled={busyId === alert.id}
                >
                  {busyId === alert.id ? '…' : '✓ ACK'}
                </button>
              )}
            </div>
          ))
        )}
      </div>

      <div className="card">
        <div className="section-title" style={{ marginBottom: 12 }}>
          Alert type guide
        </div>
        <div className="grid-3">
          {TYPE_GUIDE.map((item) => (
            <div key={item.title} style={{ display: 'flex', gap: 10 }}>
              <span style={{ fontSize: 18 }}>{item.icon}</span>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700 }}>{item.title}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                  {item.text}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
