import React from 'react';

/**
 * Animated circular gauge for displaying a percentage value.
 * Uses SVG arcs for the track and fill.
 */
export default function EngagementGauge({ value = 0, size = 160, label = 'Score', color }) {
  const r = (size / 2) - 14;
  const circumference = 2 * Math.PI * r;
  const pct = Math.min(100, Math.max(0, value));
  const offset = circumference * (1 - pct / 100);

  const getColor = () => {
    if (color) return color;
    if (pct >= 75) return '#10b981';
    if (pct >= 50) return '#f59e0b';
    return '#ef4444';
  };

  const getLabel = () => {
    if (pct >= 75) return 'High';
    if (pct >= 50) return 'Medium';
    return 'Low';
  };

  const col = getColor();

  return (
    <div className="gauge-wrap">
      <svg
        className="gauge-svg"
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
      >
        {/* Glow filter */}
        <defs>
          <filter id="glow">
            <feGaussianBlur stdDeviation="3" result="coloredBlur" />
            <feMerge>
              <feMergeNode in="coloredBlur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Background track */}
        <circle
          cx={size / 2} cy={size / 2} r={r}
          fill="none"
          stroke="rgba(255,255,255,0.05)"
          strokeWidth={10}
        />

        {/* Value arc */}
        <circle
          cx={size / 2} cy={size / 2} r={r}
          fill="none"
          stroke={col}
          strokeWidth={10}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          filter="url(#glow)"
          style={{ transition: 'stroke-dashoffset 1s cubic-bezier(0.4,0,0.2,1), stroke 0.5s ease' }}
        />

        {/* Center text */}
        <text
          x={size / 2} y={size / 2 - 10}
          textAnchor="middle"
          fill="var(--text-primary)"
          fontSize={size < 120 ? 20 : 28}
          fontWeight="800"
          fontFamily="Inter, sans-serif"
        >
          {pct}%
        </text>
        <text
          x={size / 2} y={size / 2 + 12}
          textAnchor="middle"
          fill={col}
          fontSize={11}
          fontWeight="700"
          fontFamily="Inter, sans-serif"
        >
          {getLabel()}
        </text>
        <text
          x={size / 2} y={size / 2 + 28}
          textAnchor="middle"
          fill="var(--text-muted)"
          fontSize={9}
          fontFamily="Inter, sans-serif"
        >
          {label}
        </text>
      </svg>
    </div>
  );
}
