import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Chip from '@mui/material/Chip';
import Paper from '@mui/material/Paper';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded';
import StarOutlineRounded from '@mui/icons-material/StarOutlineRounded';
import { changeColor, currencyOf, formatPercent, formatPrice, formatSymbolTag, initialsOf } from '../format';
import { monoStack, qh } from '../theme';
import { MODE_LABEL } from '../types';
import type { Mode, StockSummary } from '../types';

interface WatchlistCardProps {
  symbols: string[];
  items: StockSummary[];
  loading: boolean;
  onOpen: () => void;
  onSelect: (symbol: string) => void;
  onBrowse: () => void;
  mode: Mode;
}

export function WatchlistCard({ symbols, items, loading, onOpen, onSelect, onBrowse, mode }: WatchlistCardProps) {
  const rows = symbols
    .map((symbol) => items.find((item) => item.symbol === symbol))
    .filter((item): item is StockSummary => Boolean(item))
    .slice(0, 3);

  return (
    <Paper
      component="section"
      aria-label="自选清单预览"
      sx={{ p: 2.3, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: 'rgba(255,255,255,0.92)' }}
    >
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Stack direction="row" spacing={0.8} alignItems="center">
          <Typography variant="h5" sx={{ color: qh.ink }}>
            自选清单
          </Typography>
          <Chip size="small" label={String(symbols.length)} sx={{ height: 20, bgcolor: qh.mist, color: qh.sageDeep, fontSize: 10.5, '& .MuiChip-label': { px: 0.8 } }} />
        </Stack>
        <Button size="small" endIcon={<ChevronRightRounded sx={{ fontSize: 17 }} />} onClick={onOpen} sx={{ color: qh.primaryDeep, px: 1 }}>
          全部
        </Button>
      </Stack>

      {loading && symbols.length > 0 && (
        <Stack spacing={1} sx={{ mt: 1.5 }}>
          {symbols.slice(0, 3).map((symbol) => (
            <Skeleton key={symbol} variant="rounded" height={46} sx={{ borderRadius: '8px' }} />
          ))}
        </Stack>
      )}

      {!loading && rows.length === 0 && (
        <Box sx={{ textAlign: 'center', py: 3, px: 1 }}>
          <Box sx={{ width: 44, height: 44, borderRadius: '10px', bgcolor: qh.mist, color: qh.sage, display: 'grid', placeItems: 'center', mx: 'auto', mb: 1 }}>
            <StarOutlineRounded sx={{ fontSize: 22 }} />
          </Box>
          <Typography sx={{ fontSize: 13, fontWeight: 650, color: qh.inkSoft }}>{mode === 'live' ? '还没有自选股票' : '还没有自选样本'}</Typography>
          <Typography sx={{ fontSize: 11.5, color: qh.faint, mt: 0.4, lineHeight: 1.7 }}>
            {mode === 'live' ? '点击股票右侧的星标，就能把它收进这里。' : '点击样本右侧的星标，就能把它收进这里。'}
          </Typography>
          <Button size="small" variant="outlined" onClick={onBrowse} sx={{ mt: 1.2 }}>
            {mode === 'live' ? '浏览行情' : '浏览样本'}
          </Button>
        </Box>
      )}

      {!loading && rows.length > 0 && (
        <Stack spacing={0.3} sx={{ mt: 1.2 }}>
          {rows.map((item) => {
            const currency = currencyOf(item.currency);
            return (
              <ButtonBase
                key={item.symbol}
                onClick={() => onSelect(item.symbol)}
                aria-label={`查看自选 ${item.name}`}
                sx={{
                  width: '100%',
                  justifyContent: 'flex-start',
                  gap: 1.1,
                  px: 0.9,
                  py: 0.8,
                  borderRadius: '8px',
                  '&:hover': { bgcolor: qh.surfaceSoft },
                }}
              >
                <Box sx={{ width: 30, height: 30, borderRadius: '6px', bgcolor: qh.mist, color: qh.sageDeep, display: 'grid', placeItems: 'center', fontSize: 12.5, fontWeight: 700, flex: '0 0 auto' }}>
                  {initialsOf(item.name)}
                </Box>
                <Box sx={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                  <Typography noWrap sx={{ fontSize: 12.5, fontWeight: 650, color: qh.ink }}>
                    {item.name}
                  </Typography>
                  <Typography sx={{ fontSize: 10, color: qh.faint, fontFamily: monoStack }}>{formatSymbolTag(item.symbol)}</Typography>
                </Box>
                <Box sx={{ textAlign: 'right' }}>
                  <Typography sx={{ fontSize: 12, fontWeight: 650, color: qh.ink, fontFamily: monoStack }}>
                    {item.price == null ? '—' : `${currency.symbol}${formatPrice(item.price)}`}
                  </Typography>
                  <Typography sx={{ fontSize: 10, fontWeight: 650, color: changeColor(item.change) }}>
                    {formatPercent(item.changePercent)}
                  </Typography>
                </Box>
              </ButtonBase>
            );
          })}
        </Stack>
      )}

      {symbols.length > 0 && (
        <Typography sx={{ fontSize: 10, color: qh.faint, mt: 1.2, textAlign: 'center' }}>
          自选按模式独立保存在本机 · {MODE_LABEL[mode]}
        </Typography>
      )}
    </Paper>
  );
}
