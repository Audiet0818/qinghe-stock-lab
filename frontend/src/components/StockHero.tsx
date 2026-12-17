import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import ArrowDownwardRounded from '@mui/icons-material/ArrowDownwardRounded';
import ArrowUpwardRounded from '@mui/icons-material/ArrowUpwardRounded';
import CloudOffRounded from '@mui/icons-material/CloudOffRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import StarOutlineRounded from '@mui/icons-material/StarOutlineRounded';
import StarRounded from '@mui/icons-material/StarRounded';
import { PriceChart } from './PriceChart';
import {
  changeBg,
  changeColor,
  currencyOf,
  formatAsOf,
  formatCompact,
  formatPercent,
  formatPrice,
  formatSigned,
  formatSymbolTag,
  initialsOf,
  sourceLabel,
} from '../format';
import { monoStack, qh } from '../theme';
import { MODE_LABEL } from '../types';
import type { CacheState, Mode, RangeKey, StockResponse } from '../types';
import { RANGES, RANGE_LABEL } from '../types';

interface StockHeroProps {
  data: StockResponse | null;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  range: RangeKey;
  onRangeChange: (range: RangeKey) => void;
  watched: boolean;
  onToggleWatch: () => void;
  mode: Mode;
  cache?: CacheState;
  /** 真实模式由量化看板统一管理区间和走势图，此时隐藏旧的价格走势区。 */
  showPriceChart?: boolean;
}

const EXCHANGE_LABEL: Record<string, string> = {
  SSE: '上交所',
  SZSE: '深交所',
  NASDAQ: '纳斯达克',
  NYSE: '纽交所',
  HKEX: '港交所',
};

const AVATAR_TONES = [
  { bg: '#E4F0E7', fg: '#356B52' },
  { bg: '#E7EEFC', fg: '#2B57AE' },
  { bg: '#F7EFDF', fg: '#8A6420' },
  { bg: '#F2E8EF', fg: '#7C4A66' },
];

function toneOf(symbol: string) {
  let hash = 0;
  for (let i = 0; i < symbol.length; i += 1) hash = (hash * 31 + symbol.charCodeAt(i)) % 997;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function exchangeLabel(exchange: string) {
  return EXCHANGE_LABEL[exchange] ?? exchange;
}

function Metric({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <Box
      sx={{
        px: { xs: 1.3, sm: 1.5 },
        py: { xs: 1.15, sm: 1.3 },
        borderRadius: '8px',
        bgcolor: qh.surfaceSoft,
        border: '1px solid',
        borderColor: 'rgba(231,237,227,0.85)',
        minWidth: 0,
      }}
    >
      <Typography sx={{ fontSize: 10.5, color: qh.faint, letterSpacing: '0.05em', mb: 0.3 }}>{label}</Typography>
      <Typography
        sx={{
          fontFamily: monoStack,
          fontSize: { xs: 13, sm: 14 },
          fontWeight: 650,
          color: accent ?? qh.ink,
          fontVariantNumeric: 'tabular-nums',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {value}
      </Typography>
    </Box>
  );
}

function HeroSkeleton({ showPriceChart }: { showPriceChart: boolean }) {
  return (
    <Paper sx={{ p: { xs: 2, sm: 3 }, borderRadius: '12px', border: '1px solid', borderColor: qh.line }}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Skeleton variant="rounded" width={48} height={48} sx={{ borderRadius: '10px' }} />
        <Box sx={{ flex: 1 }}>
          <Skeleton width={150} height={26} />
          <Skeleton width={210} height={16} />
        </Box>
      </Stack>
      <Skeleton width={260} height={60} sx={{ mt: 2.4, borderRadius: '8px' }} />
      {showPriceChart && <Skeleton variant="rounded" height={288} sx={{ mt: 2, borderRadius: '12px' }} />}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(3, 1fr)', sm: 'repeat(6, 1fr)' }, gap: 1, mt: 2 }}>
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} variant="rounded" height={58} sx={{ borderRadius: '8px' }} />
        ))}
      </Box>
    </Paper>
  );
}

