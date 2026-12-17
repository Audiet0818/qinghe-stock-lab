import { useEffect, useId, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { LineSeries, LineStyle, createChart } from 'lightweight-charts';
import type { MouseEventParams } from 'lightweight-charts';
import { changeColor, formatPercent } from '../../format';
import { qh } from '../../theme';
import { RANGE_LABEL } from '../../types';
import type { Numeric, QuantResponse } from '../../types';
import {
  COMPARE_COLORS,
  INSUFFICIENT_TEXT,
  chartBaseOptions,
  dailyTickLabel,
  dailyTimeLabel,
  linePoints,
  tooltipStyleFor,
} from './quantUtils';

const TABLE_HEADERS = ['日期', '个股累计收益', '上证指数累计收益', '相对收益'];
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
const TOOLTIP_COLORS = { stock: '#B7CEFF', index: '#DCCBFF', relative: '#FFD99A' };

function Stat({ color, label, value }: { color: string; label: string; value: Numeric }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, fontSize: 11.5, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
      <Box component="span" aria-hidden="true" sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: color, flexShrink: 0 }} />
      <Box component="span" sx={{ color: qh.muted }}>{label}</Box>
      <Box component="span" sx={{ color: changeColor(value), fontWeight: 700 }}>{formatPercent(value)}</Box>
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

function buildCompareSummary(data: QuantResponse, points: QuantResponse['benchmark']['points']): string {
  if (points.length === 0) return INSUFFICIENT_TEXT;
  const name = data.stock.name || data.symbol;
  const benchmarkName = data.benchmark.name || '上证指数';
  const last = points[points.length - 1];
  return `${name}与${benchmarkName}归一化收益对比图，${RANGE_LABEL[data.range]}，共 ${points.length} 个共同交易日，首个共同交易日收益为 0%。` +
    `最新个股累计收益 ${formatPercent(last.stock)}，${benchmarkName}累计收益 ${formatPercent(last.index)}，相对收益 ${formatPercent(last.relative)}（个股减指数）。`;
}

