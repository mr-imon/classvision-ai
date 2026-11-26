import React, { useState, useEffect } from 'react';
import {
  XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Area, AreaChart, ReferenceLine
} from 'recharts';
import { ENGAGEMENT_TIMELINE } from '../data/mockData';

const CustomTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div style={{
      background: 'var(--bg-800)', border: '1px solid var(--border)',
      borderRadius: 10, padding: '12px 16px', boxShadow: 'var(--shadow-lg)'
    }}>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>{label}</div>
      {payload.map((p, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <div style={{ width: 8, height: 8, borderRadius: '50%', background: p.color }} />
          <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{p.name}:</span>
          <span style={{ fontSize: 13, fontWeight: 700, color: p.color }}>{p.value}%</span>
        </div>
      ))}
    </div>
  );
};

export default function EngagementChart({ height = 220, data: providedData = null, live = true }) {
  const [data, setData] = useState(providedData || ENGAGEMENT_TIMELINE);

  // A caller can push its own series (for example the live session feed).
  // When it does, the simulated drift is switched off.
  useEffect(() => {
    if (providedData) setData(providedData);
  }, [providedData]);

  // Simulate live data update
  useEffect(() => {
    if (providedData || !live) return undefined;
    const interval = setInterval(() => {
      setData(prev => {
        const newPoint = {
          time: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
          avg: Math.max(45, Math.min(95, (prev[prev.length - 1]?.avg || 70) + (Math.random() * 10 - 5))),
          high: 0,
          low: 0,
        };
        newPoint.high = Math.min(100, newPoint.avg + Math.random() * 15);
        newPoint.low  = Math.max(20, newPoint.avg - Math.random() * 20);
        return [...prev.slice(-11), newPoint];
      });
    }, 5000);
    return () => clearInterval(interval);
  }, [providedData, live]);

  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
        <defs>
          <linearGradient id="avgGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%"  stopColor="#3b82f6" stopOpacity={0.3} />
            <stop offset="95%" stopColor="#3b82f6" stopOpacity={0}   />
          </linearGradient>
          <linearGradient id="highGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%"  stopColor="#10b981" stopOpacity={0.15} />
            <stop offset="95%" stopColor="#10b981" stopOpacity={0}    />
          </linearGradient>
          <linearGradient id="lowGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%"  stopColor="#ef4444" stopOpacity={0.1} />
            <stop offset="95%" stopColor="#ef4444" stopOpacity={0}   />
          </linearGradient>
        </defs>

        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
        <XAxis
          dataKey="time"
          tick={{ fontSize: 10, fill: 'var(--text-muted)', fontFamily: 'Inter' }}
          axisLine={false} tickLine={false}
        />
        <YAxis
          domain={[20, 100]}
          tick={{ fontSize: 10, fill: 'var(--text-muted)', fontFamily: 'Inter' }}
          axisLine={false} tickLine={false}
          tickFormatter={v => `${v}%`}
        />
        <Tooltip content={<CustomTooltip />} />
        <ReferenceLine y={70} stroke="rgba(59,130,246,0.3)" strokeDasharray="4 4" label={{ value: 'Target 70%', fill: 'rgba(59,130,246,0.6)', fontSize: 10, position: 'right' }} />

        <Area type="monotone" dataKey="high" name="Peak"    fill="url(#highGrad)" stroke="#10b981" strokeWidth={1} dot={false} strokeDasharray="4 2" />
        <Area type="monotone" dataKey="avg"  name="Average" fill="url(#avgGrad)"  stroke="#3b82f6" strokeWidth={2.5} dot={false} activeDot={{ r: 5, fill: '#3b82f6', stroke: 'white', strokeWidth: 2 }} />
        <Area type="monotone" dataKey="low"  name="Low"     fill="url(#lowGrad)"  stroke="#ef4444" strokeWidth={1} dot={false} strokeDasharray="4 2" />
      </AreaChart>
    </ResponsiveContainer>
  );
}
