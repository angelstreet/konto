import { useEffect, useMemo, useRef, useState } from 'react';

interface Point {
  year: number;
  value: number;
}

interface Props {
  points: Point[];
  /** Formats a remaining-balance value for the tooltip. */
  formatValue: (value: number) => string;
  /** Label under the tooltip value (e.g. "Capital restant dû"). */
  valueLabel: string;
  /** Screen-reader description of the curve. */
  ariaLabel: string;
  /** Blur the tooltip value and hide the axis amounts when amounts are hidden. */
  hidden?: boolean;
  /** Formats a remaining-balance value for the short y-axis tick labels. */
  formatAxis: (value: number) => string;
}

interface Geometry {
  W: number;
  H: number;
  L: number;
  R: number;
  T: number;
  B: number;
  plotH: number;
  yMax: number;
  step: number;
  divisions: number;
  pts: { x: number; y: number; year: number; value: number }[];
  line: string;
  area: string;
  yTicks: { y: number; value: number }[];
  xTicks: { x: number; year: number }[];
}

function display(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
  const normalized = raw / magnitude;
  let nice: number;
  if (normalized <= 1) nice = 1;
  else if (normalized <= 1.5) nice = 1.5;
  else if (normalized <= 2) nice = 2;
  else if (normalized <= 2.5) nice = 2.5;
  else if (normalized <= 3) nice = 3;
  else if (normalized <= 4) nice = 4;
  else if (normalized <= 5) nice = 5;
  else if (normalized <= 6) nice = 6;
  else if (normalized <= 8) nice = 8;
  else nice = 10;
  return nice * magnitude;
}

