import { useState } from 'react';
import type { FormEvent } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import IconButton from '@mui/material/IconButton';
import InputBase from '@mui/material/InputBase';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import SearchRounded from '@mui/icons-material/SearchRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import { qh } from '../theme';
import { MODE_LABEL } from '../types';
import type { Mode, StockSummary } from '../types';

interface SearchPanelProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onClear: () => void;
  onExample: (symbol: string) => void;
  examples: StockSummary[];
  total: number;
  activeQuery: string;
  loading: boolean;
  mode: Mode;
}

const FALLBACK_DEMO = [
  { symbol: '600519', name: '贵州茅台' },
  { symbol: '300750', name: '宁德时代' },
  { symbol: 'AAPL', name: 'Apple' },
  { symbol: '00700', name: '腾讯控股' },
];

const FALLBACK_LIVE = [
  { symbol: '600519', name: '贵州茅台' },
  { symbol: '300750', name: '宁德时代' },
];

export function SearchPanel({ value, onChange, onSubmit, onClear, onExample, examples, total, activeQuery, loading, mode }: SearchPanelProps) {
  const [focused, setFocused] = useState(false);
  const fallback = mode === 'live' ? FALLBACK_LIVE : FALLBACK_DEMO;
  const chips = examples.length ? examples.slice(0, 4) : fallback;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };

  return (
    <Paper
      component="section"
      aria-label="搜索行情标的"
      sx={{
        p: { xs: 2, sm: 2.4, md: 2.6 },
        mb: { xs: 2.4, md: 3 },
        borderRadius: '12px',
        border: '1px solid',
        borderColor: focused ? 'rgba(47,107,228,0.42)' : qh.line,
        boxShadow: focused ? '0 26px 50px -40px rgba(47,107,228,0.45)' : '0 24px 46px -42px rgba(27,42,34,0.4)',
        bgcolor: 'rgba(255,255,255,0.88)',
        backdropFilter: 'blur(8px)',
        transition: 'border-color .2s ease, box-shadow .2s ease',
      }}
    >
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 1.6 }}>
        <Box>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="h5" sx={{ color: qh.ink }}>
              {mode === 'live' ? '查找标的' : '查找样本'}
            </Typography>
            <Box
              component="span"
              sx={{ px: 1, py: 0.15, borderRadius: '6px', bgcolor: qh.mist, color: qh.sageDeep, fontSize: 11, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}
            >
              {total > 0 ? total + ' 支' : '加载中'}
            </Box>
          </Stack>
          <Typography sx={{ fontSize: 12, color: qh.faint, mt: 0.3 }}>
            支持代码、中文名称，大小写不敏感 · 当前{MODE_LABEL[mode]}
          </Typography>
        </Box>
        {activeQuery && (
          <Chip
            size="small"
            label={`结果：${activeQuery}`}
            onDelete={onClear}
            deleteIcon={<CloseRounded sx={{ fontSize: 15 }} />}
            sx={{ alignSelf: { xs: 'flex-start', sm: 'center' }, bgcolor: qh.primarySoft, color: qh.primaryDeep, fontWeight: 650, maxWidth: '100%' }}
          />
        )}
      </Stack>

      <Box component="form" onSubmit={submit} sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1.2 }}>
        <Box
          sx={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            gap: 1.1,
            px: 1.8,
            height: 52,
            borderRadius: '10px',
            bgcolor: qh.surfaceSoft,
            border: '1px solid',
            borderColor: focused ? qh.primary : qh.line,
            transition: 'border-color .18s ease, background-color .18s ease',
            '&:focus-within': { borderColor: qh.primary, bgcolor: '#fff' },
          }}
        >
          <SearchRounded sx={{ fontSize: 20, color: focused ? qh.primary : qh.faint }} />
          <InputBase
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={mode === 'live' ? '输入代码或名称，如 600519、贵州茅台' : '输入代码或名称，如 600519、贵州茅台、AAPL'}
            inputProps={{ 'aria-label': '搜索股票代码或名称' }}
            sx={{ flex: 1, fontSize: 14.5, color: qh.ink, '& input::placeholder': { color: qh.faint, opacity: 1 } }}
          />
          {value && (
            <IconButton size="small" aria-label="清空搜索输入" onClick={onClear} sx={{ color: qh.faint }}>
              <CloseRounded sx={{ fontSize: 17 }} />
            </IconButton>
          )}
        </Box>
        <Button
          type="submit"
          variant="contained"
          disabled={loading}
          startIcon={loading ? <CircularProgress size={15} color="inherit" /> : <SearchRounded sx={{ fontSize: 19 }} />}
          sx={{ height: 52, px: 3.4, flex: { xs: '1 1 auto', sm: '0 0 auto' }, alignSelf: { xs: 'stretch', sm: 'center' } }}
        >
          搜索
        </Button>
      </Box>

      <Stack direction="row" flexWrap="wrap" useFlexGap alignItems="center" spacing={0.8} sx={{ mt: 1.6 }}>
        <Typography sx={{ fontSize: 11.5, color: qh.faint, mr: 0.4 }}>试试</Typography>
        {chips.map((item) => (
          <Chip
            key={item.symbol}
            clickable
            onClick={() => onExample(item.symbol)}
            label={
              <Box component="span" sx={{ display: 'inline-flex', gap: 0.6, alignItems: 'baseline' }}>
                <Box component="span" sx={{ fontFamily: 'inherit', fontWeight: 650 }}>{item.name}</Box>
                <Box component="span" sx={{ fontSize: 10.5, opacity: 0.62, fontVariantNumeric: 'tabular-nums' }}>{item.symbol}</Box>
              </Box>
            }
            sx={{
              height: 30,
              bgcolor: 'rgba(238,244,234,0.7)',
              border: '1px solid',
              borderColor: 'transparent',
              color: qh.inkSoft,
              '&:hover': { bgcolor: qh.sageSoft, borderColor: qh.lineStrong },
            }}
          />
        ))}
      </Stack>
    </Paper>
  );
}
