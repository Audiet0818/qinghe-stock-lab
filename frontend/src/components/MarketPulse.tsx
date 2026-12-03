import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Divider from '@mui/material/Divider';
import LinearProgress from '@mui/material/LinearProgress';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import InsightsRounded from '@mui/icons-material/InsightsRounded';
import { changeColor, formatPercent } from '../format';
import { monoStack, qh } from '../theme';
import { MODE_LABEL } from '../types';
import type { Mode, StockSummary } from '../types';

interface MarketPulseProps {
  items: StockSummary[];
  total: number;
  loading: boolean;
  watchCount: number;
  onOpenWatchlist: () => void;
  mode: Mode;
}

function StatTile({ label, value, color, onClick }: { label: string; value: string; color?: string; onClick?: () => void }) {
  const content = (
    <>
      <Typography sx={{ fontSize: 10.5, color: qh.faint, letterSpacing: '0.04em' }}>{label}</Typography>
      <Typography sx={{ fontSize: 18, fontWeight: 700, color: color ?? qh.ink, fontVariantNumeric: 'tabular-nums', mt: 0.2 }}>
        {value}
      </Typography>
    </>
  );
  if (onClick) {
    return (
      <ButtonBase
        onClick={onClick}
        sx={{
          flexDirection: 'column',
          alignItems: 'flex-start',
          p: 1.2,
          borderRadius: '8px',
          bgcolor: qh.surfaceSoft,
          border: '1px solid',
          borderColor: 'rgba(231,237,227,0.9)',
          textAlign: 'left',
          '&:hover': { bgcolor: qh.mist },
        }}
      >
        {content}
      </ButtonBase>
    );
  }
  return (
    <Box sx={{ p: 1.2, borderRadius: '8px', bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: 'rgba(231,237,227,0.9)' }}>
      {content}
    </Box>
  );
}

export function MarketPulse({ items, total, loading, watchCount, onOpenWatchlist, mode }: MarketPulseProps) {
  const changes = items
    .map((item) => item.changePercent)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const up = changes.filter((value) => value > 0).length;
  const down = changes.filter((value) => value < 0).length;
  const flat = changes.length - up - down;
  const missing = items.length - changes.length;
  const average = changes.length ? changes.reduce((sum, value) => sum + value, 0) / changes.length : null;
  const denominator = Math.max(items.length, 1);

  return (
    <Paper
      component="section"
      aria-label={mode === 'live' ? '行情概览' : '演示样本概览'}
      sx={{ p: 2.3, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: 'rgba(255,255,255,0.92)' }}
    >
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
        <Box>
          <Typography variant="h5" sx={{ color: qh.ink }}>
            {mode === 'live' ? '行情速览' : '样本速览'}
          </Typography>
          <Typography sx={{ fontSize: 11.5, color: qh.faint, mt: 0.25 }}>
            {total} 支{MODE_LABEL[mode]}的当日表现
          </Typography>
        </Box>
        <Box sx={{ width: 34, height: 34, borderRadius: '8px', bgcolor: qh.sageSoft, color: qh.sageDeep, display: 'grid', placeItems: 'center' }}>
          <InsightsRounded sx={{ fontSize: 19 }} />
        </Box>
      </Stack>

      {loading ? (
        <Box sx={{ mt: 2.2 }}>
          <LinearProgress />
          <Typography sx={{ fontSize: 11.5, color: qh.faint, mt: 1.5 }}>{mode === 'live' ? '正在整理行情表现…' : '正在整理样本表现…'}</Typography>
        </Box>
      ) : (
        <>
          <Box sx={{ mt: 2.1 }}>
            <Typography sx={{ fontSize: 10.5, color: qh.faint }}>{mode === 'live' ? '平均涨跌' : '样本平均涨跌'}</Typography>
            <Stack direction="row" alignItems="baseline" spacing={0.7}>
              <Typography
                sx={{
                  fontSize: 30,
                  fontWeight: 700,
                  lineHeight: 1.25,
                  color: changeColor(average),
                  fontVariantNumeric: 'tabular-nums',
                  letterSpacing: '-0.02em',
                }}
              >
                {formatPercent(average)}
              </Typography>
              <Typography sx={{ fontSize: 10.5, color: qh.faint }}>当日</Typography>
            </Stack>
          </Box>

          <Stack direction="row" sx={{ height: 9, borderRadius: '99px', overflow: 'hidden', bgcolor: qh.line, mt: 1.4, gap: '2px' }}>
            {up > 0 && <Box sx={{ width: `${(up / denominator) * 100}%`, bgcolor: qh.up }} />}
            {flat > 0 && <Box sx={{ width: `${(flat / denominator) * 100}%`, bgcolor: '#C9D2C8' }} />}
            {down > 0 && <Box sx={{ width: `${(down / denominator) * 100}%`, bgcolor: qh.down }} />}
          </Stack>
          <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.8 }}>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: qh.up }} />
              <Typography sx={{ fontSize: 10.5, color: qh.muted }}>上涨 {up}</Typography>
            </Stack>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: '#C9D2C8' }} />
              <Typography sx={{ fontSize: 10.5, color: qh.muted }}>平盘 {flat}{missing > 0 ? ` · 缺 ${missing}` : ''}</Typography>
            </Stack>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: qh.down }} />
              <Typography sx={{ fontSize: 10.5, color: qh.muted }}>下跌 {down}</Typography>
            </Stack>
          </Stack>

          <Divider sx={{ my: 2, borderColor: qh.line }} />

          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
            <StatTile label={mode === 'live' ? '标的数量' : '样本数量'} value={String(total)} />
            <StatTile label="我的自选" value={String(watchCount)} color={qh.primaryDeep} onClick={onOpenWatchlist} />
            <StatTile label={mode === 'live' ? '上涨' : '上涨样本'} value={String(up)} color={qh.up} />
            <StatTile label={mode === 'live' ? '下跌' : '下跌样本'} value={String(down)} color={qh.down} />
          </Box>

          <Typography sx={{ fontSize: 10.5, color: qh.faint, mt: 1.6, fontFamily: monoStack }}>
            {changes.length} 个当日涨跌幅 · {MODE_LABEL[mode]}
            {missing > 0 ? ` · ${missing} 个暂缺` : ''}
          </Typography>
        </>
      )}
    </Paper>
  );
}
