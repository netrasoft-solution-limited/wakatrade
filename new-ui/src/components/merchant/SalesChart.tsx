import { useState } from 'react';
import { formatNaira } from '../../lib/format';

export type SalesDay = {day: string;salesKobo: number;orders: number;};

const dayLabel = new Intl.DateTimeFormat('en-NG', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat('en-NG', { weekday: 'short', timeZone: 'UTC' });
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

/** ₦0, ₦12k, ₦1.2m: short axis labels. */
function shortNaira(n: number) {
  if (n >= 1_000_000) return `₦${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}m`;
  if (n >= 1_000) return `₦${Math.round(n / 1_000)}k`;
  return `₦${n}`;
}

/** A "nice" axis maximum (1, 2, 2.5 or 5 × 10ⁿ) at or above the largest bar. */
function niceMax(v: number) {
  if (v <= 0) return 1000;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 2.5, 5, 10].find((m) => m * p >= v) ?? 10) * p;
}

const W = 720;
const H = 220;
const PAD = { top: 12, right: 8, bottom: 26, left: 48 };

/**
 * Daily sales, one series: bars in the brand colour on a recessive grid, with a
 * hover/focus tooltip per day and a table for screen readers (dataviz method:
 * single hue, no legend for one series, 4px rounded data end, 2px gaps).
 */
export function SalesChart({ days }: {days: SalesDay[];}) {
  const [hover, setHover] = useState<number | null>(null);
  const values = days.map((d) => d.salesKobo / 100);
  const max = niceMax(Math.max(...values));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / days.length;
  const gap = 2;
  const barW = Math.max(2, Math.min(36, slot - gap));
  const y = (v: number) => PAD.top + plotH - v / max * plotH;
  const ticks = [0, max / 2, max];
  // Label every day for a week; about weekly for a month.
  const every = days.length <= 7 ? 1 : 7;
  const active = hover === null ? null : days[hover];

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Daily sales chart; the same figures are in the table below for screen readers">
        {ticks.map((t) =>
        <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="#e5e7eb" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-neutral-500 text-[11px]">{shortNaira(t)}</text>
          </g>
        )}
        {days.map((d, i) => {
          const v = values[i];
          const x = PAD.left + i * slot + (slot - barW) / 2;
          const top = y(v);
          const h = PAD.top + plotH - top;
          const r = Math.min(4, barW / 2, h);
          return (
            <g key={d.day}>
              {v > 0 &&
              // Rounded top, square base on the axis.
              <path
                d={`M${x},${top + r} q0,-${r} ${r},-${r} h${barW - 2 * r} q${r},0 ${r},${r} v${h - r} h-${barW} z`}
                className={`transition-opacity ${hover === null || hover === i ? 'opacity-100' : 'opacity-50'}`}
                fill="#16a08f" />

              }
              {i % every === (days.length - 1) % every &&
              <text x={x + barW / 2} y={H - 8} textAnchor="middle" className="fill-neutral-500 text-[11px]">
                  {days.length <= 7 ? weekday.format(asDate(d.day)) : dayLabel.format(asDate(d.day))}
                </text>
              }
              {/* Hit target: the whole column, bigger than the bar. */}
              <rect
                x={PAD.left + i * slot}
                y={PAD.top}
                width={slot}
                height={plotH}
                fill="transparent"
                tabIndex={0}
                aria-label={`${dayLabel.format(asDate(d.day))}: ${formatNaira(v)}, ${d.orders} ${d.orders === 1 ? 'order' : 'orders'}`}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                className="outline-none" />

            </g>);

        })}
        <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + plotH} y2={PAD.top + plotH} stroke="#d1d5db" strokeWidth={1} />
      </svg>

      {active && hover !== null &&
      <div
        // Centred over the bar, but kept inside the chart at either edge.
        className={`pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-lg border border-line bg-white px-3 py-2 text-xs shadow-lg ${
        hover / days.length > 0.75 ? '-translate-x-full' : hover / days.length < 0.25 ? '' : '-translate-x-1/2'}`}
        style={{ left: `${(PAD.left + hover * slot + slot / 2) / W * 100}%` }}>

          <p className="font-medium text-ink">{weekday.format(asDate(active.day))}, {dayLabel.format(asDate(active.day))}</p>
          <p className="mt-0.5 tabular-nums text-neutral-700">{formatNaira(active.salesKobo / 100)} · {active.orders} {active.orders === 1 ? 'order' : 'orders'}</p>
        </div>
      }

      <table className="sr-only">
        <caption>Sales by day</caption>
        <thead><tr><th>Day</th><th>Sales</th><th>Orders</th></tr></thead>
        <tbody>
          {days.map((d) =>
          <tr key={d.day}><td>{dayLabel.format(asDate(d.day))}</td><td>{formatNaira(d.salesKobo / 100)}</td><td>{d.orders}</td></tr>
          )}
        </tbody>
      </table>
    </div>);

}
