import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import ListItemButton from '@mui/material/ListItemButton';
import Paper from '@mui/material/Paper';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import SearchOffRounded from '@mui/icons-material/SearchOffRounded';
import StarOutlineRounded from '@mui/icons-material/StarOutlineRounded';
import StarRounded from '@mui/icons-material/StarRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import { EmptyState } from './EmptyState';
import { changeColor, currencyOf, formatPercent, formatPrice, formatSymbolTag, initialsOf } from '../format';
import { monoStack, qh } from '../theme';
import type { Mode, StockSummary } from '../types';

interface StockListProps {
  items: StockSummary[];
  total: number;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onSelect: (symbol: string) => void;
  onToggleWatch: (stock: StockSummary) => void;
  isWatched: (symbol: string) => boolean;
  selectedSymbol?: string;
  query: string;
  onClearQuery: () => void;
  mode: Mode;
}

const TONES = ['#E4F0E7', '#E7EEFC', '#F7EFDF', '#F2E8EF'];
const TONE_TEXT = ['#356B52', '#2B57AE', '#8A6420', '#7C4A66'];

function toneIndex(symbol: string) {
  let hash = 0;
  for (let i = 0; i < symbol.length; i += 1) hash = (hash * 31 + symbol.charCodeAt(i)) % 997;
  return hash % TONES.length;
}