export function StockHero({ data, loading, error, onRetry, range, onRangeChange, watched, onToggleWatch, mode, cache, showPriceChart = true }: StockHeroProps) {
  if (!data && loading) return <HeroSkeleton showPriceChart={showPriceChart} />;

  if (!data && error) {
    return (
      <Paper
        sx={{
          p: { xs: 3, sm: 5 },
          borderRadius: '12px',
          border: '1px solid',
          borderColor: qh.line,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: 1.2,
        }}
      >
        <Box sx={{ width: 56, height: 56, borderRadius: '12px', bgcolor: qh.upSoft, color: qh.up, display: 'grid', placeItems: 'center' }}>
          <CloudOffRounded />
        </Box>
        <Typography variant="h5">走势暂时没有送达</Typography>
        <Typography sx={{ fontSize: 13, color: qh.muted, maxWidth: 360 }}>{error.message}</Typography>
        <Button variant="outlined" onClick={onRetry} sx={{ mt: 1 }}>
          重新加载
        </Button>
      </Paper>
    );
  }

  if (!data) return null;

  const { stock, history, asOf, dataSource } = data;
  const tone = toneOf(stock.symbol);
  const currency = currencyOf(stock.currency);
  const rising = typeof stock.change === 'number' && Number.isFinite(stock.change) ? stock.change >= 0 : null;
  const firstClose = history.length > 0 ? history[0].close : null;
  const lastClose = history.length > 0 ? history[history.length - 1].close : null;
  const rangeChange =
    typeof firstClose === 'number' && Number.isFinite(firstClose) && firstClose > 0 && typeof lastClose === 'number' && Number.isFinite(lastClose)
      ? ((lastClose - firstClose) / firstClose) * 100
      : null;
  const rangeColor = changeColor(rangeChange);
  const changeArrow = rising === null ? null : rising ? <ArrowUpwardRounded sx={{ fontSize: 14 }} /> : <ArrowDownwardRounded sx={{ fontSize: 14 }} />;
  const money = (value: number | null) => (value == null ? '—' : `${currency.symbol}${formatPrice(value)}`);

  return (
    <Paper
      component="section"
      aria-label={`${stock.name} 行情详情`}
      sx={{
        borderRadius: '12px',
        border: '1px solid',
        borderColor: qh.line,
        overflow: 'hidden',
        background:
          'linear-gradient(180deg, rgba(238,244,234,0.62) 0%, rgba(255,255,255,0) 30%), #FFFFFF',
        boxShadow: '0 46px 90px -78px rgba(27,42,34,0.55)',
      }}
    >
      <Box sx={{ px: { xs: 2, sm: 3, md: 3.6 }, pt: { xs: 2.2, md: 3.2 }, pb: { xs: 2, md: 2.6 } }}>
        <Stack direction="row" alignItems="flex-start" spacing={{ xs: 1.2, sm: 1.6 }}>
          <Box
            aria-hidden
            sx={{
              width: { xs: 44, sm: 50 },
              height: { xs: 44, sm: 50 },
              borderRadius: '10px',
              bgcolor: tone.bg,
              color: tone.fg,
              display: 'grid',
              placeItems: 'center',
              fontSize: 19,
              fontWeight: 750,
              flex: '0 0 auto',
            }}
          >
            {initialsOf(stock.name)}
          </Box>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Stack direction="row" alignItems="center" spacing={0.8} flexWrap="wrap" useFlexGap>
              <Typography component="h2" sx={{ fontSize: { xs: 20, sm: 23 }, fontWeight: 750, color: qh.ink, letterSpacing: '-0.01em', lineHeight: 1.3 }}>
                {stock.name}
              </Typography>
              <Box
                component="span"
                sx={{
                  px: 0.9,
                  py: 0.18,
                  borderRadius: '6px',
                  bgcolor: '#fff',
                  border: '1px solid',
                  borderColor: qh.line,
                  color: qh.inkSoft,
                  fontSize: 10.5,
                  fontWeight: 650,
                  fontFamily: monoStack,
                  letterSpacing: '0.04em',
                }}
              >
                {formatSymbolTag(stock.symbol)}
              </Box>
            </Stack>
            <Typography sx={{ fontSize: 12, color: qh.muted, mt: 0.45 }}>
              {exchangeLabel(stock.exchange)} · {stock.sector} · {currency.code}
            </Typography>
          </Box>
          <Stack direction="row" spacing={0.4} sx={{ mt: 0.2 }}>
            <Tooltip title={watched ? '移出自选' : '加入自选'} arrow>
              <IconButton
                aria-label={watched ? `将 ${stock.name} 移出自选` : `将 ${stock.name} 加入自选`}
                aria-pressed={watched}
                onClick={onToggleWatch}
                sx={{
                  bgcolor: watched ? '#FBF1DE' : qh.surfaceSoft,
                  color: watched ? '#C68A21' : qh.muted,
                  '&:hover': { bgcolor: watched ? '#F8ECD2' : qh.mist },
                }}
              >
                {watched ? <StarRounded sx={{ fontSize: 21 }} /> : <StarOutlineRounded sx={{ fontSize: 21 }} />}
              </IconButton>
            </Tooltip>
            <Tooltip title="刷新走势" arrow>
              <IconButton aria-label="刷新走势" onClick={onRetry} sx={{ color: qh.muted, bgcolor: qh.surfaceSoft, '&:hover': { bgcolor: qh.mist } }}>
                <RefreshRounded sx={{ fontSize: 20 }} />
              </IconButton>
            </Tooltip>
          </Stack>
        </Stack>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 1.2, sm: 2 }} alignItems={{ sm: 'flex-end' }} justifyContent="space-between" sx={{ mt: { xs: 2, md: 2.6 } }}>
          <Box>
            <Stack direction="row" alignItems="baseline" spacing={0.5}>
              <Typography component="span" sx={{ fontSize: { xs: 19, sm: 23 }, fontWeight: 550, color: qh.muted }}>
                {stock.price == null ? '' : currency.symbol}
              </Typography>
              <Typography
                component="span"
                sx={{
                  fontSize: { xs: 38, sm: 50 },
                  fontWeight: 700,
                  letterSpacing: '-0.035em',
                  lineHeight: 1,
                  color: qh.ink,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {formatPrice(stock.price)}
              </Typography>
            </Stack>
            <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.2 }}>
              <Box
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.4,
                  px: 1.05,
                  py: 0.45,
                  borderRadius: '6px',
                  bgcolor: changeBg(stock.change),
                  color: changeColor(stock.change),
                  fontSize: 12.5,
                  fontWeight: 700,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {changeArrow}
                {formatSigned(stock.change)}
                <Box component="span" sx={{ opacity: 0.72, fontWeight: 600 }}>
                  {formatPercent(stock.changePercent)}
                </Box>
              </Box>
              <Typography sx={{ fontSize: 11.5, color: qh.faint }}>较上一交易日收盘</Typography>
            </Stack>
          </Box>
          <Stack direction="row" alignItems="center" spacing={0.8} sx={{ color: qh.faint }}>
            <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: qh.sage }} />
            <Typography sx={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>{asOf ? `截至 ${formatAsOf(asOf)}` : '行情时间未标注'}</Typography>
            <Typography sx={{ fontSize: 11, color: qh.faint }}>· {dataSource ? sourceLabel(dataSource, mode) : MODE_LABEL[mode]}</Typography>
            {cache === 'stale' && (
              <Typography sx={{ fontSize: 11, color: qh.amber, fontWeight: 650, display: { xs: 'none', sm: 'block' } }}>· 缓存数据</Typography>
            )}
          </Stack>
        </Stack>
      </Box>

      <Divider sx={{ borderColor: qh.line }} />

      <Box sx={{ px: { xs: 2, sm: 3, md: 3.6 }, pt: { xs: showPriceChart ? 2 : 1.4, md: showPriceChart ? 2.4 : 1.6 }, pb: { xs: 2, md: 2.8 } }}>
        {showPriceChart && (
          <>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.2} justifyContent="space-between" alignItems={{ sm: 'center' }}>
          <Box>
            <Typography variant="h6" sx={{ color: qh.ink }}>
              价格走势
            </Typography>
            <Typography sx={{ fontSize: 11.5, color: qh.faint, mt: 0.2 }}>
              {RANGE_LABEL[range]} · {history.length} 个交易日 · 收盘价
            </Typography>
          </Box>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={range}
            onChange={(_, next: RangeKey | null) => { if (next) onRangeChange(next); }}
            aria-label="选择走势区间"
            sx={{
              bgcolor: qh.mist,
              p: 0.5,
              borderRadius: '8px',
              gap: 0.25,
              alignSelf: { xs: 'flex-start', sm: 'center' },
              '& .MuiToggleButton-root': {
                border: 0,
                borderRadius: '6px !important',
                px: { xs: 1.3, sm: 1.7 },
                py: 0.5,
                minWidth: { xs: 42, sm: 50 },
                fontSize: 11.5,
                fontWeight: 650,
                color: qh.muted,
              },
              '& .MuiToggleButton-root.Mui-selected': {
                bgcolor: '#FFFFFF',
                color: qh.primaryDeep,
                boxShadow: '0 5px 12px -8px rgba(27,42,34,0.55)',
                '&:hover': { bgcolor: '#FFFFFF' },
              },
            }}
          >
            {RANGES.map((key) => (
              <ToggleButton key={key} value={key} aria-label={RANGE_LABEL[key]}>
                {key}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Stack>

        <Box sx={{ mt: { xs: 1.4, md: 1.8 } }}>
          <PriceChart history={history} previousClose={stock.previousClose ?? undefined} loading={loading} />
        </Box>

        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mt: 0.8 }}>
          <Stack direction="row" spacing={0.8} alignItems="center" sx={{ flexShrink: 0 }}>
            <Typography sx={{ fontSize: 11, color: qh.faint, whiteSpace: 'nowrap', flexShrink: 0 }}>区间</Typography>
            <Typography sx={{ fontSize: 12, fontWeight: 700, color: rangeColor, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', flexShrink: 0 }}>
              {formatPercent(rangeChange)}
            </Typography>
            <Box
              aria-hidden
              sx={{ width: '1px', height: 12, alignSelf: 'stretch', flexShrink: 0, bgcolor: qh.lineStrong, borderRadius: '1px' }}
            />
            <Typography sx={{ fontSize: 11, color: qh.faint, whiteSpace: 'nowrap', flexShrink: 0 }}>收盘</Typography>
            <Typography sx={{ fontSize: 12, fontWeight: 650, color: qh.inkSoft, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', flexShrink: 0 }}>
              {formatPrice(stock.price)}
            </Typography>
          </Stack>
          <Typography sx={{ fontSize: 10.5, color: qh.faint, display: { xs: 'none', sm: 'block' } }}>
            悬停查看每日收盘 · 方向键逐日浏览
          </Typography>
        </Stack>
          </>
        )}

        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: 'repeat(3, minmax(0,1fr))', sm: 'repeat(6, minmax(0,1fr))' },
            gap: 1,
            mt: showPriceChart ? { xs: 2, md: 2.4 } : 0,
          }}
        >
          <Metric label="开盘" value={money(stock.open)} />
          <Metric label="最高" value={money(stock.high)} accent={qh.up} />
          <Metric label="最低" value={money(stock.low)} accent={qh.down} />
          <Metric label="昨收" value={money(stock.previousClose)} />
          <Metric label="成交量" value={formatCompact(stock.volume)} />
          <Metric label="总市值" value={formatCompact(stock.marketCap)} />
        </Box>

        {stock.description && (
          <Box sx={{ mt: 2.2, pt: 1.8, borderTop: '1px dashed', borderColor: qh.line }}>
            <Typography sx={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '0.12em', color: qh.faint, mb: 0.5 }}>
              公司简介
            </Typography>
            <Typography sx={{ fontSize: 12.5, lineHeight: 1.8, color: qh.muted, maxWidth: 760 }}>{stock.description}</Typography>
          </Box>
        )}
      </Box>
    </Paper>
  );
}
