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
import { INTEL_CATEGORY_LABEL, SENTIMENT_LABEL, SIGNAL_FACTOR_LABEL } from '../types';
import type { IntelItem, IntelResponse, SentimentInfo, SentimentLabel, SignalFactorId } from '../types';

interface StockIntelPanelProps {
  symbol: string;
  stockName?: string | null;
  onOpenAll: (query: string) => void;
}

function categoryTone(category: IntelItem['category']) {
  if (category === 'announcement') return { bg: qh.sageSoft, fg: qh.sageDeep };
  if (category === 'report') return { bg: 'rgba(169,118,42,0.13)', fg: qh.amber };
  if (category === 'social') return { bg: 'rgba(78,143,112,0.14)', fg: qh.sageDeep };
  return { bg: qh.primarySoft, fg: qh.primaryDeep };
}

function sentimentTone(label?: SentimentLabel) {
  if (label === 'bullish') return { bg: qh.upSoft, fg: qh.up };
  if (label === 'bearish') return { bg: qh.downSoft, fg: qh.down };
  if (label === 'mixed') return { bg: 'rgba(169,118,42,0.14)', fg: qh.amber };
  return { bg: qh.mist, fg: qh.muted };
}

function signedNumber(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const rounded = Math.round(value * 10) / 10;
  return rounded > 0 ? '+' + rounded : String(rounded);
}

function sentimentBadge(sentiment?: SentimentInfo | null) {
  if (!sentiment?.label) return { label: '情绪 —', bg: qh.mist, fg: qh.faint };
  const score = typeof sentiment.score === 'number' ? ' ' + signedNumber(sentiment.score) : '';
  return { label: SENTIMENT_LABEL[sentiment.label] + score, ...sentimentTone(sentiment.label) };
}

function factorName(id?: string) {
  if (!id) return '其他因素';
  return SIGNAL_FACTOR_LABEL[id as SignalFactorId] ?? id;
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
    setData(null);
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
  const summary = data?.sentimentSummary;
  const summaryTone = sentimentTone(summary?.overallLabel);
  const overallScore = typeof summary?.overallScore === 'number' && Number.isFinite(summary.overallScore)
    ? summary.overallScore
    : null;
  const factorBreakdown = (summary?.factorBreakdown ?? [])
    .filter((entry) => typeof entry.count === 'number' && entry.count > 0)
    .slice()
    .sort((a, b) => Number(b.count ?? 0) - Number(a.count ?? 0))
    .slice(0, 3);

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

      {!loading && !error && (
        <Stack
          direction="row"
          spacing={0.6}
          useFlexGap
          flexWrap="wrap"
          alignItems="center"
          sx={{ mt: 1.2, px: 1, py: 0.8, borderRadius: '8px', bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: qh.line }}
        >
          <Chip
            label={summary
              ? '个股情绪 ' + signedNumber(overallScore) + ' · ' + SENTIMENT_LABEL[summary.overallLabel ?? 'neutral']
              : '个股情绪 —'}
            size="small"
            sx={{ height: 23, borderRadius: '6px', bgcolor: summaryTone.bg, color: summaryTone.fg, fontSize: 10.2, fontWeight: 700, '& .MuiChip-label': { px: 0.8 } }}
          />
          <Typography sx={{ fontSize: 10.4, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
            看多 {formatNumber(summary?.counts?.bullish)} · 看空 {formatNumber(summary?.counts?.bearish)} · 分歧 {formatNumber(summary?.counts?.mixed)}
          </Typography>
          {factorBreakdown.map((entry) => (
            <Chip
              key={entry.id}
              label={entry.name + ' · ' + formatNumber(entry.count)}
              size="small"
              title={entry.description}
              sx={{ height: 21, borderRadius: '6px', bgcolor: qh.surface, color: qh.primaryDeep, border: '1px solid', borderColor: qh.line, fontSize: 9.6, '& .MuiChip-label': { px: 0.7 } }}
            />
          ))}
        </Stack>
      )}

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
            const sentiment = item.sentiment;
            const badge = sentimentBadge(sentiment);
            const factorTags = (sentiment?.factors ?? []).slice(0, 3);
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
                  <Chip
                    label={badge.label}
                    size="small"
                    title={factorTags.length > 0 ? '涉及 ' + factorTags.map((id) => factorName(id)).join('、') : undefined}
                    sx={{ height: 19, borderRadius: '6px', bgcolor: badge.bg, color: badge.fg, fontSize: 9.5, fontWeight: 700, '& .MuiChip-label': { px: 0.7 } }}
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
                  {typeof sentiment?.confidence === 'number' && (
                    <Typography sx={{ fontSize: 10.2, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
                      置信度 {Math.round(sentiment.confidence <= 1 ? sentiment.confidence * 100 : sentiment.confidence)}%
                    </Typography>
                  )}
                </Stack>
                {factorTags.length > 0 && (
                  <Stack direction="row" spacing={0.45} useFlexGap flexWrap="wrap" sx={{ mt: 0.35 }}>
                    {factorTags.map((id) => (
                      <Chip
                        key={id}
                        label={factorName(id)}
                        size="small"
                        sx={{ height: 19, borderRadius: '6px', bgcolor: qh.primarySoft, color: qh.primaryDeep, fontSize: 9.3, '& .MuiChip-label': { px: 0.65 } }}
                      />
                    ))}
                  </Stack>
                )}
              </Box>
            );
          })}
        </Stack>
      )}
    </Paper>
  );
}
