import React from 'react';

export default function MetricCard({ icon, label, value, unit = '', delta, deltaDir = 'up', color = '#3b82f6', bg = 'rgba(59,130,246,0.1)', subtitle }) {
  return (
    <div className="metric-card fade-in">
      <div className="metric-card-icon" style={{ background: bg }}>
        <span style={{ fontSize: 20 }}>{icon}</span>
      </div>
      <div className="metric-value" style={{ color }}>
        {value}<span style={{ fontSize: 16, fontWeight: 600, color: 'var(--text-secondary)', marginLeft: 2 }}>{unit}</span>
      </div>
      <div className="metric-label">{label}</div>
      {subtitle && (
        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{subtitle}</div>
      )}
      {delta !== undefined && (
        <div className={`metric-delta ${deltaDir}`}>
          <span>{deltaDir === 'up' ? '↑' : '↓'}</span>
          <span>{delta}</span>
          <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>vs last session</span>
        </div>
      )}
    </div>
  );
}