export function StockList({
  items,
  total,
  loading,
  error,
  onRetry,
  onSelect,
  onToggleWatch,
  isWatched,
  selectedSymbol,
  query,
  onClearQuery,
  mode,
}: StockListProps) {
  return (
    <Paper
      component="section"
      id="stock-list"
      aria-label={mode === 'live' ? '真实行情列表' : '演示样本列表'}
      sx={{
        borderRadius: '12px',
        border: '1px solid',
        borderColor: qh.line,
        overflow: 'hidden',
        bgcolor: 'rgba(255,255,255,0.92)',
        scrollMarginTop: 24,
      }}
    >
      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ px: { xs: 1.8, sm: 2.3 }, pt: 2.1, pb: 1.6 }}>
        <Box sx={{ minWidth: 0 }}>
          <Stack direction="row" spacing={0.8} alignItems="center">
            <Typography variant="h5" sx={{ color: qh.ink }}>
              {mode === 'live' ? '行情列表' : '样本列表'}
            </Typography>
            <Box
              component="span"
              sx={{ px: 0.9, py: 0.12, borderRadius: '6px', bgcolor: qh.mist, color: qh.sageDeep, fontSize: 10.5, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}
            >
              {items.length} / {total}
            </Box>
          </Stack>
          <Typography sx={{ fontSize: 11.5, color: qh.faint, mt: 0.2 }}>
            {query ? `“${query}” 的匹配结果` : mode === 'live' ? '点击任意一行，查看它的真实走势与指标' : '点击任意一行，查看它的走势与指标'}
          </Typography>
        </Box>
        {query && (
          <Chip
            size="small"
            label="清除搜索"
            onDelete={onClearQuery}
            deleteIcon={<CloseRounded sx={{ fontSize: 14 }} />}
            onClick={onClearQuery}
            sx={{ bgcolor: qh.surfaceSoft, color: qh.inkSoft, flex: '0 0 auto' }}
          />
        )}
      </Stack>
      <Box sx={{ mx: { xs: 1, sm: 1.2 }, mb: 1.2, maxHeight: { md: 536 }, overflowY: { md: 'auto' }, pr: { md: 0.4 } }}>
        {loading && (
          <Stack spacing={0.4} sx={{ px: 0.8, py: 0.6 }}>
            {Array.from({ length: 6 }).map((_, index) => (
              <Stack key={index} direction="row" spacing={1.4} alignItems="center" sx={{ px: 1, py: 1 }}>
                <Skeleton variant="rounded" width={38} height={38} sx={{ borderRadius: '8px' }} />
                <Box sx={{ flex: 1 }}>
                  <Skeleton width="42%" height={18} />
                  <Skeleton width="30%" height={12} />
                </Box>
                <Skeleton width={62} height={22} />
              </Stack>
            ))}
          </Stack>
        )}

        {!loading && error && (
          <Box sx={{ px: 2, py: 4, textAlign: 'center' }}>
            <Typography sx={{ fontSize: 13.5, color: qh.up, fontWeight: 600 }}>{error.message}</Typography>
            <Button size="small" variant="outlined" onClick={onRetry} sx={{ mt: 1.4 }}>
              重试
            </Button>
          </Box>
        )}

        {!loading && !error && items.length === 0 && (
          <EmptyState
            compact
            icon={<SearchOffRounded />}
            title={mode === 'live' ? '没有匹配的标的' : '没有匹配的样本'}
            description={mode === 'live' ? '换一个代码或中文名称试试，也可以清除搜索回到全部标的。' : '换一个代码或中文名称试试，也可以清除搜索回到全部样本。'}
            action={
              <Button size="small" variant="outlined" onClick={onClearQuery}>
                查看全部 {total} 支
              </Button>
            }
          />
        )}

        {!loading && !error && items.length > 0 && (
          <Stack spacing={0.25}>
            {items.map((item) => {
              const tone = toneIndex(item.symbol);
              const watched = isWatched(item.symbol);
              const selected = item.symbol === selectedSymbol;
              const currency = currencyOf(item.currency);
              return (
                <ListItemButton
                  key={item.symbol}
                  selected={selected}
                  onClick={() => onSelect(item.symbol)}
                  aria-label={`查看 ${item.name} ${item.symbol} 的行情`}
                  sx={{
                    px: { xs: 1.1, sm: 1.3 },
                    py: 1.05,
                    gap: { xs: 1, sm: 1.3 },
                    borderRadius: '8px',
                    border: '1px solid transparent',
                    transition: 'background-color .16s ease, border-color .16s ease',
                    '&:hover': { bgcolor: qh.surfaceSoft, borderColor: qh.line },
                    '&.Mui-selected': { bgcolor: 'rgba(231,238,252,0.55)', borderColor: 'rgba(47,107,228,0.16)' },
                    '&.Mui-selected:hover': { bgcolor: 'rgba(231,238,252,0.75)' },
                  }}
                >
                  <Box
                    aria-hidden
                    sx={{
                      width: 38,
                      height: 38,
                      borderRadius: '8px',
                      bgcolor: TONES[tone],
                      color: TONE_TEXT[tone],
                      display: 'grid',
                      placeItems: 'center',
                      fontSize: 15,
                      fontWeight: 700,
                      flex: '0 0 auto',
                    }}
                  >
                    {initialsOf(item.name)}
                  </Box>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Stack direction="row" spacing={0.6} alignItems="center" sx={{ minWidth: 0 }}>
                      <Typography noWrap sx={{ fontSize: 13.5, fontWeight: 650, color: qh.ink }}>
                        {item.name}
                      </Typography>
                      {selected && (
                        <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: qh.primary, flex: '0 0 auto' }} />
                      )}
                    </Stack>
                    <Typography noWrap sx={{ fontSize: 10.8, color: qh.faint, mt: 0.1, fontVariantNumeric: 'tabular-nums' }}>
                      <Box component="span" sx={{ fontFamily: monoStack }}>{formatSymbolTag(item.symbol)}</Box>
                      <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}> · {item.exchange} · {item.sector}</Box>
                      <Box component="span" sx={{ display: { xs: 'inline', sm: 'none' } }}> · {item.exchange}</Box>
                    </Typography>
                  </Box>
                  <Box sx={{ textAlign: 'right', flex: '0 0 auto', minWidth: { xs: 64, sm: 82 } }}>
                    <Typography sx={{ fontSize: 13, fontWeight: 650, color: qh.ink, fontVariantNumeric: 'tabular-nums', fontFamily: monoStack }}>
                      {item.price == null ? '—' : `${currency.symbol}${formatPrice(item.price)}`}
                    </Typography>
                    <Typography sx={{ fontSize: 10.8, fontWeight: 650, color: changeColor(item.change), fontVariantNumeric: 'tabular-nums' }}>
                      {formatPercent(item.changePercent)}
                    </Typography>
                  </Box>
                  <Tooltip title={watched ? '移出自选' : '加入自选'} arrow>
                    <IconButton
                      size="small"
                      aria-label={watched ? `将 ${item.name} 移出自选` : `将 ${item.name} 加入自选`}
                      aria-pressed={watched}
                      onClick={(event) => {
                        event.stopPropagation();
                        onToggleWatch(item);
                      }}
                      sx={{ color: watched ? '#C68A21' : qh.faint, flex: '0 0 auto' }}
                    >
                      {watched ? <StarRounded sx={{ fontSize: 18 }} /> : <StarOutlineRounded sx={{ fontSize: 18 }} />}
                    </IconButton>
                  </Tooltip>
                </ListItemButton>
              );
            })}
          </Stack>
        )}
      </Box>
    </Paper>
  );
}
