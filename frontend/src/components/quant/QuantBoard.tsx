import { useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Paper from '@mui/material/Paper';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import { useQuant, useQuantIntraday } from '../../hooks/useQuant';
import { formatAsOf } from '../../format';
import { qh } from '../../theme';
import { RANGES, RANGE_LABEL } from '../../types';
import type { RangeKey } from '../../types';
import { QuantCompareChart } from './QuantCompareChart';
import { QuantDailyChart } from './QuantDailyChart';
import { QuantInsights } from './QuantInsights';
import { QuantIntradayChart } from './QuantIntradayChart';

type QuantView = 'daily' | 'intraday' | 'compare';

interface QuantBoardProps {
  symbol: string;
  range: RangeKey;
  onRangeChange: (range: RangeKey) => void;
}

function QuantError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <Box role="alert" sx={{ mt: 1.6, p: { xs: 1.5, sm: 1.8 }, borderRadius: '10px', bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: qh.line, textAlign: 'center' }}>
      <Typography sx={{ fontSize: 12.5, color: qh.inkSoft, lineHeight: 1.7 }}>{error.message}</Typography>
      <Button size="small" startIcon={<RefreshRounded sx={{ fontSize: 16 }} />} onClick={onRetry} sx={{ mt: 0.8 }}>
        重新读取
      </Button>
    </Box>
  );
}

function QuantLoading({ view }: { view: QuantView }) {
  const chartHeight = view === 'daily' ? 486 : 360;
  const showInsights = view !== 'intraday';
  const label = view === 'intraday' ? '分时数据加载中' : '量化数据加载中';
  return (
    <Box role="status" aria-live="polite" aria-label={label} sx={{ mt: 1.6, minWidth: 0 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.4 }}>
        <Skeleton variant="rounded" width={148} height={30} sx={{ borderRadius: '8px' }} />
        <Skeleton variant="rounded" width={62} height={24} sx={{ borderRadius: '8px' }} />
        <Skeleton variant="rounded" width={110} height={22} sx={{ ml: 'auto !important', borderRadius: '8px', display: { xs: 'none', sm: 'block' } }} />
      </Stack>
      <Skeleton variant="rounded" height={chartHeight} sx={{ borderRadius: '10px' }} />
      {showInsights && (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(3, minmax(0, 1fr))', md: 'repeat(5, minmax(0, 1fr))' }, gap: 1, mt: 2 }}>
            {Array.from({ length: 5 }).map((_, index) => (
              <Skeleton key={index} variant="rounded" height={74} sx={{ borderRadius: '8px', gridColumn: index === 4 ? { xs: '1 / -1', sm: 'auto' } : undefined }} />
            ))}
          </Box>
          <Skeleton variant="rounded" height={132} sx={{ mt: 2, borderRadius: '10px' }} />
        </>
      )}
    </Box>
  );
}

function QuantIntradayPanel({ symbol }: { symbol: string }) {
  const { data, loading, error, reload } = useQuantIntraday(symbol);
  if (loading) return <QuantLoading view="intraday" />;
  if (error) return <QuantError error={error} onRetry={reload} />;
  if (!data) return null;
  return <QuantIntradayChart data={data} />;
}

