import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { AreaSeries, HistogramSeries, LineSeries, LineStyle, createChart } from 'lightweight-charts';
import type { MouseEventParams, UTCTimestamp } from 'lightweight-charts';
import { formatCompact, formatPercent, formatPrice, toNumber } from '../../format';
import { qh } from '../../theme';
import type { QuantIntradayResponse } from '../../types';
import {
  INSUFFICIENT_TEXT,
  VOLUME_COLORS,
  chartBaseOptions,
  formatVolume,
  intradayTickLabel,
  intradayTimeLabel,
  intradayTimestamp,
  normalizeDateLabel,
  tooltipStyleFor,
} from './quantUtils';

const TABLE_HEADERS = ['时间', '价格', '均价', '成交量(手)', '成交额(元)', '较昨收'];
const bodyCell = {
  px: '8px',
  py: '5px',
  borderBottom: '1px solid ' + qh.line,
  textAlign: 'right',
  whiteSpace: 'nowrap',
  fontVariantNumeric: 'tabular-nums',
  color: qh.inkSoft,
  fontSize: 12,
} as const;
const headCell = {
  px: '8px',
  py: '6px',
  textAlign: 'right',
  color: qh.muted,
  fontWeight: 600,
  whiteSpace: 'nowrap',
  borderBottom: '1px solid ' + qh.line,
  fontSize: 12,
} as const;

interface IntradayRow {
  time: UTCTimestamp;
  label: string;
  price: number | null;
  averagePrice: number | null;
  volume: number | null;
  amount: number | null;
}

/** 把每个分时点映射为「业务日期 + 真实 HH:mm」的 UTC 时间戳；绝不把数组索引当时钟。 */
function buildIntradayRows(data: QuantIntradayResponse): IntradayRow[] {
  const rows: IntradayRow[] = [];
  for (const point of data.points ?? []) {
    const time = intradayTimestamp(data.date, point.time);
    if (time === null) continue;
    const label = normalizeClock(point.time);
    rows.push({
      time,
      label,
      price: toNumber(point.price),
      averagePrice: toNumber(point.averagePrice),
      volume: toNumber(point.volume),
      amount: toNumber(point.amount),
    });
  }
  return rows;
}

function normalizeClock(value: string | null | undefined): string {
  const match = /^(\d{1,2}):(\d{2})/.exec((value ?? '').trim());
  if (!match) return (value ?? '').trim() || '—';
  return match[1].padStart(2, '0') + ':' + match[2];
}

function pctFromPrevious(price: number | null, previousClose: number | null): number | null {
  if (price === null || previousClose === null || previousClose <= 0) return null;
  return ((price - previousClose) / previousClose) * 100;
}

function buildIntradaySummary(data: QuantIntradayResponse, rows: IntradayRow[]): string {
  if (rows.length === 0) return INSUFFICIENT_TEXT;
  const first = rows[0];
  const last = rows[rows.length - 1];
  const previousClose = toNumber(data.previousClose);
  const dateLabel = normalizeDateLabel(data.date);
  const name = data.stock.name || data.symbol;
  const change = pctFromPrevious(last.price, previousClose);
  let high = -Infinity;
  let low = Infinity;
  for (const row of rows) {
    if (row.price !== null) { high = Math.max(high, row.price); low = Math.min(low, row.price); }
  }
  return `${name}分时价格图，交易日 ${dateLabel}，共 ${rows.length} 个数据点（${first.label} 至 ${last.label}）。` +
    `最新价 ${formatPrice(last.price)}，当日均价 ${formatPrice(last.averagePrice)}，前收 ${formatPrice(previousClose)}，较前收 ${formatPercent(change)}。` +
    `日内最高 ${Number.isFinite(high) ? formatPrice(high) : '—'}，最低 ${Number.isFinite(low) ? formatPrice(low) : '—'}。` +
    `最新一分钟成交量 ${formatVolume(last.volume)} 手，成交额 ${formatCompact(last.amount)} 元。`;
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'baseline', gap: 0.5, fontSize: 11.5, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
      <Box component="span" sx={{ color: qh.muted }}>{label}</Box>
      <Box component="span" sx={{ color: color ?? qh.ink, fontWeight: 650 }}>{value}</Box>
    </Box>
  );
}

function TooltipRow({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Box component="div" sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5 }}>
      <Box component="span" sx={{ color: 'rgba(255,255,255,0.66)', flexShrink: 0 }}>{label}</Box>
      <Box component="span" sx={{ color: color ?? '#fff', fontWeight: 600, textAlign: 'right' }}>{value}</Box>
    </Box>
  );
}

