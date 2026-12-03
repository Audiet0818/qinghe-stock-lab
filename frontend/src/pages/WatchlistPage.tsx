import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded';
import IconButton from '@mui/material/IconButton';
import ListItemButton from '@mui/material/ListItemButton';
import Paper from '@mui/material/Paper';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import StarRounded from '@mui/icons-material/StarRounded';
import StarOutlineRounded from '@mui/icons-material/StarOutlineRounded';
import { EmptyState } from '../components/EmptyState';
import { PageHeader } from '../components/PageHeader';
import { useCatalog } from '../hooks/useCatalog';
import { changeColor, currencyOf, formatPercent, formatPrice, formatSymbolTag, initialsOf } from '../format';
import { monoStack, qh } from '../theme';
import { MODE_LABEL } from '../types';
import type { Mode, StockSummary } from '../types';

interface WatchlistPageProps {
  symbols: string[];
  onSelect: (symbol: string) => void;
  onToggleWatch: (stock: StockSummary) => void;
  onExplore: () => void;
  mode: Mode;
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Box sx={{ px: { xs: 1.6, sm: 2.2 }, py: 1.6 }}>
      <Typography sx={{ fontSize: 10.5, color: qh.faint, letterSpacing: '0.05em' }}>{label}</Typography>
      <Typography sx={{ fontSize: { xs: 20, sm: 24 }, fontWeight: 700, color: color ?? qh.ink, fontVariantNumeric: 'tabular-nums', mt: 0.2 }}>
        {value}
      </Typography>
    </Box>
  );
}