/** 量化看板：统一管理日K / 分时 / 对比视图与统计区间；仅真实模式由 MarketPage 渲染。 */
export function QuantBoard({ symbol, range, onRangeChange }: QuantBoardProps) {
  const [view, setView] = useState<QuantView>('daily');
  const { data, loading, error, reload } = useQuant(symbol, range);
  const isIntraday = view === 'intraday';
  const subtitle = isIntraday
    ? '腾讯分时 · 最新交易日 · 均价为当日累计成交均价'
    : '腾讯前复权日线 · ' + RANGE_LABEL[range] + ' · 上证指数对比 · 东方财富资金流';
  // 日线 asOf 可能为空（源数据缺少时间字段）；空值统一显示 —，不让页面退回为“未标注”提示语。
  const asOfSuffix = !isIntraday && data ? ` · 数据截至 ${data.asOf ? formatAsOf(data.asOf) : '—'}` : '';

  return (
    <Paper
      id="quant-board"
      component="section"
      aria-label="量化看板"
      aria-busy={!isIntraday && loading}
      sx={{ mt: 2, p: { xs: 1.8, sm: 2.4 }, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: 'rgba(255,255,255,0.94)', minWidth: 0, maxWidth: '100%' }}
    >
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.2} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }}>
        <Box sx={{ minWidth: 0 }}>
          <Stack direction="row" spacing={0.9} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography variant="h5" sx={{ color: qh.ink }}>量化看板</Typography>
            <Chip
              label={isIntraday ? '真实分时' : '真实行情 · 前复权'}
              size="small"
              sx={{ height: 20, bgcolor: qh.mist, color: qh.sageDeep, fontSize: 10, fontWeight: 700, '& .MuiChip-label': { px: 0.8 } }}
            />
          </Stack>
          <Typography sx={{ fontSize: 11.5, color: qh.faint, mt: 0.3, lineHeight: 1.65 }}>{subtitle}{asOfSuffix}</Typography>
        </Box>

        {!isIntraday && (
          <Stack direction="row" spacing={0.8} alignItems="center" sx={{ alignSelf: { xs: 'flex-start', sm: 'center' }, flexShrink: 0 }}>
            <Typography component="span" sx={{ fontSize: 11, color: qh.faint, whiteSpace: 'nowrap' }}>统计区间</Typography>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={range}
              onChange={(_event, next: RangeKey | null) => { if (next) onRangeChange(next); }}
              aria-label="选择量化统计区间"
              sx={{
                bgcolor: qh.mist,
                p: 0.5,
                borderRadius: '8px',
                gap: 0.25,
                '& .MuiToggleButton-root': {
                  border: 0,
                  borderRadius: '6px !important',
                  px: { xs: 1.15, sm: 1.6 },
                  py: 0.45,
                  minWidth: { xs: 38, sm: 48 },
                  fontSize: 11.5,
                  lineHeight: 1.5,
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
                <ToggleButton key={key} value={key} aria-label={RANGE_LABEL[key]} title={RANGE_LABEL[key]}>
                  {key}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Stack>
        )}
      </Stack>

      <Tabs
        value={view}
        onChange={(_event, next: QuantView) => setView(next)}
        aria-label="量化看板视图"
        sx={{
          mt: 1.6,
          minHeight: 40,
          borderBottom: '1px solid ' + qh.line,
          '& .MuiTabs-flexContainer': { gap: { xs: 0.2, sm: 0.8 } },
          '& .MuiTab-root': {
            minHeight: 40,
            minWidth: 0,
            px: { xs: 1.5, sm: 2 },
            py: 0.5,
            fontSize: 13.5,
            fontWeight: 650,
            textTransform: 'none',
            color: qh.muted,
            '&:hover': { color: qh.primaryDeep },
          },
          '& .Mui-selected': { color: qh.primaryDeep + ' !important' },
          '& .MuiTabs-indicator': { height: 2.5, borderRadius: '2px 2px 0 0', bgcolor: qh.primary },
        }}
      >
        <Tab value="daily" label="日K" />
        <Tab value="intraday" label="分时" />
        <Tab value="compare" label="对比" />
      </Tabs>

      <Box sx={{ mt: 1.7, minWidth: 0, maxWidth: '100%' }}>
        {isIntraday ? (
          <QuantIntradayPanel symbol={symbol} />
        ) : loading ? (
          <QuantLoading view={view} />
        ) : error ? (
          <QuantError error={error} onRetry={reload} />
        ) : data ? (
          <>
            {view === 'daily' ? <QuantDailyChart data={data} /> : <QuantCompareChart data={data} />}
            <QuantInsights data={data} />
          </>
        ) : null}
      </Box>
    </Paper>
  );
}