/** 分时图：价格面积线 + 后端累计均价线 + 前收参考线 + 独立成交量窗格。仅一个点时也能正常显示。 */
export function QuantIntradayChart({ data }: { data: QuantIntradayResponse }) {
  const summaryId = useId();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const chartHostRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<{ index: number; x: number } | null>(null);
  const rows = useMemo(() => buildIntradayRows(data), [data]);
  const chartHeight = 360;
  const hasPrice = rows.some((row) => row.price !== null);
  const insufficient = rows.length === 0 || !hasPrice;

  // 自建 ResizeObserver：图表宽度跟随容器；窄屏与布局变化时重建。
  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const measure = () => {
      const next = Math.floor(node.clientWidth);
      setWidth((prev) => (prev === next ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const host = chartHostRef.current;
    if (!host || width <= 0 || rows.length === 0 || !rows.some((row) => row.price !== null)) return;
    host.replaceChildren();
    const previousClose = toNumber(data.previousClose);
    const chart = createChart(host, chartBaseOptions({
      width,
      height: chartHeight,
      intraday: true,
      timeLabel: intradayTimeLabel,
      tickLabel: intradayTickLabel,
    }));

    const priceData: { time: UTCTimestamp; value: number }[] = [];
    const averageData: { time: UTCTimestamp; value: number }[] = [];
    const volumeData: { time: UTCTimestamp; value: number; color: string }[] = [];
    let reference = previousClose;
    for (const row of rows) {
      if (row.price !== null) priceData.push({ time: row.time, value: row.price });
      if (row.averagePrice !== null) averageData.push({ time: row.time, value: row.averagePrice });
      if (row.volume !== null && row.volume >= 0) {
        const falling = reference !== null && row.price !== null && row.price < reference;
        volumeData.push({ time: row.time, value: row.volume, color: falling ? VOLUME_COLORS.down : VOLUME_COLORS.up });
      }
      if (row.price !== null) reference = row.price;
    }

    const priceSeries = chart.addSeries(AreaSeries, {
      lineColor: qh.primary,
      topColor: 'rgba(47, 107, 228, 0.20)',
      bottomColor: 'rgba(47, 107, 228, 0.01)',
      lineWidth: 2,
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 3,
      pointMarkersVisible: rows.length === 1,
      pointMarkersRadius: 4,
      title: '价格',
    }, 0);
    priceSeries.setData(priceData);

    const averageSeries = chart.addSeries(LineSeries, {
      color: qh.amber,
      lineWidth: 2,
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      title: '均价',
    }, 0);
    averageSeries.setData(averageData);

    if (previousClose !== null && previousClose > 0) {
      priceSeries.createPriceLine({
        price: previousClose,
        color: qh.faint,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '前收',
        axisLabelTextColor: qh.muted,
      });
    }

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'custom', formatter: (price: number) => formatVolume(Number(price)), minMove: 1 },
      priceLineVisible: false,
      lastValueVisible: false,
      title: '成交量',
    }, 1);
    volumeSeries.setData(volumeData);

    const panes = chart.panes();
    panes[0]?.setStretchFactor(3.1);
    panes[1]?.setStretchFactor(1);
    chart.timeScale().fitContent();

    const handleCrosshair = (param: MouseEventParams) => {
      if (param.time === undefined || param.point === undefined) { setHover(null); return; }
      const x = param.point.x;
      const y = param.point.y;
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > width || y > chartHeight) { setHover(null); return; }
      let index = typeof param.logical === 'number' ? Math.round(param.logical) : -1;
      if (index < 0 || index >= rows.length) {
        const label = intradayTimeLabel(param.time);
        index = rows.findIndex((row) => row.label === label);
      }
      if (index < 0 || index >= rows.length) { setHover(null); return; }
      setHover((prev) => (prev && prev.index === index && prev.x === x ? prev : { index, x }));
    };
    chart.subscribeCrosshairMove(handleCrosshair);

    return () => {
      chart.unsubscribeCrosshairMove(handleCrosshair);
      chart.remove();
    };
  }, [width, data, rows, chartHeight]);

  useEffect(() => { setHover(null); }, [data, rows]);

  if (insufficient) {
    return (
      <Box sx={{ py: 3, textAlign: 'center', color: qh.muted }}>
        <Typography variant="body2">{INSUFFICIENT_TEXT}</Typography>
      </Box>
    );
  }

  const name = data.stock.name || data.symbol;
  const dateLabel = normalizeDateLabel(data.date);
  const previousClose = toNumber(data.previousClose);
  const last = rows[rows.length - 1];
  const latestChange = pctFromPrevious(last.price, previousClose);
  const chartLabel = `${name}分时价格图，${dateLabel}，含价格、均价、前收参考线与独立成交量柱。可用滚轮或触摸缩放，拖动查看。`;
  const summary = buildIntradaySummary(data, rows);

  const hoverIndex = hover ? hover.index : -1;
  const hoverRow = hoverIndex >= 0 && hoverIndex < rows.length ? rows[hoverIndex] : null;
  const hoverChange = hoverRow ? pctFromPrevious(hoverRow.price, previousClose) : null;
  const hoverChangeColor = hoverChange !== null && hoverChange > 0 ? '#FFB3BD' : hoverChange !== null && hoverChange < 0 ? '#8FE0B8' : '#FFFFFF';
  const tooltipStyle = hover ? tooltipStyleFor(hover.x, width) : undefined;
  const tableRows = rows.slice(-12).map((row, offset) => {
    const index = rows.length - Math.min(12, rows.length) + offset;
    return { index, row, change: pctFromPrevious(row.price, previousClose) };
  }).reverse();

  return (
    <Box sx={{ minWidth: 0, maxWidth: '100%' }}>
      <Box role="group" aria-label="分时最新数据" sx={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', alignItems: 'center', mb: 0.75 }}>
        <Stat label="最新价" value={formatPrice(last.price)} color={last.price !== null && previousClose !== null ? (last.price >= previousClose ? qh.up : qh.down) : qh.ink} />
        <Stat label="均价" value={formatPrice(last.averagePrice)} color={qh.amber} />
        <Stat label="前收" value={formatPrice(previousClose)} />
        <Stat label="较前收" value={formatPercent(latestChange)} color={latestChange !== null && latestChange >= 0 ? qh.up : latestChange !== null ? qh.down : qh.muted} />
        <Stat label="最新成交量(手)" value={formatVolume(last.volume)} />
        <Stat label="最新成交额(元)" value={formatCompact(last.amount)} />
      </Box>
      {rows.length === 1 && (
        <Typography variant="caption" sx={{ display: 'block', color: qh.muted, mb: 0.5 }}>
          当前仅有 {rows[0].label} 一个分时点，价格点与昨收参考线已按真实交易时间绘制。
        </Typography>
      )}
      <Box ref={wrapRef} sx={{ position: 'relative', width: '100%', minWidth: 0, maxWidth: '100%' }}>
        <Box ref={chartHostRef} role="img" aria-label={chartLabel} aria-describedby={summaryId} sx={{ width: '100%', minWidth: 0 }} />
        {hoverRow && hover && (
          <Box
            aria-hidden="true"
            style={tooltipStyle}
            sx={{ position: 'absolute', zIndex: 4, pointerEvents: 'none', bgcolor: 'rgba(27, 42, 34, 0.94)', color: '#fff', borderRadius: '8px', px: '10px', py: '8px', boxShadow: '0 10px 28px rgba(27,42,34,0.22)', fontSize: 11.5, lineHeight: 1.65, fontVariantNumeric: 'tabular-nums' }}
          >
            <Box component="div" sx={{ fontSize: 12, fontWeight: 650, mb: 0.25, letterSpacing: '0.01em' }}>{dateLabel} {hoverRow.label}</Box>
            <TooltipRow label="价格" value={formatPrice(hoverRow.price)} />
            <TooltipRow label="均价" value={formatPrice(hoverRow.averagePrice)} />
            <TooltipRow label="较前收" value={formatPercent(hoverChange)} color={hoverChangeColor} />
            <TooltipRow label="成交量(手)" value={formatVolume(hoverRow.volume)} />
            <TooltipRow label="成交额(元)" value={formatCompact(hoverRow.amount)} />
          </Box>
        )}
      </Box>

      <Box id={summaryId} className="visually-hidden" component="p" sx={{ m: 0 }}>{summary}</Box>

      <Box sx={{ mt: 1.5 }}>
        <Typography variant="caption" sx={{ display: 'block', mb: 0.5, color: qh.muted }}>
          最近 {Math.min(12, rows.length)} 个分时点明细（最新在上，共 {rows.length} 个点）
        </Typography>
        <Box sx={{ width: '100%', maxWidth: '100%', overflowX: 'auto', border: '1px solid', borderColor: qh.line, borderRadius: '8px', bgcolor: qh.surface }}>
          <Box component="table" sx={{ width: '100%', minWidth: 600, borderCollapse: 'collapse', fontSize: 12, lineHeight: 1.5 }}>
            <Box component="thead" sx={{ bgcolor: qh.surfaceSoft }}>
              <Box component="tr">
                {TABLE_HEADERS.map((label, column) => (
                  <Box component="th" key={label} scope="col" sx={{ ...headCell, textAlign: column === 0 ? 'left' : 'right' }}>{label}</Box>
                ))}
              </Box>
            </Box>
            <Box component="tbody">
              {tableRows.map(({ index, row, change }) => (
                <Box component="tr" key={row.label + '-' + index}>
                  <Box component="td" sx={{ ...bodyCell, textAlign: 'left', color: qh.ink, fontWeight: 500 }}>{row.label}</Box>
                  <Box component="td" sx={bodyCell}>{formatPrice(row.price)}</Box>
                  <Box component="td" sx={bodyCell}>{formatPrice(row.averagePrice)}</Box>
                  <Box component="td" sx={bodyCell}>{formatVolume(row.volume)}</Box>
                  <Box component="td" sx={bodyCell}>{formatCompact(row.amount)}</Box>
                  <Box component="td" sx={{ ...bodyCell, color: change !== null ? (change >= 0 ? qh.up : qh.down) : qh.muted, fontWeight: 600 }}>{formatPercent(change)}</Box>
                </Box>
              ))}
            </Box>
          </Box>
        </Box>
        {dateLabel !== '—' && (
          <Typography variant="caption" sx={{ display: 'block', mt: 0.5, color: qh.faint }}>
            交易日 {dateLabel} · 时间按交易所业务时钟显示，成交量单位手、成交额单位元。
          </Typography>
        )}
      </Box>
    </Box>
  );
}
