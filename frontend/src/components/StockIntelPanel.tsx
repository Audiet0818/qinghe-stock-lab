import { useCallback, useEffect, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import { fetchIntel } from '../api';
import { formatAsOf, formatNumber } from '../format';
import { qh } from '../theme';
import { INTEL_CATEGORY_LABEL } from '../types';
import type { IntelItem, IntelResponse } from '../types';

interface StockIntelPanelProps {
  symbol: string;
  stockName?: string | null;
  onOpenAll: (query: string) => void;
}

function categoryTone(category: IntelItem['category']) {
  if (category === 'announcement') return { bg: qh.sageSoft, fg: qh.sageDeep };
  if (category === 'report') return { bg: 'rgba(169,118,42,0.13)', fg: qh.amber };
  return { bg: qh.primarySoft, fg: qh.primaryDeep };
}

export function StockIntelPanel({ symbol, stockName, onOpenAll }: StockIntelPanelProps) {
  const [data, setData] = useState<IntelResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchIntel({ q: symbol, sort: 'time', limit: 5 }, controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setData(response);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        setError(reason instanceof Error ? reason : new Error('场外情报暂时没有响应'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [symbol, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  const items = data?.items ?? [];

  return (
    <Paper
      component="section"
      aria-label="个股场外情报"
      sx={{ mt: 2, p: { xs: 1.8, sm: 2.4 }, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: 'rgba(255,255,255,0.94)' }}
    >
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.2} justifyContent="space-between" alignItems={{ sm: 'center' }}>
        <Box sx={{ minWidth: 0 }}>
          <Stack direction="row" spacing={0.9} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography variant="h5" sx={{ color: qh.ink }}>
              场外情报
            </Typography>
            <Chip
              label="最新 5 条"
              size="small"
              sx={{ height: 20, bgcolor: qh.mist, color: qh.sageDeep, fontSize: 10, fontWeight: 700, '& .MuiChip-label': { px: 0.8 } }}
            />
          </Stack>
          <Typography sx={{ fontSize: 11.5, color: qh.faint, mt: 0.3 }}>
            {stockName ? stockName + ' · ' : ''}新闻、公告与研报经清洗去重后的真实情报
          </Typography>
        </Box>
        <Button
          size="small"
          variant="outlined"
          endIcon={<ArrowForwardRounded sx={{ fontSize: 17 }} />}
          onClick={() => onOpenAll(symbol)}
          sx={{ alignSelf: { xs: 'stretch', sm: 'center' }, flex: '0 0 auto' }}
        >
          查看全部与清洗对比
        </Button>
      </Stack>

      {loading && (
        <Stack spacing={1} sx={{ mt: 1.8 }}>
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} variant="rounded" height={58} sx={{ borderRadius: '8px' }} />
          ))}
        </Stack>
      )}

      {!loading && error && (
        <Box sx={{ mt: 1.6, p: 1.4, borderRadius: '8px', bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: qh.line, textAlign: 'center' }}>
          <Typography sx={{ fontSize: 12.2, color: qh.inkSoft, lineHeight: 1.7 }}>{error.message}</Typography>
          <Button size="small" startIcon={<RefreshRounded sx={{ fontSize: 16 }} />} onClick={reload} sx={{ mt: 0.8 }}>
            重新读取
          </Button>
        </Box>
      )}

      {!loading && !error && items.length === 0 && (
        <Box sx={{ mt: 1.6, py: 2.2, textAlign: 'center' }}>
          <Typography sx={{ fontSize: 12.8, fontWeight: 650, color: qh.inkSoft }}>暂未检索到该股票的最新情报</Typography>
          <Typography sx={{ fontSize: 11.5, color: qh.faint, mt: 0.35 }}>可以前往场外情报页查看历史条目或立即抓取真实源。</Typography>
        </Box>
      )}

      {!loading && !error && items.length > 0 && (
        <Stack sx={{ mt: 1.2 }}>
          {items.map((item, index) => {
            const tone = categoryTone(item.category);
            return (
              <Box
                key={item.id}
                sx={{
                  py: 1.15,
                  borderTop: index === 0 ? 'none' : '1px solid',
                  borderColor: 'divider',
                  minWidth: 0,
                }}
              >
                <Stack direction="row" spacing={0.7} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.35 }}>
                  <Chip
                    label={INTEL_CATEGORY_LABEL[item.category]}
                    size="small"
                    sx={{ height: 19, bgcolor: tone.bg, color: tone.fg, fontSize: 9.8, fontWeight: 700, '& .MuiChip-label': { px: 0.75 } }}
                  />
                  <Typography sx={{ fontSize: 10.5, color: qh.faint }}>{item.sourceName}</Typography>
                  <Typography sx={{ fontSize: 10.5, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
                    {formatAsOf(item.publishedAt)}
                  </Typography>
                </Stack>
                <Link
                  href={item.url || undefined}
                  target={item.url ? '_blank' : undefined}
                  rel={item.url ? 'noreferrer' : undefined}
                  underline="none"
                  sx={{ display: 'block', fontSize: 13.4, fontWeight: 650, color: qh.ink, lineHeight: 1.55, '&:hover': { color: qh.primaryDeep } }}
                >
                  {item.title}
                </Link>
                <Typography
                  sx={{
                    fontSize: 11.8,
                    color: qh.muted,
                    lineHeight: 1.7,
                    mt: 0.25,
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {item.summary || '原文未提供摘要'}
                </Typography>
                <Stack direction="row" spacing={1.2} sx={{ mt: 0.3 }}>
                  <Typography sx={{ fontSize: 10.2, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
                    相关度 {formatNumber(item.relevanceScore)}
                  </Typography>
                  <Typography sx={{ fontSize: 10.2, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
                    热度 {formatNumber(item.heatScore)}
                  </Typography>
                </Stack>
              </Box>
            );
          })}
        </Stack>
      )}
    </Paper>
  );
}
