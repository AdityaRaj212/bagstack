'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { CategoryIcon } from './CategoryIcon';
import { formatShortRupees, formatWhole } from '@/lib/money';

export interface ChartSeries {
  name: string;
  color: string;
}

export interface ChartPoint {
  key: string;
  /** Under the axis. An empty label leaves a gap, which keeps a long run of days readable. */
  label: string;
  /** Heading of the tooltip. */
  title: string;
  /** Minor units, one per series. */
  values: number[];
  /** One more line in the tooltip, e.g. what was kept. */
  note?: { label: string; value: number };
}

/** Round steps above the largest value: 1, 2 or 5 times a power of ten rupees. */
export function axisTicks(maxMinor: number): number[] {
  const max = Number.isFinite(maxMinor) && maxMinor > 0 ? maxMinor : 100;
  const rough = Math.max(100, max / 3);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.round([1, 2, 5, 10].map(factor => factor * power).find(candidate => candidate >= rough)!);
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, index) => index * step);
}

const axisLabel = (value: number) => formatShortRupees(value).replace('+', '');

/** Vertical bars from a zero baseline, with an exact amount for each on hover, tap or focus. */
export const BarChart: React.FC<{ label: string; series: ChartSeries[]; points: ChartPoint[]; height?: number; /** Key of the picked point. With `onSelect`, bars work as buttons. */ selected?: string; onSelect?: (key: string) => void }> = ({ label, series, points, height = 208, selected, onSelect }) => {
  const [active, setActive] = useState<number | null>(null);
  const safe = (value: number) => (Number.isFinite(value) ? Math.max(0, value) : 0);
  const ticks = axisTicks(points.reduce((max, point) => Math.max(max, ...point.values.map(safe)), 0));
  const top = ticks[ticks.length - 1];
  const shown = active === null ? undefined : points[active];
  const dense = points.length > 12;

  return (
    <div className={`chart ${active !== null ? 'is-reading' : ''} ${dense ? 'chart-dense' : points.length > 8 ? 'chart-tight' : ''}`} role="group" aria-label={label}>
      <div className="chart-axis" aria-hidden style={{ height }}>
        <span className="chart-axis-size">{ticks.map(axisLabel).reduce((a, b) => (b.length > a.length ? b : a), '')}</span>
        {ticks.map(tick => <span key={tick} className="num" style={{ bottom: `${(tick / top) * 100}%` }}>{axisLabel(tick)}</span>)}
      </div>
      <div className="chart-plot" style={{ height }} onMouseLeave={() => setActive(null)}>
        {ticks.map(tick => <div key={tick} className={`chart-grid ${tick === 0 ? 'chart-grid-base' : ''}`} style={{ bottom: `${(tick / top) * 100}%` }} />)}
        <div className="chart-bars">
          {points.map((point, index) => (
            <div
              key={point.key}
              className={`chart-slot ${shown === point ? 'is-active' : ''}`}
              data-selected={selected === point.key || undefined}
              tabIndex={0}
              role={onSelect ? 'button' : 'img'}
              aria-pressed={onSelect ? selected === point.key : undefined}
              onKeyDown={event => {
                if (!onSelect || (event.key !== 'Enter' && event.key !== ' ')) return;
                event.preventDefault();
                onSelect(point.key);
              }}
              aria-label={`${point.title}: ${series.map((item, i) => `${item.name} ${formatWhole(safe(point.values[i]))}`).join(', ')}`}
              onMouseEnter={() => setActive(index)}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(null)}
              onClick={() => { setActive(index); onSelect?.(point.key); }}
            >
              {series.map((item, i) => (
                <div
                  key={item.name}
                  className="chart-bar"
                  style={{ '--dot': item.color, '--i': dense ? index / 3 : index, height: `${(safe(point.values[i]) / top) * 100}%`, minHeight: safe(point.values[i]) > 0 ? 2 : 0 } as React.CSSProperties}
                />
              ))}
              {shown === point && (
                <div className={`chart-tip ${index < points.length * 0.25 ? 'chart-tip-start' : index >= points.length * 0.75 ? 'chart-tip-end' : ''}`} style={{ bottom: 'auto', top: 0 }}>
                  <div className="strong" style={{ marginBottom: '0.125rem' }}>{point.title}</div>
                  {series.map((item, i) => (
                    <div key={item.name} className="spread">
                      <span className="secondary">{item.name}</span>
                      <span className="num">{formatWhole(safe(point.values[i]))}</span>
                    </div>
                  ))}
                  {point.note && (
                    <div className="spread">
                      <span className="secondary">{point.note.label}</span>
                      <span className="num strong">{formatWhole(point.note.value)}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="chart-labels" aria-hidden>
        {points.map(point => <span key={point.key} data-selected={selected === point.key || undefined}>{point.label}</span>)}
      </div>
    </div>
  );
};

export const Legend: React.FC<{ series: ChartSeries[] }> = ({ series }) => (
  <div className="legend">
    {series.map(item => (
      <span key={item.name}><i style={{ '--dot': item.color } as React.CSSProperties} />{item.name}</span>
    ))}
  </div>
);

/* ---------- Blocks sized by amount ---------- */

export interface Block { id: string; name: string; total: number; percentage: number; icon?: string; color?: string; href?: string }
interface Box { x: number; y: number; w: number; h: number }

/** Squarified treemap: fills a box with one rectangle per value, each as close to a square as it can be. Values come largest first. */
export function layOutBlocks(values: number[], width: number, height: number): Box[] {
  const sum = values.reduce((total, value) => total + value, 0);
  if (sum <= 0) return values.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
  const areas = values.map(value => (value / sum) * width * height);
  const worst = (row: number[], side: number) => {
    const total = row.reduce((a, b) => a + b, 0);
    return Math.max((side * side * row[0]) / (total * total), (total * total) / (side * side * row[row.length - 1]));
  };
  const boxes: Box[] = [];
  let [x, y, w, h] = [0, 0, width, height];
  for (let start = 0; start < areas.length;) {
    const side = Math.min(w, h);
    let end = start + 1;
    while (end < areas.length && worst(areas.slice(start, end + 1), side) <= worst(areas.slice(start, end), side)) end += 1;
    const row = areas.slice(start, end);
    const thick = row.reduce((a, b) => a + b, 0) / side;
    let along = 0;
    for (const area of row) {
      const length = area / thick;
      boxes.push(w >= h ? { x, y: y + along, w: thick, h: length } : { x: x + along, y, w: length, h: thick });
      along += length;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    start = end;
  }
  return boxes;
}

const MOST_BLOCKS = 8;

/** Where the money went, with every category as big as its share. Blocks with a link open what is behind them. */
export const SpendingBlocks: React.FC<{ items: Block[]; height?: number }> = ({ items, height = 264 }) => {
  const box = useRef<HTMLUListElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(1, entry.contentRect.width)));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  const spent = items.filter(item => item.total > 0).sort((a, b) => b.total - a.total);
  const rest = spent.slice(MOST_BLOCKS - 1);
  const shown: Block[] = spent.length <= MOST_BLOCKS ? spent : [
    ...spent.slice(0, MOST_BLOCKS - 1),
    { id: 'rest', name: `${rest.length} more`, total: rest.reduce((sum, item) => sum + item.total, 0), percentage: rest.reduce((sum, item) => sum + item.percentage, 0) },
  ].sort((a, b) => b.total - a.total);
  const boxes = layOutBlocks(shown.map(item => item.total), width, height);

  return (
    <ul ref={box} className="blocks" style={{ height }}>
      {shown.map((item, index) => {
        const { x, y, w, h } = boxes[index];
        const roomy = w > 104 && h > 92;
        const body = (
          <>
            {roomy && <CategoryIcon icon={item.icon} color={item.color} size={34} />}
            <span className="block-text">
              {w > 58 && h > 38 && <span className="block-name">{item.name}</span>}
              {w > 76 && h > 56 && <span className={`num strong ${roomy ? 'block-amount' : ''}`}>{formatWhole(item.total)}</span>}
              {roomy && <span className="num small block-share">{item.percentage}%</span>}
            </span>
          </>
        );
        const props = {
          className: `block ${roomy ? '' : 'block-tight'}`,
          title: `${item.name}: ${formatWhole(item.total)}, ${item.percentage}%`,
          'aria-label': `${item.name}: ${formatWhole(item.total)}, ${item.percentage}%`,
        };
        return (
          <li key={item.id} style={{ left: `${(x / width) * 100}%`, top: y, width: `${(w / width) * 100}%`, height: h, '--dot': item.color ?? 'var(--text-muted)', '--i': index } as React.CSSProperties}>
            {item.href ? <Link href={item.href} {...props}>{body}</Link> : <div role="img" {...props}>{body}</div>}
          </li>
        );
      })}
    </ul>
  );
};

/* Used when a category has no colour of its own */
const DONUT_PALETTE = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', '#7a5bb0', '#2b8c99', '#b0508a', '#6f7d3c', '#64748b'];

/** Share of a total by category or tag. The list beside it carries the names, so colour is never the only cue. */
export function ExpenseDonutChart({ items, totalSpend, analyticsLabel, hoveredId, onHover }: {
  items: Array<{ id: string; name: string; total: number; percentage: number; color?: string; count?: number }>;
  totalSpend: number;
  analyticsLabel: string;
  hoveredId: string | null;
  onHover: (id: string | null) => void;
}) {
  const cx = 110;
  const cy = 110;
  const rIn = 66;
  const rOutDefault = 90;
  const rOutHover = 95;

  const slices = useMemo(
    () => (items || [])
      .filter(item => (item?.total || 0) > 0)
      .map((item, index) => ({
        id: item.id || `slice_${index}`,
        name: item.name || 'Uncategorized',
        total: item.total,
        percentage: Number.isFinite(item.percentage) ? item.percentage : 0,
        color: item.color || DONUT_PALETTE[index % DONUT_PALETTE.length],
      })),
    [items]
  );
  const totalSum = slices.reduce((sum, slice) => sum + slice.total, 0);

  const angles = slices.map((slice, index) => {
    const before = slices.slice(0, index).reduce((sum, item) => sum + item.total, 0);
    return { ...slice, startAngle: (before / totalSum) * 360, endAngle: ((before + slice.total) / totalSum) * 360 };
  });

  const toRad = (deg: number) => ((deg - 90) * Math.PI) / 180;

  const getPath = (startAngle: number, endAngle: number, isHovered: boolean) => {
    const rOut = isHovered ? rOutHover : rOutDefault;
    const sweep = endAngle - startAngle;

    if (sweep >= 359.9) {
      return `
        M ${cx} ${cy - rOut}
        A ${rOut} ${rOut} 0 1 1 ${cx - 0.01} ${cy - rOut}
        L ${cx - 0.01} ${cy - rIn}
        A ${rIn} ${rIn} 0 1 0 ${cx} ${cy - rIn}
        Z
      `;
    }

    const gap = slices.length > 1 ? Math.min(1.5, Math.max(0, sweep * 0.1)) : 0;
    const actualStart = startAngle + gap / 2;
    const actualEnd = Math.max(actualStart + 0.05, endAngle - gap / 2);

    const x1 = cx + rOut * Math.cos(toRad(actualStart));
    const y1 = cy + rOut * Math.sin(toRad(actualStart));
    const x2 = cx + rOut * Math.cos(toRad(actualEnd));
    const y2 = cy + rOut * Math.sin(toRad(actualEnd));

    const x3 = cx + rIn * Math.cos(toRad(actualEnd));
    const y3 = cy + rIn * Math.sin(toRad(actualEnd));
    const x4 = cx + rIn * Math.cos(toRad(actualStart));
    const y4 = cy + rIn * Math.sin(toRad(actualStart));

    const largeArc = (actualEnd - actualStart) > 180 ? 1 : 0;

    return `
      M ${x1} ${y1}
      A ${rOut} ${rOut} 0 ${largeArc} 1 ${x2} ${y2}
      L ${x3} ${y3}
      A ${rIn} ${rIn} 0 ${largeArc} 0 ${x4} ${y4}
      Z
    `;
  };

  if (slices.length === 0) {
    return (
      <svg viewBox="0 0 220 220" className="donut" role="img" aria-label="No expenses">
        <circle cx={cx} cy={cy} r={78} fill="none" stroke="var(--chart-track)" strokeWidth="24" />
        <text x={cx} y={cy + 5} textAnchor="middle" fill="var(--text-muted)" fontSize="13">No expenses</text>
      </svg>
    );
  }

  const active = slices.find(slice => slice.id === hoveredId);
  const name = active && (active.name.length > 17 ? `${active.name.slice(0, 16)}…` : active.name);

  return (
    <svg viewBox="0 0 220 220" className="donut" role="img" aria-label={`Expenses by ${analyticsLabel.toLowerCase()}`}>
      {angles.map(slice => (
        <path
          key={slice.id}
          d={getPath(slice.startAngle, slice.endAngle, slice.id === hoveredId)}
          // Pulled a little towards the text colour so that any mix of chosen colours sits together
          style={{ fill: `color-mix(in oklab, ${slice.color} 86%, var(--text-muted))`, opacity: hoveredId && slice.id !== hoveredId ? 0.35 : 1 }}
          onMouseEnter={() => onHover(slice.id)}
          onMouseLeave={() => onHover(null)}
        />
      ))}
      <text x={cx} y={cy - 12} textAnchor="middle" fill="var(--text-muted)" fontSize="11">{name ?? 'Total spent'}</text>
      <text x={cx} y={cy + 10} textAnchor="middle" fill="var(--text-primary)" fontSize="18" fontWeight="600">{formatWhole(active ? active.total : totalSpend || totalSum)}</text>
      <text x={cx} y={cy + 28} textAnchor="middle" fill="var(--text-muted)" fontSize="11">
        {active ? `${active.percentage}%` : `${slices.length} ${slices.length === 1 ? analyticsLabel.toLowerCase() : analyticsLabel === 'Category' ? 'categories' : 'tags'}`}
      </text>
    </svg>
  );
}
