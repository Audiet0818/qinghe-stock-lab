import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { changeColor, formatPercent } from '../../format';
import { monoStack, qh } from '../../theme';
import type { QuantFundFlowPoint, QuantResponse, QuantSignal } from '../../types';
import {
  INSUFFICIENT_TEXT,
  formatFlowAmount,
  formatIndicator,
  formatRatio,
  latestNumeric,
  normalizeDateLabel,
} from './quantUtils';

type FlowKey = Exclude<keyof QuantFundFlowPoint, 'date'>;

const FLOW_COLUMNS: { key: FlowKey; label: string }[] = [
  { key: 'mainNet', label: '主力净额' },
  { key: 'superLargeNet', label: '超大单' },
  { key: 'largeNet', label: '大单' },
  { key: 'mediumNet', label: '中单' },
  { key: 'smallNet', label: '小单' },
];

interface MetricCardProps {
  label: string;
  value: string;
  sub?: string;
  tone?: string;
  insufficient?: boolean;
  wideOnMobile?: boolean;
}

function MetricCard({ label, value, sub, tone, insufficient = false, wideOnMobile = false }: MetricCardProps) {
  return (
    <Box
      role="listitem"
      sx={{
        minWidth: 0,
        p: { xs: '10px 11px', sm: '12px 13px' },
        borderRadius: '8px',
        border: '1px solid',
        borderColor: 'rgba(231,237,227,0.95)',
        bgcolor: qh.surfaceSoft,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        ...(wideOnMobile ? { gridColumn: { xs: '1 / -1', sm: 'auto' } } : {}),
      }}
    >
      <Typography component="span" sx={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: qh.faint, letterSpacing: '0.06em', lineHeight: 1.5 }}>
        {label}
      </Typography>
      {insufficient ? (
        <Typography component="span" sx={{ display: 'block', mt: 0.55, fontSize: 11.8, color: qh.muted, lineHeight: 1.6 }}>{INSUFFICIENT_TEXT}</Typography>
      ) : (
        <Typography
          component="span"
          sx={{
            display: 'block',
            mt: 0.25,
            fontFamily: monoStack,
            fontSize: { xs: 16.5, sm: 18 },
            fontWeight: 650,
            lineHeight: 1.35,
            letterSpacing: '-0.01em',
            color: tone ?? qh.ink,
            fontVariantNumeric: 'tabular-nums',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {value}
        </Typography>
      )}
      {sub ? (
        <Typography component="span" sx={{ display: 'block', mt: 0.35, fontSize: 10.4, color: qh.faint, lineHeight: 1.55, fontVariantNumeric: 'tabular-nums' }}>
          {sub}
        </Typography>
      ) : null}
    </Box>
  );
}

const flowHeadCell = {
  px: '8px',
  py: '6px',
  fontSize: 11,
  fontWeight: 650,
  color: qh.muted,
  whiteSpace: 'nowrap',
  textAlign: 'right',
  borderBottom: '1px solid ' + qh.line,
} as const;

const flowBodyCell = {
  px: '8px',
  py: '5px',
  fontSize: 11.8,
  lineHeight: 1.5,
  whiteSpace: 'nowrap',
  textAlign: 'right',
  fontVariantNumeric: 'tabular-nums',
  borderBottom: '1px solid ' + qh.line,
  color: qh.inkSoft,
} as const;

const SIGNAL_TYPES = new Set(['volume_spike', 'limit_up', 'limit_down']);
const SIGNAL_FALLBACK_LABEL: Record<string, string> = { volume_spike: '放量', limit_up: '涨停', limit_down: '跌停' };
const RECENT_SIGNAL_LIMIT = 6;

function signalTone(direction: string) {
  if (direction === 'up') return { fg: qh.up, bg: qh.upSoft, border: 'rgba(199, 72, 90, 0.16)' };
  if (direction === 'down') return { fg: qh.down, bg: qh.downSoft, border: 'rgba(46, 138, 98, 0.16)' };
  return { fg: qh.inkSoft, bg: qh.surfaceSoft, border: qh.line };
}

/** 放量信号展示量比（倍），涨跌停信号展示当日涨跌幅（%）。 */
function signalValueText(signal: QuantSignal) {
  if (signal.type === 'volume_spike') return '量比 ' + formatRatio(signal.value) + '×';
  return '涨跌幅 ' + formatPercent(signal.value);
}

/** 最新指标卡片（MA5 / MA20 / RSI14 / MACD / 主力净流入）、区间信号与近5日资金流向紧凑表。 */
export function QuantInsights({ data }: { data: QuantResponse }) {
  const indicators = data.indicators;
  const ma5 = latestNumeric(indicators?.ma5);
  const ma20 = latestNumeric(indicators?.ma20);
  const macd = indicators?.macd;
  const dif = latestNumeric(macd?.dif);
  const dea = latestNumeric(macd?.dea);
  const histogram = latestNumeric(macd?.histogram);
  const rsi14 = latestNumeric(indicators?.rsi14);
  const lastCandle = data.candles.length > 0 ? data.candles[data.candles.length - 1] : null;
  const latestDate = lastCandle ? normalizeDateLabel(lastCandle.date) : '—';
  const macdTone = histogram === null ? qh.muted : changeColor(histogram);
  const rsiTone = rsi14 === null ? qh.muted : rsi14 >= 70 ? qh.up : rsi14 <= 30 ? qh.down : qh.ink;
  const rsiZone = rsi14 === null ? '' : rsi14 >= 70 ? '超买区' : rsi14 <= 30 ? '超卖区' : '中性区';
  const macdInsufficient = dif === null && dea === null && histogram === null;

  const fundFlow = data.fundFlow;
  const flowAvailable = fundFlow?.status === 'ok';
  const flowPoints = fundFlow?.points ?? [];
  const latestFlow = flowPoints.length > 0 ? flowPoints[flowPoints.length - 1] : null;
  const flowRows = flowPoints.slice(-5).reverse();
  const mainNet = latestFlow ? latestFlow.mainNet : null;
  const flowSub = flowAvailable
    ? latestFlow ? '最近交易日 ' + normalizeDateLabel(latestFlow.date) + ' · 单位元' : INSUFFICIENT_TEXT
    : '资金流向数据暂不可用';
  const flowValue = flowAvailable ? formatFlowAmount(mainNet) : '—';
  const flowTone = flowAvailable && mainNet !== null ? changeColor(mainNet) : qh.muted;

  const validSignals = data.signals.filter((signal) => SIGNAL_TYPES.has(signal.type));
  const signalCount = validSignals.length;
  const recentSignals = validSignals
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, RECENT_SIGNAL_LIMIT);

  return (
    <Box sx={{ mt: 2, minWidth: 0 }}>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent="space-between" alignItems="center" sx={{ mb: 0.9 }}>
        <Typography variant="h6" sx={{ color: qh.ink, fontSize: { xs: '1rem', sm: '1.05rem' }, fontWeight: 650 }}>最新指标</Typography>
        <Typography sx={{ fontSize: 11, color: qh.faint }}>
          {latestDate !== '—' ? '日K最新 ' + latestDate + ' · ' : ''}指标按前复权收盘计算
        </Typography>
      </Stack>
      <Box
        role="list"
        aria-label="最新量化指标"
        sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(3, minmax(0, 1fr))', md: 'repeat(5, minmax(0, 1fr))' }, gap: 1 }}
      >
        <MetricCard label="MA5" value={formatIndicator(ma5)} sub="5 日简单均线" insufficient={ma5 === null} />
        <MetricCard label="MA20" value={formatIndicator(ma20)} sub="20 日简单均线" insufficient={ma20 === null} />
        <MetricCard label="RSI14" value={formatIndicator(rsi14)} sub={rsi14 === null ? undefined : '参考 30 / 70 · ' + rsiZone} tone={rsiTone} insufficient={rsi14 === null} />
        <MetricCard label="MACD 柱" value={formatIndicator(histogram)} sub={'DIF ' + formatIndicator(dif) + ' · DEA ' + formatIndicator(dea)} tone={macdTone} insufficient={macdInsufficient} />
        <MetricCard label="主力净流入" value={flowValue} sub={flowSub} tone={flowTone} wideOnMobile />
      </Box>

      <Box component="section" aria-label="区间信号" sx={{ mt: 2.1, pt: 1.8, borderTop: '1px dashed', borderColor: qh.line }}>
        <Stack direction="row" spacing={0.8} useFlexGap flexWrap="wrap" justifyContent="space-between" alignItems="center" sx={{ mb: 0.9 }}>
          <Stack direction="row" spacing={0.8} alignItems="center" useFlexGap flexWrap="wrap">
            <Typography variant="h6" sx={{ color: qh.ink, fontSize: { xs: '1rem', sm: '1.05rem' }, fontWeight: 650 }}>区间信号</Typography>
            {signalCount > 0 && (
              <Chip
                label={signalCount > RECENT_SIGNAL_LIMIT ? '最近 ' + recentSignals.length + ' / 共 ' + signalCount + ' 条' : '共 ' + signalCount + ' 条'}
                size="small"
                sx={{ height: 20, bgcolor: qh.mist, color: qh.sageDeep, fontSize: 10, fontWeight: 700, '& .MuiChip-label': { px: 0.8 } }}
              />
            )}
          </Stack>
          {signalCount > 0 && <Typography sx={{ fontSize: 11, color: qh.faint }}>最新在前 · 量价异动</Typography>}
        </Stack>

        {recentSignals.length === 0 ? (
          <Box sx={{ p: 1.4, textAlign: 'center', borderRadius: '8px', bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: qh.line }}>
            <Typography variant="body2" sx={{ color: qh.muted }}>本区间未识别到放量、涨停或跌停信号。</Typography>
          </Box>
        ) : (
          <>
            <Box
              component="ul"
              aria-label="区间信号列表"
              sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))' }, gap: 0.75 }}
            >
              {recentSignals.map((signal, index) => {
                const tone = signalTone(signal.direction);
                return (
                  <Box
                    component="li"
                    key={signal.date + '-' + signal.type + '-' + index}
                    sx={{ display: 'flex', alignItems: 'center', gap: 0.7, minWidth: 0, px: '9px', py: '6px', borderRadius: '8px', bgcolor: tone.bg, border: '1px solid', borderColor: tone.border }}
                  >
                    <Typography component="span" sx={{ fontFamily: monoStack, fontSize: 11.3, color: qh.inkSoft, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', flexShrink: 0 }}>
                      {normalizeDateLabel(signal.date)}
                    </Typography>
                    <Box component="span" sx={{ px: 0.7, py: '1px', borderRadius: '5px', bgcolor: 'rgba(255,255,255,0.78)', color: tone.fg, fontSize: 11, fontWeight: 700, lineHeight: 1.5, whiteSpace: 'nowrap', flexShrink: 0 }}>
                      {signal.label || SIGNAL_FALLBACK_LABEL[signal.type] || signal.type}
                    </Box>
                    <Typography component="span" sx={{ ml: 'auto', fontSize: 11.3, fontWeight: 650, color: tone.fg, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', flexShrink: 0 }}>
                      {signalValueText(signal)}
                    </Typography>
                  </Box>
                );
              })}
            </Box>
            <Typography sx={{ mt: 0.65, fontSize: 10.5, color: qh.faint, lineHeight: 1.65 }}>
              量比 = 当日成交量 ÷ 前 5 日均量（不含当日）；涨停 / 跌停项显示当日涨跌幅。
            </Typography>
          </>
        )}
      </Box>

      <Box component="section" aria-label="近5日资金流向" sx={{ mt: 2.1, pt: 1.8, borderTop: '1px dashed', borderColor: qh.line }}>
        <Stack direction="row" spacing={0.8} useFlexGap flexWrap="wrap" justifyContent="space-between" alignItems="center" sx={{ mb: 0.75 }}>
          <Stack direction="row" spacing={0.8} alignItems="center" useFlexGap flexWrap="wrap">
            <Typography variant="h6" sx={{ color: qh.ink, fontSize: { xs: '1rem', sm: '1.05rem' }, fontWeight: 650 }}>近5日资金流向</Typography>
            <Chip label="单位：元" size="small" sx={{ height: 20, bgcolor: qh.mist, color: qh.sageDeep, fontSize: 10, fontWeight: 700, '& .MuiChip-label': { px: 0.8 } }} />
          </Stack>
          {flowAvailable && flowRows.length > 0 && (
            <Typography sx={{ fontSize: 11, color: qh.faint }}>最近 {flowRows.length} 个交易日 · 最新在上</Typography>
          )}
        </Stack>

        {!flowAvailable ? (
          <Box sx={{ p: 1.4, textAlign: 'center', borderRadius: '8px', bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: qh.line }}>
            <Typography variant="body2" sx={{ color: qh.muted }}>资金流向数据暂不可用</Typography>
          </Box>
        ) : flowRows.length === 0 ? (
          <Box sx={{ p: 1.4, textAlign: 'center', borderRadius: '8px', bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: qh.line }}>
            <Typography variant="body2" sx={{ color: qh.muted }}>{INSUFFICIENT_TEXT}</Typography>
          </Box>
        ) : (
          <>
            <Box sx={{ width: '100%', maxWidth: '100%', overflowX: 'auto', border: '1px solid', borderColor: qh.line, borderRadius: '8px', bgcolor: qh.surface }}>
              <Box
                component="table"
                aria-label="近5日资金流向明细表"
                sx={{ width: '100%', minWidth: 540, borderCollapse: 'collapse', '& tbody tr:last-of-type td': { borderBottom: 0 } }}
              >
                <Box component="thead" sx={{ bgcolor: qh.surfaceSoft }}>
                  <Box component="tr">
                    <Box component="th" scope="col" sx={{ ...flowHeadCell, textAlign: 'left' }}>日期</Box>
                    {FLOW_COLUMNS.map((column) => (
                      <Box component="th" key={column.key} scope="col" sx={{ ...flowHeadCell, color: column.key === 'mainNet' ? qh.ink : qh.muted }}>{column.label}</Box>
                    ))}
                  </Box>
                </Box>
                <Box component="tbody">
                  {flowRows.map((row, rowIndex) => (
                    <Box component="tr" key={row.date + '-' + rowIndex}>
                      <Box component="td" sx={{ ...flowBodyCell, textAlign: 'left', color: qh.ink, fontWeight: 500 }}>{normalizeDateLabel(row.date)}</Box>
                      {FLOW_COLUMNS.map((column) => {
                        const value = row[column.key];
                        return (
                          <Box
                            component="td"
                            key={column.key}
                            sx={{ ...flowBodyCell, color: value === null ? qh.faint : changeColor(value), fontWeight: column.key === 'mainNet' ? 650 : 500 }}
                          >
                            {formatFlowAmount(value)}
                          </Box>
                        );
                      })}
                    </Box>
                  ))}
                </Box>
              </Box>
            </Box>
            <Typography sx={{ mt: 0.65, fontSize: 10.5, color: qh.faint, lineHeight: 1.65 }}>
              金额按元计，以万 / 亿紧凑显示；正值为净流入、负值为净流出；“—”表示该日数据缺失。
            </Typography>
          </>
        )}
      </Box>
    </Box>
  );
}
