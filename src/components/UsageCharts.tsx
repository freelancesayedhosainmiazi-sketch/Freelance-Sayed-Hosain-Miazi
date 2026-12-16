import React from 'react';
import type { DailyUsagePoint } from '../lib/types';

export const UsageDonutGauge: React.FC<{ percent: number; size?: number }> = ({
  percent,
  size = 112,
}) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const strokeWidth = 10;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <defs>
          <linearGradient id="osbd-donut-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#10B981" />
            <stop offset="55%" stopColor="#22D3EE" />
            <stop offset="100%" stopColor="#3B82F6" />
          </linearGradient>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(51, 65, 85, 0.55)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="url(#osbd-donut-grad)"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-all duration-500"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="font-display text-[22px] font-bold text-white leading-none tabular-nums">
          {clamped}%
        </span>
        <span className="text-[11px] text-slate-400 mt-1">Used</span>
      </div>
    </div>
  );
};

export const DailySparklineArea: React.FC<{ series: DailyUsagePoint[]; height?: number }> = ({
  series,
  height = 68,
}) => {
  const width = 320;
  const padX = 10;
  const padY = 10;
  const maxVal = Math.max(1, ...series.map((d) => d.tokens));
  const hasAny = series.some((d) => d.tokens > 0);

  const points = series.map((d, idx) => {
    const x =
      series.length > 1
        ? padX + (idx / (series.length - 1)) * (width - padX * 2)
        : width / 2;
    const normalized = hasAny ? d.tokens / maxVal : 0.08;
    const y = height - padY - normalized * (height - padY * 2);
    return { x, y, ...d };
  });

  const linePath = points
    .map((p, i) => {
      if (i === 0) return `M ${p.x} ${p.y}`;
      const prev = points[i - 1];
      const cx = (prev.x + p.x) / 2;
      return `C ${cx} ${prev.y}, ${cx} ${p.y}, ${p.x} ${p.y}`;
    })
    .join(' ');

  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x} ${height} L ${points[0].x} ${height} Z`
      : '';

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        style={{ height }}
        aria-label="7 day token usage trend"
      >
        <defs>
          <linearGradient id="osbd-area-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {areaPath && <path d={areaPath} fill="url(#osbd-area-fill)" />}
        {linePath && (
          <path
            d={linePath}
            fill="none"
            stroke="#38BDF8"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        )}
        {hasAny &&
          points.map((p, idx) =>
            p.tokens > 0 ? (
              <circle
                key={idx}
                cx={p.x}
                cy={p.y}
                r="3"
                fill="#E0F2FE"
                stroke="#2563EB"
                strokeWidth="1.5"
              />
            ) : null
          )}
      </svg>
      <div className="grid grid-cols-7 text-center mt-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
        {series.map((d) => (
          <span key={d.date} title={`${d.date}: ${d.tokens.toLocaleString()} tokens (${d.requests} req)`}>
            {d.day}
          </span>
        ))}
      </div>
    </div>
  );
};