export function WatchlistPage({ symbols, onSelect, onToggleWatch, onExplore, mode }: WatchlistPageProps) {
  const catalog = useCatalog(mode);
  const rows = symbols
    .map((symbol) => catalog.data?.items.find((item) => item.symbol === symbol))
    .filter((item): item is StockSummary => Boolean(item));
  const changes = rows
    .map((item) => item.changePercent)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const up = changes.filter((value) => value > 0).length;
  const down = changes.filter((value) => value < 0).length;
  const average = changes.length ? changes.reduce((sum, value) => sum + value, 0) / changes.length : null;
  const loading = catalog.loading && symbols.length > 0;
  const asOf = catalog.data?.asOf ?? null;
  const source = catalog.data?.dataSource ?? null;
  const cache = catalog.data?.metadata?.cache;

  return (
    <Box className="qh-page">
      <PageHeader
        code="WATCHLIST"
        title="自选清单"
        subtitle={
          mode === 'live'
            ? `收藏的真实 A 股聚在一起，随时回到它们的走势；自选与演示模式独立保存。`
            : '收藏的演示样本聚在一起，随时回到它们的走势；自选与真实模式独立保存。'
        }
        asOf={asOf}
        source={source}
        cache={cache}
        mode={mode}
      />

      <Paper sx={{ borderRadius: '12px', border: '1px solid', borderColor: qh.line, mb: 2.2, bgcolor: 'rgba(255,255,255,0.92)' }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', '& > *': { borderRight: '1px solid', borderColor: qh.line }, '& > *:last-child': { borderRight: 0 } }}>
          <Stat label={mode === 'live' ? '收藏数量' : '收藏样本'} value={String(symbols.length)} />
          <Stat label="上涨 / 下跌" value={`${up} / ${down}`} color={up >= down ? qh.up : qh.down} />
          <Stat label="自选平均涨跌" value={average === null ? '—' : formatPercent(average)} color={average === null ? undefined : changeColor(average)} />
        </Box>
      </Paper>

      <Paper sx={{ borderRadius: '12px', border: '1px solid', borderColor: qh.line, overflow: 'hidden', bgcolor: 'rgba(255,255,255,0.94)' }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: { xs: 2, sm: 2.6 }, pt: 2.2, pb: 1.6 }}>
          <Box>
            <Typography variant="h5" sx={{ color: qh.ink }}>
              {mode === 'live' ? '收藏的股票' : '收藏的样本'}
            </Typography>
            <Typography sx={{ fontSize: 11.5, color: qh.faint, mt: 0.2 }}>
              按收藏时间排列 · {MODE_LABEL[mode]} · 点击查看走势
            </Typography>
          </Box>
          {symbols.length > 0 && (
            <Typography sx={{ fontSize: 10.5, color: qh.faint, fontFamily: monoStack }}>{rows.length} 支</Typography>
          )}
        </Stack>

        <Box sx={{ px: { xs: 1.2, sm: 1.6 }, pb: 1.6 }}>
          {loading && (
            <Stack spacing={0.6}>
              {symbols.map((symbol) => (
                <Skeleton key={symbol} variant="rounded" height={64} sx={{ borderRadius: '8px' }} />
              ))}
            </Stack>
          )}

          {!loading && catalog.error && symbols.length > 0 && (
            <Box sx={{ py: 4, textAlign: 'center' }}>
              <Typography sx={{ fontSize: 13, color: qh.up, fontWeight: 600 }}>{catalog.error.message}</Typography>
              <Button size="small" variant="outlined" onClick={catalog.reload} sx={{ mt: 1.2 }}>
                重新加载
              </Button>
            </Box>
          )}

          {!loading && !catalog.error && symbols.length === 0 && (
            <EmptyState
              icon={<StarOutlineRounded sx={{ fontSize: 30 }} />}
              title={mode === 'live' ? '还没有收藏股票' : '还没有收藏样本'}
              description={`在行情概览里点击星标，把关注的股票收进来；${MODE_LABEL[mode]}的自选独立保存在本机浏览器，切换模式不会混用。`}
              action={
                <Button variant="contained" onClick={onExplore} sx={{ mt: 0.5 }}>
                  去行情概览挑一支
                </Button>
              }
            />
          )}

          {!loading && !catalog.error && symbols.length > 0 && rows.length === 0 && (
            <EmptyState
              compact
              icon={<StarOutlineRounded />}
              title={mode === 'live' ? '收藏的股票暂不可用' : '收藏的样本暂不可用'}
              description={
                mode === 'live'
                  ? '这些代码不在当前真实行情样本中，可以回到行情概览重新选择。'
                  : '这些代码不在当前演示样本中，可以回到行情概览重新选择。'
              }
              action={<Button size="small" variant="outlined" onClick={onExplore}>{mode === 'live' ? '浏览行情' : '浏览样本'}</Button>}
            />
          )}

          {!loading && !catalog.error && rows.length > 0 && (
            <Stack spacing={0.4}>
              {rows.map((item, index) => {
                const currency = currencyOf(item.currency);
                return (
                  <ListItemButton
                    key={item.symbol}
                    onClick={() => onSelect(item.symbol)}
                    aria-label={`查看 ${item.name} 的行情`}
                    sx={{
                      px: { xs: 1.2, sm: 1.6 },
                      py: 1.15,
                      gap: { xs: 1, sm: 1.5 },
                      borderRadius: '8px',
                      border: '1px solid transparent',
                      '&:hover': { bgcolor: qh.surfaceSoft, borderColor: qh.line },
                    }}
                  >
                    <Typography sx={{ fontFamily: monoStack, fontSize: 11, color: qh.faint, width: 22, flex: '0 0 auto', display: { xs: 'none', sm: 'block' } }}>
                      {String(index + 1).padStart(2, '0')}
                    </Typography>
                    <Box sx={{ width: 40, height: 40, borderRadius: '10px', bgcolor: qh.mist, color: qh.sageDeep, display: 'grid', placeItems: 'center', fontSize: 15, fontWeight: 700, flex: '0 0 auto' }}>
                      {initialsOf(item.name)}
                    </Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography noWrap sx={{ fontSize: 14, fontWeight: 650, color: qh.ink }}>
                        {item.name}
                      </Typography>
                      <Typography noWrap sx={{ fontSize: 10.8, color: qh.faint, mt: 0.1 }}>
                        <Box component="span" sx={{ fontFamily: monoStack }}>{formatSymbolTag(item.symbol)}</Box> · {item.exchange} · {item.sector}
                      </Typography>
                    </Box>
                    <Box sx={{ textAlign: 'right', flex: '0 0 auto' }}>
                      <Typography sx={{ fontSize: 14, fontWeight: 650, color: qh.ink, fontFamily: monoStack }}>
                        {item.price == null ? '—' : `${currency.symbol}${formatPrice(item.price)}`}
                      </Typography>
                      <Box
                        component="span"
                        sx={{
                          display: 'inline-block',
                          mt: 0.2,
                          px: 0.7,
                          py: 0.1,
                          borderRadius: '6px',
                          bgcolor: changeColor(item.changePercent) === qh.up ? qh.upSoft : item.changePercent != null && item.changePercent < 0 ? qh.downSoft : qh.surfaceSoft,
                          color: changeColor(item.changePercent),
                          fontSize: 10.5,
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {formatPercent(item.changePercent)}
                      </Box>
                    </Box>
                    <Tooltip title="移出自选" arrow>
                      <IconButton
                        aria-label={`将 ${item.name} 移出自选`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onToggleWatch(item);
                        }}
                        sx={{ color: '#C68A21' }}
                      >
                        <StarRounded sx={{ fontSize: 19 }} />
                      </IconButton>
                    </Tooltip>
                    <ChevronRightRounded sx={{ fontSize: 18, color: qh.faint, display: { xs: 'none', sm: 'block' } }} />
                  </ListItemButton>
                );
              })}
            </Stack>
          )}
        </Box>
      </Paper>
    </Box>
  );
}