/** 对比图：直接使用后端返回的个股/上证归一化累计收益与相对收益，不在前端重算。 */
export function QuantCompareChart({ data }: { data: QuantResponse }) {
  const summaryId = useId();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const chartHostRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<{ index: number; x: number } | null>(null);
  const points = data.benchmark?.points ?? [];
  const chartHeight = 340;
  const insufficient = points.length === 0;
  const benchmarkName = data.benchmark?.name || '上证指数';

  // 自建 ResizeObserver：容器宽度变化后重建图表；窄屏不溢出。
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
    if (!host || width <= 0 || points.length === 0) return;
    host.replaceChildren();
    const chart = createChart(host, chartBaseOptions({
      width,
      height: chartHeight,
      timeLabel: dailyTimeLabel,
      tickLabel: dailyTickLabel,
    }));
    const dates = points.map((point) => point.date);
    const priceFormat = { type: 'custom' as const, formatter: (price: number) => formatPercent(Number(price)), minMove: 0.01 };
    const usePointMarkers = points.length === 1;

    const stockSeries = chart.addSeries(LineSeries, {
      color: COMPARE_COLORS.stock,
      lineWidth: 2,
      priceFormat,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 3,
      pointMarkersVisible: usePointMarkers,
      pointMarkersRadius: 3,
      title: '个股',
    }, 0);
    stockSeries.setData(linePoints(dates, points.map((point) => point.stock)));
    stockSeries.createPriceLine({ price: 0, color: qh.lineStrong, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: '' });

    const indexSeries = chart.addSeries(LineSeries, {
      color: COMPARE_COLORS.index,
      lineWidth: 1,
      priceFormat,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 3,
      pointMarkersVisible: usePointMarkers,
      pointMarkersRadius: 3,
      title: benchmarkName,
    }, 0);
    indexSeries.setData(linePoints(dates, points.map((point) => point.index)));

    const relativeSeries = chart.addSeries(LineSeries, {
      color: COMPARE_COLORS.relative,
      lineWidth: 1,
      priceFormat,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 3,
      pointMarkersVisible: usePointMarkers,
      pointMarkersRadius: 3,
      title: '相对收益',
    }, 0);
    relativeSeries.setData(linePoints(dates, points.map((point) => point.relative)));
    chart.timeScale().fitContent();

    const handleCrosshair = (param: MouseEventParams) => {
      if (param.time === undefined || param.point === undefined) { setHover(null); return; }
      const x = param.point.x;
      const y = param.point.y;
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > width || y > chartHeight) { setHover(null); return; }
      let index = typeof param.logical === 'number' ? Math.round(param.logical) : -1;
      if (index < 0 || index >= points.length) {
        const label = dailyTimeLabel(param.time);
        index = points.findIndex((point) => point.date === label);
      }
      if (index < 0 || index >= points.length) { setHover(null); return; }
      setHover((prev) => (prev && prev.index === index && prev.x === x ? prev : { index, x }));
    };
    chart.subscribeCrosshairMove(handleCrosshair);

    return () => {
      chart.unsubscribeCrosshairMove(handleCrosshair);
      chart.remove();
    };
  }, [width, data, chartHeight]);

  useEffect(() => { setHover(null); }, [data]);

  if (insufficient) {
    return (
      <Box sx={{ py: 3, textAlign: 'center', color: qh.muted }}>
        <Typography variant="body2">{INSUFFICIENT_TEXT}</Typography>
      </Box>
    );
  }

  const name = data.stock.name || data.symbol;
  const last = points[points.length - 1];
  const chartLabel = `${name}与${benchmarkName}归一化收益对比图，${RANGE_LABEL[data.range]}，含个股、${benchmarkName}与相对收益三条线，起点为 0%。可用滚轮或触摸缩放，拖动查看。`;
  const summary = buildCompareSummary(data, points);
  const hoverIndex = hover ? hover.index : -1;
  const hoverPoint = hoverIndex >= 0 && hoverIndex < points.length ? points[hoverIndex] : null;
  const tooltipStyle = hover ? tooltipStyleFor(hover.x, width) : undefined;
  const tableRows = points.slice(-10).map((point, offset) => {
    const index = points.length - Math.min(10, points.length) + offset;
    return { index, point };
  }).reverse();

  return (
    <Box sx={{ minWidth: 0, maxWidth: '100%' }}>
      <Box role="group" aria-label="归一化收益最新数值" sx={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', alignItems: 'center', mb: 0.75 }}>
        <Stat color={COMPARE_COLORS.stock} label="个股累计" value={last?.stock ?? null} />
        <Stat color={COMPARE_COLORS.index} label={benchmarkName + '累计'} value={last?.index ?? null} />
        <Stat color={COMPARE_COLORS.relative} label="相对收益" value={last?.relative ?? null} />
        <Typography variant="caption" sx={{ color: qh.faint, ml: { sm: 'auto' } }}>起点 = 0% · 相对 = 个股 − 指数</Typography>
      </Box>
      <Box ref={wrapRef} sx={{ position: 'relative', width: '100%', minWidth: 0, maxWidth: '100%' }}>
        <Box ref={chartHostRef} role="img" aria-label={chartLabel} aria-describedby={summaryId} sx={{ width: '100%', minWidth: 0 }} />
        {hoverPoint && hover && (
          <Box
            aria-hidden="true"
            style={tooltipStyle}
            sx={{ position: 'absolute', zIndex: 4, pointerEvents: 'none', bgcolor: 'rgba(27, 42, 34, 0.94)', color: '#fff', borderRadius: '8px', px: '10px', py: '8px', boxShadow: '0 10px 28px rgba(27,42,34,0.22)', fontSize: 11.5, lineHeight: 1.65, fontVariantNumeric: 'tabular-nums' }}
          >
            <Box component="div" sx={{ fontSize: 12, fontWeight: 650, mb: 0.25, letterSpacing: '0.01em' }}>{hoverPoint.date}</Box>
            <TooltipRow label="个股累计收益" value={formatPercent(hoverPoint.stock)} color={TOOLTIP_COLORS.stock} />
            <TooltipRow label={benchmarkName + '累计收益'} value={formatPercent(hoverPoint.index)} color={TOOLTIP_COLORS.index} />
            <TooltipRow label="相对收益" value={formatPercent(hoverPoint.relative)} color={TOOLTIP_COLORS.relative} />
          </Box>
        )}
      </Box>

      <Box id={summaryId} className="visually-hidden" component="p" sx={{ m: 0 }}>{summary}</Box>

      <Box sx={{ mt: 1.5 }}>
        <Typography variant="caption" sx={{ display: 'block', mb: 0.5, color: qh.muted }}>最近 {Math.min(10, points.length)} 个共同交易日明细（最新在上）</Typography>
        <Box sx={{ width: '100%', maxWidth: '100%', overflowX: 'auto', border: '1px solid', borderColor: qh.line, borderRadius: '8px', bgcolor: qh.surface }}>
          <Box component="table" sx={{ width: '100%', minWidth: 520, borderCollapse: 'collapse', fontSize: 12, lineHeight: 1.5 }}>
            <Box component="thead" sx={{ bgcolor: qh.surfaceSoft }}>
              <Box component="tr">
                {TABLE_HEADERS.map((label, column) => (
                  <Box component="th" key={label} scope="col" sx={{ ...headCell, textAlign: column === 0 ? 'left' : 'right' }}>{label}</Box>
                ))}
              </Box>
            </Box>
            <Box component="tbody">
              {tableRows.map(({ index, point }) => (
                <Box component="tr" key={point.date + '-' + index}>
                  <Box component="td" sx={{ ...bodyCell, textAlign: 'left', color: qh.ink, fontWeight: 500 }}>{point.date}</Box>
                  <Box component="td" sx={{ ...bodyCell, color: changeColor(point.stock), fontWeight: 600 }}>{formatPercent(point.stock)}</Box>
                  <Box component="td" sx={{ ...bodyCell, color: changeColor(point.index), fontWeight: 600 }}>{formatPercent(point.index)}</Box>
                  <Box component="td" sx={{ ...bodyCell, color: changeColor(point.relative), fontWeight: 600 }}>{formatPercent(point.relative)}</Box>
                </Box>
              ))}
            </Box>
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
