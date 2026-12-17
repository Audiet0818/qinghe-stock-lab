import { useEffect, useId, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { CandlestickSeries, HistogramSeries, LineSeries, LineStyle, createChart } from 'lightweight-charts';
import type { AutoscaleInfo, MouseEventParams } from 'lightweight-charts';
import { changeColor, formatPercent, formatPrice, toNumber } from '../../format';
import { qh } from '../../theme';
import { RANGE_LABEL } from '../../types';
import type { Numeric, QuantResponse } from '../../types';
import {
  BOLL_COLOR,
  INSUFFICIENT_TEXT,
  MACD_COLORS,
  MA_COLORS,
  MA_KEYS,
  VOLUME_COLORS,
  chartBaseOptions,
  dailyTickLabel,
  dailyTimeLabel,
  formatIndicator,
  formatVolume,
  histogramPoints,
  latestNumeric,
  linePoints,
  numericAt,
  tooltipStyleFor,
} from './quantUtils';
import type { MaKey } from './quantUtils';

type SubIndicator = 'macd' | 'rsi' | 'none';

const SUB_LABEL: Record<SubIndicator, string> = { macd: 'MACD', rsi: 'RSI14', none: '无' };
const TABLE_HEADERS = ['日期', '开盘', '最高', '最低', '收盘', '涨跌幅', '成交量(手)', 'MA5', 'MA20', 'RSI14'];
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

function Legend({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.45, fontSize: 11.5, color: qh.muted, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
      <Box component="span" aria-hidden="true" sx={{ width: 7, height: 7, borderRadius: '2px', bgcolor: color, display: 'inline-block', flexShrink: 0 }} />
      <span>{label}</span>
      <Box component="span" sx={{ color: qh.ink, fontWeight: 600 }}>{value}</Box>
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

function buildSummary(data: QuantResponse): string {
  const candles = data.candles;
  const first = candles[0];
  const last = candles[candles.length - 1];
  if (!first || !last || candles.length < 2) return INSUFFICIENT_TEXT;
  let high = -Infinity;
  let low = Infinity;
  for (const bar of candles) {
    if (Number.isFinite(bar.high)) high = Math.max(high, bar.high);
    if (Number.isFinite(bar.low)) low = Math.min(low, bar.low);
  }
  const highText = Number.isFinite(high) ? formatPrice(high) : '—';
  const lowText = Number.isFinite(low) ? formatPrice(low) : '—';
  const periodChange = first.close > 0 && Number.isFinite(first.close) && Number.isFinite(last.close)
    ? ((last.close - first.close) / first.close) * 100
    : null;
  const indicators = data.indicators;
  const name = data.stock.name || data.symbol;
  return `${name}日K线，${RANGE_LABEL[data.range]}共 ${candles.length} 个交易日（${first.date} 至 ${last.date}）。` +
    `收盘 ${formatPrice(first.close)} 至 ${formatPrice(last.close)}，区间涨跌 ${formatPercent(periodChange)}；` +
    `区间最高 ${highText}，最低 ${lowText}。` +
    `最新 MA5 ${formatIndicator(latestNumeric(indicators.ma5))}，MA20 ${formatIndicator(latestNumeric(indicators.ma20))}，MA60 ${formatIndicator(latestNumeric(indicators.ma60))}。` +
    `RSI14 ${formatIndicator(latestNumeric(indicators.rsi14))}，` +
    `MACD DIF ${formatIndicator(latestNumeric(indicators.macd.dif), 3)}，DEA ${formatIndicator(latestNumeric(indicators.macd.dea), 3)}，柱 ${formatIndicator(latestNumeric(indicators.macd.histogram), 3)}。` +
    `BOLL 上轨 ${formatIndicator(latestNumeric(indicators.boll.upper))}，中轨 ${formatIndicator(latestNumeric(indicators.boll.middle))}，下轨 ${formatIndicator(latestNumeric(indicators.boll.lower))}。`;
}

/** 日K主图：蜡烛 + 可切换 MA/BOLL、独立成交量窗格、MACD/RSI14 副窗格。 */
export function QuantDailyChart({ data }: { data: QuantResponse }) {
  const summaryId = useId();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const chartHostRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [activeMas, setActiveMas] = useState<MaKey[]>(MA_KEYS);
  const [showBoll, setShowBoll] = useState(false);
  const [sub, setSub] = useState<SubIndicator>('macd');
  const [hover, setHover] = useState<{ index: number; x: number } | null>(null);

  const candleCount = data.candles.length;
  const insufficient = candleCount < 2;
  const chartHeight = sub === 'none' ? 360 : 486;

  // 自建 ResizeObserver：容器宽度变化后重建图表，窄屏/侧栏展开都能自适应。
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
    if (!host || width <= 0 || candleCount < 2) return;
    host.replaceChildren();
    const dates = data.candles.map((bar) => bar.date);
    const indicators = data.indicators;
    const chart = createChart(host, chartBaseOptions({
      width,
      height: chartHeight,
      timeLabel: dailyTimeLabel,
      tickLabel: dailyTickLabel,
    }));

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: qh.up,
      downColor: qh.down,
      borderVisible: true,
      borderUpColor: qh.up,
      borderDownColor: qh.down,
      wickVisible: true,
      wickUpColor: qh.up,
      wickDownColor: qh.down,
      priceLineVisible: false,
      lastValueVisible: false,
    }, 0);
    candleSeries.setData(data.candles.map((bar) => ({ time: bar.date, open: bar.open, high: bar.high, low: bar.low, close: bar.close })));

    for (const key of MA_KEYS) {
      if (!activeMas.includes(key)) continue;
      const maSeries = chart.addSeries(LineSeries, {
        color: MA_COLORS[key],
        lineWidth: key === 'ma5' ? 2 : 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: key.toUpperCase(),
      }, 0);
      maSeries.setData(linePoints(dates, indicators[key]));
    }

    if (showBoll) {
      const bollLines: { values: Numeric[]; title: string; style: LineStyle }[] = [
        { values: indicators.boll.upper, title: 'BOLL 上轨', style: LineStyle.Dashed },
        { values: indicators.boll.middle, title: 'BOLL 中轨', style: LineStyle.Solid },
        { values: indicators.boll.lower, title: 'BOLL 下轨', style: LineStyle.Dashed },
      ];
      for (const item of bollLines) {
        const bollSeries = chart.addSeries(LineSeries, {
          color: BOLL_COLOR,
          lineWidth: 1,
          lineStyle: item.style,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          title: item.title,
        }, 0);
        bollSeries.setData(linePoints(dates, item.values));
      }
    }

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'custom', formatter: (price: number) => formatVolume(Number(price)), minMove: 1 },
      priceLineVisible: false,
      lastValueVisible: false,
      title: '成交量',
    }, 1);
    volumeSeries.setData(data.candles.map((bar) => ({
      time: bar.date,
      value: bar.volume,
      color: bar.close >= bar.open ? VOLUME_COLORS.up : VOLUME_COLORS.down,
    })));

    const volumeMa5Series = chart.addSeries(LineSeries, {
      color: qh.amber,
      lineWidth: 1,
      priceFormat: { type: 'custom', formatter: (price: number) => formatVolume(Number(price)), minMove: 1 },
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      title: '量MA5',
    }, 1);
    volumeMa5Series.setData(linePoints(dates, indicators.volumeMa5));

    if (sub === 'macd') {
      const macdHistogram = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'price', precision: 3, minMove: 0.001 },
        priceLineVisible: false,
        lastValueVisible: false,
        title: 'MACD柱',
        autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
          const range = original()?.priceRange ?? null;
          return { priceRange: { minValue: Math.min(range?.minValue ?? 0, 0), maxValue: Math.max(range?.maxValue ?? 0, 0) } };
        },
      }, 2);
      macdHistogram.setData(histogramPoints(dates, indicators.macd.histogram, (value) => (value >= 0 ? MACD_COLORS.histogramUp : MACD_COLORS.histogramDown)));

      const difSeries = chart.addSeries(LineSeries, {
        color: MACD_COLORS.dif,
        lineWidth: 1,
        priceFormat: { type: 'price', precision: 3, minMove: 0.001 },
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: 'DIF',
      }, 2);
      difSeries.setData(linePoints(dates, indicators.macd.dif));

      const deaSeries = chart.addSeries(LineSeries, {
        color: MACD_COLORS.dea,
        lineWidth: 1,
        priceFormat: { type: 'price', precision: 3, minMove: 0.001 },
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: 'DEA',
      }, 2);
      deaSeries.setData(linePoints(dates, indicators.macd.dea));
    }

    if (sub === 'rsi') {
      const rsiSeries = chart.addSeries(LineSeries, {
        color: '#6F5BC7',
        lineWidth: 1,
        priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title: 'RSI14',
        autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
          const range = original()?.priceRange ?? null;
          return { priceRange: { minValue: Math.min(range?.minValue ?? 30, 30), maxValue: Math.max(range?.maxValue ?? 70, 70) } };
        },
      }, 2);
      rsiSeries.setData(linePoints(dates, indicators.rsi14));
      rsiSeries.createPriceLine({ price: 70, color: 'rgba(199, 72, 90, 0.55)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '', axisLabelColor: qh.up, axisLabelTextColor: '#FFFFFF' });
      rsiSeries.createPriceLine({ price: 30, color: 'rgba(46, 138, 98, 0.55)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '', axisLabelColor: qh.down, axisLabelTextColor: '#FFFFFF' });
    }

    const panes = chart.panes();
    panes[0]?.setStretchFactor(sub === 'none' ? 3.6 : 3);
    panes[1]?.setStretchFactor(1);
    if (sub !== 'none') panes[2]?.setStretchFactor(1.25);
    chart.timeScale().fitContent();

    const handleCrosshair = (param: MouseEventParams) => {
      if (param.time === undefined || param.point === undefined) { setHover(null); return; }
      const x = param.point.x;
      const y = param.point.y;
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > width || y > chartHeight) { setHover(null); return; }
      let index = typeof param.logical === 'number' ? Math.round(param.logical) : -1;
      if (index < 0 || index >= candleCount) {
        const label = dailyTimeLabel(param.time);
        index = data.candles.findIndex((bar) => bar.date === label);
      }
      if (index < 0 || index >= candleCount) { setHover(null); return; }
      setHover((prev) => (prev && prev.index === index && prev.x === x ? prev : { index, x }));
    };
    chart.subscribeCrosshairMove(handleCrosshair);

    return () => {
      chart.unsubscribeCrosshairMove(handleCrosshair);
      chart.remove();
    };
  }, [width, data, activeMas, showBoll, sub, candleCount, chartHeight]);

  // 数据或显示选项改变后，旧的悬停索引不再可信。
  useEffect(() => { setHover(null); }, [data, activeMas, showBoll, sub]);

  if (insufficient) {
    return (
      <Box sx={{ py: 3, textAlign: 'center', color: qh.muted }}>
        <Typography variant="body2">{INSUFFICIENT_TEXT}</Typography>
      </Box>
    );
  }

  const indicators = data.indicators;
  const name = data.stock.name || data.symbol;
  const subText = SUB_LABEL[sub];
  const chartLabel = `${name}日K线图，${RANGE_LABEL[data.range]}，含蜡烛与成交量` +
    (activeMas.length > 0 ? `，${activeMas.map((key) => key.toUpperCase()).join('、')}均线` : '') +
    (showBoll ? '，BOLL布林带' : '') + `，副指标${subText}。可用滚轮或触摸缩放，拖动查看历史。`;
  const summary = buildSummary(data);

  const hoverIndex = hover ? hover.index : -1;
  const hoverBar = hoverIndex >= 0 && hoverIndex < candleCount ? data.candles[hoverIndex] : null;
  const hoverPrev = hoverIndex > 0 && hoverIndex < candleCount ? toNumber(data.candles[hoverIndex - 1]?.close) : null;
  const hoverChange = hoverBar && hoverPrev !== null && hoverPrev !== 0 ? ((hoverBar.close - hoverPrev) / hoverPrev) * 100 : null;
  const hoverChangeColor = hoverChange !== null && hoverChange > 0 ? '#FFB3BD' : hoverChange !== null && hoverChange < 0 ? '#8FE0B8' : '#FFFFFF';
  const tooltipStyle = hover ? tooltipStyleFor(hover.x, width) : undefined;

  const tableRows = data.candles.slice(-10).map((bar, offset) => {
    const index = candleCount - Math.min(10, candleCount) + offset;
    const prev = index > 0 ? toNumber(data.candles[index - 1]?.close) : null;
    const changePercent = prev !== null && prev !== 0 ? ((bar.close - prev) / prev) * 100 : null;
    return { index, bar, changePercent };
  }).reverse();

  return (
    <Box sx={{ minWidth: 0, maxWidth: '100%' }}>
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1, alignItems: { xs: 'flex-start', sm: 'center' }, justifyContent: 'space-between', mb: 0.75 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.75 }}>
          <Typography variant="caption" sx={{ color: qh.muted, mr: 0.25 }}>主图</Typography>
          <ToggleButtonGroup
            size="small"
            value={activeMas}
            onChange={(_event, next: MaKey[]) => setActiveMas(next ?? [])}
            aria-label="切换 MA 均线显示"
            sx={{ '& .MuiToggleButton-root': { py: 0.25, px: 1, minWidth: 38, fontSize: 12, lineHeight: 1.5, color: qh.inkSoft, borderColor: qh.line, '&.Mui-selected': { bgcolor: qh.primarySoft, color: qh.primaryDeep, '&:hover': { bgcolor: qh.primarySoft } } } }}
          >
            {MA_KEYS.map((key) => (
              <ToggleButton key={key} value={key} aria-label={`显示或隐藏 ${key.toUpperCase()} 均线`}>{key.toUpperCase()}</ToggleButton>
            ))}
          </ToggleButtonGroup>
          <ToggleButton
            size="small"
            value="boll"
            selected={showBoll}
            onChange={() => setShowBoll((value) => !value)}
            aria-label="切换 BOLL 布林带"
            sx={{ py: 0.25, px: 1, minWidth: 44, fontSize: 12, lineHeight: 1.5, color: qh.inkSoft, borderColor: qh.line, '&.Mui-selected': { bgcolor: qh.sageSoft, color: qh.sageDeep, '&:hover': { bgcolor: qh.sageSoft } } }}
          >BOLL</ToggleButton>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <Typography variant="caption" sx={{ color: qh.muted }}>副指标</Typography>
          <Tabs
            value={sub}
            onChange={(_event, next: SubIndicator) => setSub(next)}
            aria-label="选择副指标"
            sx={{ minHeight: 32, '& .MuiTabs-indicator': { backgroundColor: qh.sage }, '& .MuiTab-root': { minHeight: 32, minWidth: 0, py: 0.25, px: 1.25, fontSize: 12.5, fontWeight: 600, color: qh.muted }, '& .Mui-selected': { color: qh.sageDeep } }}
          >
            <Tab value="macd" label="MACD" />
            <Tab value="rsi" label="RSI14" />
            <Tab value="none" label="无" />
          </Tabs>
        </Box>
      </Box>

      <Box role="group" aria-label="指标最新数值" sx={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'center', mb: 0.75 }}>
        {activeMas.map((key) => (
          <Legend key={key} color={MA_COLORS[key]} label={key.toUpperCase()} value={formatIndicator(latestNumeric(indicators[key]))} />
        ))}
        {showBoll && (
          <>
            <Legend color={BOLL_COLOR} label="BOLL上轨" value={formatIndicator(latestNumeric(indicators.boll.upper))} />
            <Legend color={BOLL_COLOR} label="中轨" value={formatIndicator(latestNumeric(indicators.boll.middle))} />
            <Legend color={BOLL_COLOR} label="下轨" value={formatIndicator(latestNumeric(indicators.boll.lower))} />
          </>
        )}
        <Legend color={VOLUME_COLORS.up} label="成交量(手)" value={formatVolume(data.candles[candleCount - 1]?.volume)} />
        <Legend color={qh.amber} label="量MA5" value={formatVolume(latestNumeric(indicators.volumeMa5))} />
        {sub === 'macd' && (
          <>
            <Legend color={MACD_COLORS.dif} label="DIF" value={formatIndicator(latestNumeric(indicators.macd.dif), 3)} />
            <Legend color={MACD_COLORS.dea} label="DEA" value={formatIndicator(latestNumeric(indicators.macd.dea), 3)} />
            <Legend color={latestNumeric(indicators.macd.histogram) !== null && latestNumeric(indicators.macd.histogram)! >= 0 ? qh.up : qh.down} label="MACD柱" value={formatIndicator(latestNumeric(indicators.macd.histogram), 3)} />
          </>
        )}
        {sub === 'rsi' && (
          <Legend color="#6F5BC7" label="RSI14" value={formatIndicator(latestNumeric(indicators.rsi14))} />
        )}
      </Box>

      <Box ref={wrapRef} sx={{ position: 'relative', width: '100%', minWidth: 0, maxWidth: '100%' }}>
        <Box ref={chartHostRef} role="img" aria-label={chartLabel} aria-describedby={summaryId} sx={{ width: '100%', minWidth: 0 }} />
        {hoverBar && hover && (
          <Box
            aria-hidden="true"
            style={tooltipStyle}
            sx={{ position: 'absolute', zIndex: 4, pointerEvents: 'none', bgcolor: 'rgba(27, 42, 34, 0.94)', color: '#fff', borderRadius: '8px', px: '10px', py: '8px', boxShadow: '0 10px 28px rgba(27,42,34,0.22)', fontSize: 11.5, lineHeight: 1.65, fontVariantNumeric: 'tabular-nums' }}
          >
            <Box component="div" sx={{ fontSize: 12, fontWeight: 650, mb: 0.25, letterSpacing: '0.01em' }}>{hoverBar.date}</Box>
            <TooltipRow label="开盘" value={formatPrice(hoverBar.open)} />
            <TooltipRow label="最高" value={formatPrice(hoverBar.high)} />
            <TooltipRow label="最低" value={formatPrice(hoverBar.low)} />
            <TooltipRow label="收盘" value={formatPrice(hoverBar.close)} />
            <TooltipRow label="涨跌幅" value={formatPercent(hoverChange)} color={hoverChangeColor} />
            <TooltipRow label="成交量(手)" value={formatVolume(hoverBar.volume)} />
            {activeMas.includes('ma5') && <TooltipRow label="MA5" value={formatIndicator(numericAt(indicators.ma5, hoverIndex))} />}
            {activeMas.includes('ma20') && <TooltipRow label="MA20" value={formatIndicator(numericAt(indicators.ma20, hoverIndex))} />}
            {activeMas.includes('ma60') && <TooltipRow label="MA60" value={formatIndicator(numericAt(indicators.ma60, hoverIndex))} />}
            {showBoll && <TooltipRow label="BOLL上/中/下" value={`${formatIndicator(numericAt(indicators.boll.upper, hoverIndex))} / ${formatIndicator(numericAt(indicators.boll.middle, hoverIndex))} / ${formatIndicator(numericAt(indicators.boll.lower, hoverIndex))}`} />}
            {sub === 'macd' && <TooltipRow label="DIF" value={formatIndicator(numericAt(indicators.macd.dif, hoverIndex), 3)} />}
            {sub === 'macd' && <TooltipRow label="DEA" value={formatIndicator(numericAt(indicators.macd.dea, hoverIndex), 3)} />}
            {sub === 'macd' && <TooltipRow label="MACD柱" value={formatIndicator(numericAt(indicators.macd.histogram, hoverIndex), 3)} />}
            {sub === 'rsi' && <TooltipRow label="RSI14" value={formatIndicator(numericAt(indicators.rsi14, hoverIndex))} />}
          </Box>
        )}
      </Box>

      <Box id={summaryId} className="visually-hidden" component="p" sx={{ m: 0 }}>{summary}</Box>

      <Box sx={{ mt: 1.5 }}>
        <Typography variant="caption" sx={{ display: 'block', mb: 0.5, color: qh.muted }}>最近 10 个交易日明细（最新在上）</Typography>
        <Box sx={{ width: '100%', maxWidth: '100%', overflowX: 'auto', border: '1px solid', borderColor: qh.line, borderRadius: '8px', bgcolor: qh.surface }}>
          <Box component="table" sx={{ width: '100%', minWidth: 760, borderCollapse: 'collapse', fontSize: 12, lineHeight: 1.5 }}>
            <Box component="thead" sx={{ bgcolor: qh.surfaceSoft }}>
              <Box component="tr">
                {TABLE_HEADERS.map((label, column) => (
                  <Box component="th" key={label} scope="col" sx={{ ...headCell, textAlign: column === 0 ? 'left' : 'right' }}>{label}</Box>
                ))}
              </Box>
            </Box>
            <Box component="tbody">
              {tableRows.map(({ index, bar, changePercent }) => (
                <Box component="tr" key={bar.date}>
                  <Box component="td" sx={{ ...bodyCell, textAlign: 'left', color: qh.ink, fontWeight: 500 }}>{bar.date}</Box>
                  <Box component="td" sx={bodyCell}>{formatPrice(bar.open)}</Box>
                  <Box component="td" sx={bodyCell}>{formatPrice(bar.high)}</Box>
                  <Box component="td" sx={bodyCell}>{formatPrice(bar.low)}</Box>
                  <Box component="td" sx={bodyCell}>{formatPrice(bar.close)}</Box>
                  <Box component="td" sx={{ ...bodyCell, color: changeColor(changePercent), fontWeight: 600 }}>{formatPercent(changePercent)}</Box>
                  <Box component="td" sx={bodyCell}>{formatVolume(bar.volume)}</Box>
                  <Box component="td" sx={bodyCell}>{formatIndicator(numericAt(indicators.ma5, index))}</Box>
                  <Box component="td" sx={bodyCell}>{formatIndicator(numericAt(indicators.ma20, index))}</Box>
                  <Box component="td" sx={bodyCell}>{formatIndicator(numericAt(indicators.rsi14, index))}</Box>
                </Box>
              ))}
            </Box>
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