/** Monotone cubic Hermite path (Fritsch–Carlson): smooth, no overshoot. */
function monotonePath(pts: { x: number; y: number }[]): string {
  const n = pts.length;
  if (n === 0) return '';
  if (n === 1) return `M${display(pts[0].x)},${display(pts[0].y)}`;
  if (n === 2) {
    return `M${display(pts[0].x)},${display(pts[0].y)} L${display(pts[1].x)},${display(pts[1].y)}`;
  }
  const dx: number[] = [];
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1].x - pts[i].x;
    slopes[i] = (pts[i + 1].y - pts[i].y) / dx[i];
  }
  const tangents = new Array<number>(n);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      tangents[i] = (w1 + w2) / (w1 / slopes[i - 1] + w2 / slopes[i]);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    if (slopes[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / slopes[i];
      const b = tangents[i + 1] / slopes[i];
      const s = a * a + b * b;
      if (s > 9) {
        const tau = 3 / Math.sqrt(s);
        tangents[i] = tau * a * slopes[i];
        tangents[i + 1] = tau * b * slopes[i];
      }
    }
  }
  let d = `M${display(pts[0].x)},${display(pts[0].y)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d +=
      ` C${display(pts[i].x + h)},${display(pts[i].y + tangents[i] * h)}` +
      ` ${display(pts[i + 1].x - h)},${display(pts[i + 1].y - tangents[i + 1] * h)}` +
      ` ${display(pts[i + 1].x)},${display(pts[i + 1].y)}`;
  }
  return d;
}

export default function LoanAmortizationChart({ points, formatValue, formatAxis, valueLabel, ariaLabel, hidden }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<{ index: number; left: number; top: number } | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A new curve or a resize invalidates the pointer position.
  useEffect(() => { setHover(null); }, [points, width]);

  const geom = useMemo<Geometry | null>(() => {
    if (points.length === 0) return null;
    const W = Math.max(320, Math.floor(width || 900));
    const H = 264;
    const R = 16;
    const T = 16;
    const B = 30;

    let maxVal = 1;
    for (const point of points) if (point.value > maxVal) maxVal = point.value;
    const step = niceStep(maxVal / 4);
    const divisions = Math.max(1, Math.ceil(maxVal / step));
    const yMax = step * divisions;
    const tickLabels: string[] = [];
    for (let i = 0; i <= divisions; i++) tickLabels.push(formatAxis(step * i));
    const labelChars = tickLabels.reduce((max, label) => Math.max(max, label.length), 0);
    const L = Math.min(104, Math.max(58, Math.ceil(labelChars * 6.4 + 18)));
    const plotW = W - L - R;
    const plotH = H - T - B;
    const n = points.length;
    const baseY = T + plotH;

    const pts = points.map((point, idx) => ({
      x: L + (n === 1 ? plotW / 2 : (idx / (n - 1)) * plotW),
      y: T + plotH * (1 - point.value / yMax),
      year: point.year,
      value: point.value,
    }));
    const line = monotonePath(pts);
    const area = `${line} L${display(pts[n - 1].x)},${display(baseY)} L${display(pts[0].x)},${display(baseY)} Z`;

    const yTicks: { y: number; value: number }[] = [];
    for (let i = 0; i <= divisions; i++) {
      const value = step * i;
      yTicks.push({ y: T + plotH * (1 - value / yMax), value });
    }

    const indices: number[] = [];
    const tickCount = W < 520 ? 4 : 6;
    for (let i = 0; i < tickCount; i++) {
      const idx = Math.round((i * (n - 1)) / (tickCount - 1));
      if (!indices.includes(idx)) indices.push(idx);
    }
    const xTicks = indices.map((idx) => ({ x: pts[idx].x, year: pts[idx].year }));

    return { W, H, L, R, T, B, plotH, yMax, step, divisions, pts, line, area, yTicks, xTicks };
  }, [points, width, formatAxis]);

  const positionHover = (index: number, rect: DOMRect) => {
    if (!geom || !geom.pts[index]) return;
    const point = geom.pts[index];
    const px = point.x * (rect.width / geom.W);
    const py = point.y * (rect.height / geom.H);
    const half = 68;
    const left = Math.min(Math.max(px, half), Math.max(half, rect.width - half));
    const top = Math.max(py - 4, 62);
    setHover({ index, left, top });
  };

  const onMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const svg = svgRef.current;
    if (!svg || !geom) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = ((event.clientX - rect.left) / rect.width) * geom.W;
    let best = 0;
    let bestDist = Infinity;
    geom.pts.forEach((point, idx) => {
      const dist = Math.abs(point.x - x);
      if (dist < bestDist) {
        bestDist = dist;
        best = idx;
      }
    });
    positionHover(best, rect);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const svg = svgRef.current;
    if (!svg || !geom || geom.pts.length === 0) return;
    const last = geom.pts.length - 1;
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = hover ? Math.min(last, hover.index + 1) : 0;
    else if (event.key === 'ArrowLeft') next = hover ? Math.max(0, hover.index - 1) : last;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else if (event.key === 'Escape') {
      setHover(null);
      return;
    }
    if (next == null) return;
    event.preventDefault();
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    positionHover(next, rect);
  };

  const hoverPoint = hover && geom ? geom.pts[hover.index] : null;
  const baseY = geom ? geom.T + geom.plotH : 0;

  return (
    <div
      className="ld-chart-wrap"
      ref={wrapRef}
      tabIndex={0}
      role="group"
      aria-label={ariaLabel}
      aria-keyshortcuts="ArrowLeft ArrowRight Home End"
      onKeyDown={onKeyDown}
      onBlur={() => setHover(null)}
      onPointerMove={onMove}
      onPointerDown={onMove}
      onPointerLeave={() => setHover(null)}
      onPointerCancel={() => setHover(null)}
    >
      {geom && (
        <svg
          ref={svgRef}
          viewBox={`0 0 ${geom.W} ${geom.H}`}
          width={geom.W}
          height={geom.H}
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="loanDetailAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#6f5530" stopOpacity="0.7" />
              <stop offset="95%" stopColor="#1b1a17" stopOpacity="0.2" />
            </linearGradient>
          </defs>

          {geom.yTicks.map((tick) => (
            <g key={tick.value}>
              <line
                x1={geom.L}
                y1={tick.y}
                x2={geom.W - geom.R}
                y2={tick.y}
                stroke="rgba(255,255,255,0.07)"
                strokeWidth="1"
              />
              {!hidden && (
                <text
                  x={geom.L - 10}
                  y={tick.y + 4}
                  textAnchor="end"
                  fill="#a3a1a6"
                  fontSize="11"
                >
                  {formatAxis(tick.value)}
                </text>
              )}
            </g>
          ))}

          {geom.xTicks.map((tick, idx) => (
            <text
              key={tick.year}
              x={tick.x}
              y={geom.H - 8}
              textAnchor={idx === 0 ? 'start' : idx === geom.xTicks.length - 1 ? 'end' : 'middle'}
              fill="#a3a1a6"
              fontSize="11"
            >
              {tick.year}
            </text>
          ))}

          <path d={geom.area} fill="url(#loanDetailAreaGrad)" />
          <path
            d={geom.line}
            fill="none"
            stroke="#c7a26b"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {hoverPoint && (
            <>
              <line
                x1={hoverPoint.x}
                y1={geom.T}
                x2={hoverPoint.x}
                y2={baseY}
                stroke="rgba(199,162,107,0.5)"
                strokeWidth="1"
                strokeDasharray="3 4"
              />
              <circle
                cx={hoverPoint.x}
                cy={hoverPoint.y}
                r="5"
                fill="#18181a"
                stroke="#c7a26b"
                strokeWidth="2.5"
              />
            </>
          )}

          <rect
            x={geom.L}
            y={geom.T}
            width={geom.W - geom.L - geom.R}
            height={geom.plotH}
            fill="transparent"
            style={{ cursor: 'crosshair' }}
          />
        </svg>
      )}

      <div
        className={`ld-chart-tip${hoverPoint ? ' show' : ''}`}
        style={{ left: hover ? hover.left : '50%', top: hover ? hover.top : '50%' }}
        role="status"
        aria-live="polite"
      >
        {hoverPoint && (
          <>
            <div className="ld-tt-year">{hoverPoint.year}</div>
            <div className="ld-tt-val">
              <span>{hidden ? '••••' : formatValue(hoverPoint.value)}</span>
            </div>
            <div className="ld-tt-sub">{valueLabel}</div>
          </>
        )}
      </div>
    </div>
  );
}
