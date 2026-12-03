import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import Box from '@mui/material/Box';
import { changeColor, formatAxisDate, formatPrice, formatSigned } from '../format';
import { monoStack, qh } from '../theme';
import type { HistoryPoint } from '../types';

interface PriceChartProps {
  history: HistoryPoint[];
  previousClose?: number;
  loading?: boolean;
}

interface HoverState {
  index: number;
}

export function PriceChart({ history, previousClose, loading = false }: PriceChartProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [boxWidth, setBoxWidth] = useState(0);
  const [hover, setHover] = useState<HoverState | null>(null);
  const gradientId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const descId = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width ?? 0;
      setBoxWidth(Math.round(next));
    });
    observer.observe(node);
    setBoxWidth(Math.round(node.getBoundingClientRect().width));
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setHover((current) => {
      if (!current) return current;
      if (history.length === 0) return null;
      if (current.index > history.length - 1) return { index: history.length - 1 };
      return current;
    });
  }, [history]);

  const width = boxWidth;
  const height = width > 0 && width < 520 ? 212 : 288;
  const pad = { top: 22, right: 48, bottom: 26, left: 4 };
  const plotW = Math.max(width - pad.left - pad.right, 10);
  const plotH = Math.max(height - pad.top - pad.bottom, 10);

  const model = useMemo(() => {
    if (history.length === 0) return null;
    const closes = history.map((point) => point.close);
    const baseValues = previousClose === undefined ? closes : [...closes, previousClose];
    const rawMin = Math.min(...baseValues);
    const rawMax = Math.max(...baseValues);
    const span = rawMax - rawMin || Math.max(Math.abs(rawMax) * 0.015, 1);
    const lo = rawMin - span * 0.16;
    const hi = rawMax + span * 0.16;
    const ratio = (value: number) => (hi === lo ? 0.5 : (value - lo) / (hi - lo));
    const xOf = (index: number) => pad.left + (history.length === 1 ? plotW / 2 : (index / (history.length - 1)) * plotW);
    const yOf = (value: number) => pad.top + (1 - ratio(value)) * plotH;
    const points = history.map((point, index) => ({ x: xOf(index), y: yOf(point.close), point }));
    const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ');
    const area = points.length
      ? `${line} L${points[points.length - 1].x.toFixed(2)},${(pad.top + plotH).toFixed(2)} L${points[0].x.toFixed(2)},${(pad.top + plotH).toFixed(2)} Z`
      : '';
    const trend = history.length > 1 ? history[history.length - 1].close - history[0].close : 0;
    return { points, line, area, trend, lo, hi, yOf };
  }, [history, previousClose, plotH, plotW]);

  const themeColor = model ? changeColor(model.trend) : qh.primary;
  const lastPoint = model?.points[model.points.length - 1];
  const first = history[0];
  const last = history[history.length - 1];
  const hoverPoint = hover && model ? model.points[Math.min(hover.index, model.points.length - 1)] : null;
  const rangeChange = first && last ? ((last.close - first.close) / first.close) * 100 : 0;

  const moveHover = (clientX: number) => {
    if (!wrapRef.current || !model || history.length === 0) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const relative = clientX - rect.left - pad.left;
    const index = Math.round((relative / plotW) * (history.length - 1));
    const clamped = Math.max(0, Math.min(history.length - 1, index));
    setHover({ index: clamped });
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => moveHover(event.clientX);
  const onPointerLeave = () => setHover(null);

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (history.length === 0) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const current = hover?.index ?? history.length - 1;
      let next = current;
      if (event.key === 'ArrowLeft') next = Math.max(0, current - 1);
      if (event.key === 'ArrowRight') next = Math.min(history.length - 1, current + 1);
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = history.length - 1;
      setHover({ index: next });
    }
    if (event.key === 'Escape') setHover(null);
  };

  const ariaLabel =
    history.length > 0
      ? `收盘价走势，${formatAxisDate(first.date)} 至 ${formatAxisDate(last.date)}，共 ${history.length} 个交易日，区间涨跌 ${formatSigned(rangeChange)}%。`
      : '暂无走势数据';

  return (
    <Box
      ref={wrapRef}
      sx={{ position: 'relative', width: '100%', height, opacity: loading ? 0.55 : 1, transition: 'opacity .2s ease', touchAction: 'pan-y' }}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      data-testid="price-chart"
    >
      {loading && (
        <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, overflow: 'hidden', borderRadius: '99px', zIndex: 2 }}>
          <Box sx={{ width: '42%', height: '100%', bgcolor: qh.primary, borderRadius: '99px', animation: 'qhSlide 1.2s ease-in-out infinite' }} />
        </Box>
      )}

      {width > 0 && model && (
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={ariaLabel}
          aria-describedby={descId}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onFocus={() => { if (!hover && history.length) setHover({ index: history.length - 1 }); }}
          onBlur={() => setHover(null)}
          style={{ display: 'block', outline: 'none', overflow: 'visible' }}
        >
          <title>{ariaLabel}</title>
          <desc id={descId}>使用左右方向键查看每个交易日的收盘价，Home 与 End 跳到区间两端。</desc>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={themeColor} stopOpacity="0.22" />
              <stop offset="60%" stopColor={themeColor} stopOpacity="0.07" />
              <stop offset="100%" stopColor={themeColor} stopOpacity="0" />
            </linearGradient>
          </defs>

          {[0, 0.5, 1].map((fraction) => {
            const y = pad.top + fraction * plotH;
            const value = model.hi - fraction * (model.hi - model.lo);
            return (
              <g key={fraction}>
                <line x1={pad.left} x2={width - pad.right + 6} y1={y} y2={y} stroke={qh.line} strokeDasharray="3 5" strokeWidth="1" />
                <text
                  x={width - pad.right + 12}
                  y={y}
                  dominantBaseline="middle"
                  fontSize="10.5"
                  fill={qh.faint}
                  style={{ fontFamily: monoStack, fontVariantNumeric: 'tabular-nums' }}
                >
                  {formatPrice(value)}
                </text>
              </g>
            );
          })}

          {previousClose !== undefined && (
            <g>
              <line
                x1={pad.left}
                x2={width - pad.right + 6}
                y1={model.yOf(previousClose)}
                y2={model.yOf(previousClose)}
                stroke="#AFC0B0"
                strokeDasharray="2 5"
                strokeWidth="1"
              />
              <text x={pad.left + 3} y={model.yOf(previousClose) - 5} fontSize="9.5" fill={qh.faint}>
                昨收
              </text>
            </g>
          )}

          <path d={model.area} fill={`url(#${gradientId})`} />
          <path d={model.line} fill="none" stroke={themeColor} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />

          {lastPoint && (
            <g>
              <circle cx={lastPoint.x} cy={lastPoint.y} r="8" fill={themeColor} opacity="0.13" />
              <circle cx={lastPoint.x} cy={lastPoint.y} r="3.6" fill={themeColor} stroke="#fff" strokeWidth="2" />
            </g>
          )}

          {hoverPoint && (
            <g>
              <line
                x1={hoverPoint.x}
                x2={hoverPoint.x}
                y1={pad.top - 4}
                y2={pad.top + plotH}
                stroke={qh.lineStrong}
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <circle cx={hoverPoint.x} cy={hoverPoint.y} r="8.5" fill={themeColor} opacity="0.14" />
              <circle cx={hoverPoint.x} cy={hoverPoint.y} r="4.2" fill={themeColor} stroke="#fff" strokeWidth="2" />
            </g>
          )}

          {history.length > 1 && (
            <g style={{ fontFamily: monoStack }}>
              <text x={pad.left} y={height - 6} fontSize="10" fill={qh.faint}>{formatAxisDate(first.date)}</text>
              <text x={pad.left + plotW / 2} y={height - 6} fontSize="10" fill={qh.faint} textAnchor="middle">
                {formatAxisDate(history[Math.floor((history.length - 1) / 2)].date)}
              </text>
              <text x={width - pad.right + 6} y={height - 6} fontSize="10" fill={qh.faint} textAnchor="end">
                {formatAxisDate(last.date)}
              </text>
            </g>
          )}
        </svg>
      )}

      {width > 0 && !model && (
        <Box sx={{ height: '100%', display: 'grid', placeItems: 'center', color: qh.faint, fontSize: 13 }}>暂无走势数据</Box>
      )}

      {hoverPoint && width > 0 && (
        <Box
          role="status"
          sx={{
            position: 'absolute',
            left: Math.min(Math.max(hoverPoint.x, 76), width - 76),
            top: Math.max(hoverPoint.y - 14, 52),
            transform: 'translate(-50%, -100%)',
            bgcolor: qh.ink,
            color: '#fff',
            borderRadius: '8px',
            px: 1.3,
            py: 0.85,
            boxShadow: '0 14px 28px -16px rgba(27,42,34,0.6)',
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
            zIndex: 3,
          }}
        >
          <Box sx={{ fontSize: 10, opacity: 0.66, letterSpacing: '0.04em', mb: 0.2 }}>{formatAxisDate(hoverPoint.point.date)}</Box>
          <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.7 }}>
            <Box sx={{ fontSize: 13, fontWeight: 700, fontVariantNumeric: 'tabular-nums', fontFamily: monoStack }}>
              {formatPrice(hoverPoint.point.close)}
            </Box>
            <Box sx={{ fontSize: 10.5, fontWeight: 600, color: hoverPoint.point.close >= (first?.close ?? 0) ? '#FFB3BE' : '#9FE0C0' }}>
              {formatSigned(hoverPoint.point.close - (first?.close ?? 0))}
            </Box>
          </Box>
        </Box>
      )}
    </Box>
  );
}
