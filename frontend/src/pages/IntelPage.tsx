import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import IconButton from '@mui/material/IconButton';
import InputBase from '@mui/material/InputBase';
import LinearProgress from '@mui/material/LinearProgress';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import CloudDownloadRounded from '@mui/icons-material/CloudDownloadRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import ExpandLessRounded from '@mui/icons-material/ExpandLessRounded';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import RadarRounded from '@mui/icons-material/RadarRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import SearchRounded from '@mui/icons-material/SearchRounded';
import { fetchIntel, fetchIntelJobs, fetchIntelRadar, fetchIntelStatus, triggerIntelCollect } from '../api';
import { PageHeader } from '../components/PageHeader';
import { formatAsOf, formatDuration, formatNumber, formatTtl } from '../format';
import { qh } from '../theme';
import {
  CLEANING_RULE_LABEL,
  INTEL_CATEGORIES,
  INTEL_CATEGORY_LABEL,
  INTEL_SORT_LABEL,
  JOB_STATUS_LABEL,
  SENTIMENT_FILTERS,
  SENTIMENT_FILTER_LABEL,
  SENTIMENT_LABEL,
  SIGNAL_FACTORS,
  SIGNAL_FACTOR_LABEL,
} from '../types';
import type {
  CacheState,
  FactorFilter,
  IntelCategory,
  IntelItem,
  IntelJob,
  IntelResponse,
  IntelSort,
  IntelSourceStatus,
  IntelStatus,
  SentimentFilter,
  SentimentInfo,
  SentimentLabel,
  SignalFactorId,
} from '../types';

interface IntelPageProps {
  query?: string;
  watchSymbols: string[];
  onQueryChange: (query?: string) => void;
}

const FIXED_SYMBOLS = ['600519', '300750', '000001'];
const THEME_QUERIES = ['白酒', '新能源', '人工智能'];
const GLOBAL_QUERIES = ['特朗普 黄仁勋', '关税 芯片', '美联储 降息', '原油 黄金'];
const RADAR_QUERY = '全球信号';

function categoryTone(category: IntelItem['category']) {
  if (category === 'announcement') return { bg: qh.sageSoft, fg: qh.sageDeep };
  if (category === 'report') return { bg: 'rgba(169,118,42,0.13)', fg: qh.amber };
  if (category === 'social') return { bg: 'rgba(78,143,112,0.14)', fg: qh.sageDeep };
  if (category === 'flash') return { bg: qh.primarySoft, fg: qh.primaryDeep };
  return { bg: qh.primarySoft, fg: qh.primaryDeep };
}

function sentimentTone(label?: SentimentLabel) {
  if (label === 'bullish') return { bg: qh.upSoft, fg: qh.up };
  if (label === 'bearish') return { bg: qh.downSoft, fg: qh.down };
  if (label === 'mixed') return { bg: 'rgba(169,118,42,0.14)', fg: qh.amber };
  return { bg: qh.mist, fg: qh.muted };
}

function transmissionTone(direction?: string) {
  const value = (direction ?? '').toLowerCase();
  const bullish = ['bullish', 'positive', 'up', '利多', '利好', '正面'];
  const bearish = ['bearish', 'negative', 'down', '利空', '利淡', '负面'];
  if (bullish.some((token) => value.includes(token))) {
    return { label: '利多传导', fg: qh.up, bg: qh.upSoft, border: 'rgba(199,72,90,0.28)' };
  }
  if (bearish.some((token) => value.includes(token))) {
    return { label: '利空传导', fg: qh.down, bg: qh.downSoft, border: 'rgba(46,138,98,0.26)' };
  }
  return { label: '中性传导', fg: qh.muted, bg: qh.mist, border: qh.line };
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

function ratioPercent(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(100, value <= 1 ? value * 100 : value);
}

function countPercent(value: unknown, total: number) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || total <= 0) return 0;
  return Math.min(100, (value / total) * 100);
}

function countTotal(counts?: { bullish?: unknown; bearish?: unknown; neutral?: unknown; mixed?: unknown }) {
  return ['bullish', 'bearish', 'neutral', 'mixed'].reduce((sum, key) => {
    const value = counts?.[key as keyof typeof counts];
    return sum + (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  }, 0);
}

function cacheLabel(cache?: CacheState) {
  if (cache === 'hit') return '缓存命中';
  if (cache === 'stale') return '缓存数据';
  if (cache === 'miss') return '实时抓取';
  return '缓存状态未标注';
}

function sourceTone(ok: boolean) {
  return ok ? { dot: qh.sage, text: qh.sageDeep } : { dot: qh.up, text: qh.up };
}

function filterChipSx(active: boolean) {
  return {
    height: 26,
    borderRadius: '6px',
    bgcolor: active ? qh.primarySoft : qh.surface,
    color: active ? qh.primaryDeep : qh.muted,
    border: '1px solid',
    borderColor: active ? 'rgba(47,107,228,0.36)' : qh.line,
    fontWeight: active ? 700 : 500,
    fontSize: 10.6,
    '& .MuiChip-label': { px: 0.8 },
  };
}

const filterLabelSx = { fontSize: 10.8, color: qh.faint, flex: '0 0 48px', lineHeight: 1.6 };

function metricValue(value: unknown) {
  return formatNumber(value);
}

export function IntelPage({ query, watchSymbols, onQueryChange }: IntelPageProps) {
  const activeQuery = (query ?? '').trim();
  const [input, setInput] = useState(activeQuery);
  const [category, setCategory] = useState<IntelCategory>('all');
  const [sentiment, setSentiment] = useState<SentimentFilter>('all');
  const [factor, setFactor] = useState<FactorFilter>('all');
  const [sort, setSort] = useState<IntelSort>('heat');
  const [compareAll, setCompareAll] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [data, setData] = useState<IntelResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);
  const [status, setStatus] = useState<IntelStatus | null>(null);
  const [statusTick, setStatusTick] = useState(0);
  const [collecting, setCollecting] = useState(false);
  const [collectJob, setCollectJob] = useState<IntelJob | null>(null);
  const [collectError, setCollectError] = useState<string | null>(null);
  const collectAbort = useRef<AbortController | null>(null);
  const radarMode = activeQuery === RADAR_QUERY || activeQuery.toLowerCase() === 'global';

  useEffect(() => {
    setInput(activeQuery);
  }, [activeQuery]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setData(null);
    setExpandedIds(new Set());
    const request = radarMode && category === 'all' && sentiment === 'all' && factor === 'all' && sort === 'heat'
      ? fetchIntelRadar({ limit: 30 }, controller.signal)
      : fetchIntel({ q: activeQuery || undefined, category, sentiment, factor, sort, limit: 30 }, controller.signal);
    request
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
  }, [activeQuery, category, sentiment, factor, sort, tick, radarMode]);

  useEffect(() => {
    const controller = new AbortController();
    fetchIntelStatus(controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setStatus(response);
      })
      .catch(() => {
        /* 状态读取失败不阻塞情报列表，页面保留业务重试入口。 */
      });
    return () => controller.abort();
  }, [statusTick]);

  useEffect(() => {
    return () => collectAbort.current?.abort();
  }, []);

  useEffect(() => {
    if (!collecting || !collectJob?.id) return;
    const controller = new AbortController();
    let stopped = false;
    const startedAt = Date.now();
    const jobId = collectJob.id;
    const poll = async () => {
      try {
        const response = await fetchIntelJobs(20, controller.signal);
        if (stopped) return;
        const latest = response.items.find((item) => item.id === jobId);
        if (!latest) return;
        setCollectJob(latest);
        if (latest.status === 'success' || latest.status === 'partial' || latest.status === 'failed') {
          stopped = true;
          setCollecting(false);
          if (latest.status === 'failed') {
            setCollectError(latest.error || '采集任务执行失败，可稍后在数据中心查看任务详情。');
          } else {
            setCollectError(null);
            setTick((value) => value + 1);
            setStatusTick((value) => value + 1);
          }
          return;
        }
      } catch (reason: unknown) {
        if (stopped || controller.signal.aborted) return;
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        stopped = true;
        setCollecting(false);
        setCollectError('采集任务状态暂时无法读取，可稍后在数据中心查看任务记录。');
        return;
      }
      if (Date.now() - startedAt > 120000) {
        stopped = true;
        setCollecting(false);
        setCollectError('采集任务等待超时，源站可能仍在处理；可稍后刷新列表或到数据中心查看。');
      }
    };
    void poll();
    const timer = window.setInterval(poll, 2000);
    return () => {
      stopped = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [collecting, collectJob?.id]);

  const submit = () => {
    const next = input.trim();
    if (next === activeQuery) {
      setTick((value) => value + 1);
      return;
    }
    onQueryChange(next || undefined);
  };

  const choose = useCallback(
    (value: string) => {
      setInput(value);
      if (value === activeQuery) setTick((current) => current + 1);
      else onQueryChange(value);
    },
    [activeQuery, onQueryChange],
  );

  const clearQuery = () => {
    setInput('');
    if (activeQuery) onQueryChange(undefined);
    else setTick((value) => value + 1);
  };

  const openRadar = useCallback(() => {
    setInput(RADAR_QUERY);
    setCategory('all');
    setSentiment('all');
    setFactor('all');
    setSort('heat');
    setCompareAll(false);
    if (activeQuery === RADAR_QUERY) setTick((value) => value + 1);
    else onQueryChange(RADAR_QUERY);
  }, [activeQuery, onQueryChange]);

  const startCollect = async () => {
    if (collecting) return;
    setCollecting(true);
    setCollectJob(null);
    setCollectError(null);
    const target = activeQuery;
    const payload = /^\d{6}$/.test(target)
      ? { symbols: [target] }
      : target
        ? { query: target }
        : {};
    const controller = new AbortController();
    collectAbort.current = controller;
    try {
      const response = await triggerIntelCollect(payload, controller.signal);
      if (controller.signal.aborted) return;
      setCollectJob(response.job);
      setStatusTick((value) => value + 1);
    } catch (reason: unknown) {
      if (controller.signal.aborted) return;
      if (reason instanceof DOMException && reason.name === 'AbortError') return;
      setCollecting(false);
      setCollectError(reason instanceof Error ? reason.message : '采集任务提交失败，请稍后重试。');
    }
  };

  const quickSymbols = useMemo(() => {
    const merged = [...watchSymbols.filter((symbol) => /^\d{6}$/.test(symbol)), ...FIXED_SYMBOLS];
    return Array.from(new Set(merged)).slice(0, 8);
  }, [watchSymbols]);

  const stats = data?.stats;
  const sources: IntelSourceStatus[] = data?.sourcesStatus?.length ? data.sourcesStatus : status?.sources ?? [];
  const cache = data?.metadata?.cache;
  const fetchedAt = data?.metadata?.fetchedAt;
  const ttl = data?.metadata?.ttlSeconds;
  const items = data?.items ?? [];
  const total = data?.total ?? items.length;
  const summary = data?.sentimentSummary ?? null;
  const counts = summary?.counts;
  const countSum = countTotal(counts);
  const rawBullPercent = summary?.bullishRatio != null
    ? ratioPercent(summary.bullishRatio)
    : countPercent(counts?.bullish, countSum);
  const rawBearPercent = summary?.bearishRatio != null
    ? ratioPercent(summary.bearishRatio)
    : countPercent(counts?.bearish, countSum);
  const mixedPercent = countPercent(counts?.mixed, countSum);
  const bullPercent = Math.min(100, rawBullPercent);
  const bearPercent = Math.min(100 - bullPercent, rawBearPercent);
  const mixedBarPercent = Math.min(100 - bullPercent - bearPercent, mixedPercent);
  const neutralBarPercent = Math.max(0, 100 - bullPercent - bearPercent - mixedBarPercent);
  const overallScore = typeof summary?.overallScore === 'number' && Number.isFinite(summary.overallScore)
    ? summary.overallScore
    : null;
  const scorePosition = overallScore == null ? 50 : Math.min(100, Math.max(0, (overallScore + 100) / 2));
  const scoreTone = sentimentTone(summary?.overallLabel);
  const factorRows = SIGNAL_FACTORS.map((base) => {
    const live = status?.factors?.find((entry) => entry.id === base.id);
    const breakdown = summary?.factorBreakdown?.find((entry) => entry.id === base.id);
    return {
      id: base.id,
      name: live?.name || base.name,
      description: live?.description || base.description,
      count: breakdown?.count,
      avgScore: breakdown?.avgScore,
    };
  });
  const sourceCount = status?.sources?.length || sources.length;

  const metrics = [
    { label: '原始抓取', value: stats?.rawCount, note: '源站返回条目' },
    { label: '清洗后', value: stats?.cleanedCount, note: '正文与标题规整' },
    { label: '去重合并', value: stats?.dedupedCount, note: '跨源标题归并' },
    { label: 'SQLite已入库', value: stats?.storedCount, note: '持久化条目' },
  ];

  return (
    <Box className="qh-page">
      <PageHeader
        code="INTEL"
        title={radarMode ? '全球信号雷达' : '场外情报'}
        subtitle={radarMode
          ? '聚合 7×24 快讯、股吧舆情与政要宏观热点，按情感强度和特殊因素呈现全球场外信号流。'
          : '把 7 个真实源的新闻、公告、研报、快讯与股吧舆情洗净去重，叠加情感与传导分析，并保留原文对照。'}
        actions={
          <Stack direction="row" spacing={0.9} useFlexGap flexWrap="wrap" justifyContent={{ xs: 'flex-start', sm: 'flex-end' }}>
            <Chip
              label={sourceCount > 0 ? `${sourceCount} 个真实源` : '真实源待加载'}
              size="small"
              sx={{ height: 26, bgcolor: qh.primarySoft, color: qh.primaryDeep, fontWeight: 700, '& .MuiChip-label': { px: 1.1 } }}
            />
            <Chip
              label={fetchedAt ? `更新 ${formatAsOf(fetchedAt)}` : '等待首次加载'}
              size="small"
              sx={{ height: 26, bgcolor: 'rgba(255,255,255,0.82)', color: qh.inkSoft, border: '1px solid', borderColor: qh.line, fontVariantNumeric: 'tabular-nums', '& .MuiChip-label': { px: 1.1 } }}
            />
            <Chip
              label={cache ? `${cacheLabel(cache)} · TTL ${formatTtl(ttl)}` : '缓存状态未标注'}
              size="small"
              sx={{
                height: 26,
                bgcolor: cache === 'stale' ? 'rgba(169,118,42,0.12)' : qh.sageSoft,
                color: cache === 'stale' ? qh.amber : qh.sageDeep,
                fontWeight: 650,
                '& .MuiChip-label': { px: 1.1 },
              }}
            />
          </Stack>
        }
      />

      <Paper
        component="section"
        aria-label="场外情报检索"
        sx={{ p: { xs: 1.6, sm: 2 }, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: qh.surface }}
      >
        <Typography sx={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.04em', color: qh.sage, mb: 0.8 }}>
          检索代码、公司或主题
        </Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems="stretch">
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.8,
              flex: '1 1 auto',
              minWidth: 0,
              px: 1.25,
              height: 44,
              borderRadius: '10px',
              border: '1px solid',
              borderColor: qh.lineStrong,
              bgcolor: qh.surfaceSoft,
              '&:focus-within': { borderColor: qh.primary, bgcolor: qh.surface, boxShadow: '0 0 0 3px rgba(47,107,228,0.10)' },
            }}
          >
            <SearchRounded sx={{ fontSize: 19, color: qh.faint, flex: '0 0 auto' }} />
            <InputBase
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') submit();
              }}
              placeholder="如 600519、贵州茅台、新能源"
              inputProps={{ 'aria-label': '检索场外情报' }}
              sx={{ flex: 1, minWidth: 0, fontSize: 13.5, color: qh.ink }}
            />
            {(input || activeQuery) && (
              <IconButton aria-label="清空检索" size="small" onClick={clearQuery} sx={{ flex: '0 0 auto', p: 0.4 }}>
                <CloseRounded sx={{ fontSize: 17 }} />
              </IconButton>
            )}
          </Box>
          <Stack direction="row" spacing={1} sx={{ flex: '0 0 auto' }}>
            <Button variant="contained" onClick={submit} sx={{ minWidth: 72, flex: { xs: 1, sm: '0 0 auto' } }}>
              查询
            </Button>
            <Button
              variant="outlined"
              startIcon={collecting ? <CircularProgress size={14} /> : <CloudDownloadRounded sx={{ fontSize: 18 }} />}
              onClick={() => {
                void startCollect();
              }}
              disabled={collecting}
              sx={{ minWidth: 104, flex: { xs: 1, sm: '0 0 auto' } }}
            >
              {collecting ? '采集中' : '立即抓取'}
            </Button>
          </Stack>
        </Stack>

        <Stack direction="row" spacing={0.8} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 1.2 }}>
          <Chip
            icon={<RadarRounded sx={{ fontSize: 16 }} />}
            label="全球信号雷达"
            size="small"
            clickable
            onClick={openRadar}
            sx={{
              height: 27,
              borderRadius: '6px',
              bgcolor: radarMode ? qh.primary : qh.primarySoft,
              color: radarMode ? qh.white : qh.primaryDeep,
              fontWeight: 700,
              fontSize: 11,
              '& .MuiChip-icon': { color: radarMode ? qh.white : qh.primaryDeep, ml: 0.9 },
              '& .MuiChip-label': { px: 0.9 },
            }}
          />
          <Typography sx={{ fontSize: 10.7, color: qh.faint, mr: 0.2 }}>快捷</Typography>
          {quickSymbols.map((symbol) => (
            <Chip
              key={symbol}
              label={symbol}
              size="small"
              clickable
              onClick={() => choose(symbol)}
              sx={{ height: 24, borderRadius: '6px', bgcolor: qh.mist, color: qh.sageDeep, fontSize: 11, '& .MuiChip-label': { px: 0.9 } }}
            />
          ))}
          {THEME_QUERIES.map((theme) => (
            <Chip
              key={theme}
              label={theme}
              size="small"
              clickable
              onClick={() => choose(theme)}
              variant="outlined"
              sx={{ height: 24, borderRadius: '6px', borderColor: qh.lineStrong, color: qh.muted, fontSize: 11, '& .MuiChip-label': { px: 0.9 } }}
            />
          ))}
          {GLOBAL_QUERIES.map((theme) => (
            <Chip
              key={theme}
              label={theme}
              size="small"
              clickable
              onClick={() => choose(theme)}
              sx={{ height: 24, borderRadius: '6px', bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: 'rgba(47,107,228,0.22)', color: qh.primaryDeep, fontSize: 11, '& .MuiChip-label': { px: 0.9 } }}
            />
          ))}
        </Stack>

        {(collecting || collectError || collectJob) && (
          <Box
            sx={{
              mt: 1.3,
              px: 1.2,
              py: 0.9,
              borderRadius: '8px',
              border: '1px solid',
              borderColor: collectError ? 'rgba(199,72,90,0.28)' : qh.line,
              bgcolor: collectError ? qh.upSoft : qh.surfaceSoft,
            }}
          >
            {collecting && <LinearProgress sx={{ mb: 0.8 }} />}
            <Stack direction="row" spacing={0.8} alignItems="center" flexWrap="wrap" useFlexGap>
              <Box sx={{ width: 7, height: 7, borderRadius: '6px', bgcolor: collectError ? qh.up : collecting ? qh.primary : qh.sage }} />
              <Typography sx={{ fontSize: 11.8, fontWeight: 650, color: collectError ? qh.up : qh.inkSoft }}>
                {collectError
                  ? collectError
                  : collecting
                    ? `采集任务 ${collectJob?.id ?? ''} · ${collectJob ? JOB_STATUS_LABEL[collectJob.status] : '已提交，等待源站'}`
                    : `采集任务 ${collectJob?.id ?? ''} · ${collectJob ? JOB_STATUS_LABEL[collectJob.status] : '已完成'} · 入库 ${formatNumber(collectJob?.storedCount)}`}
              </Typography>
              {collectJob && (
                <Typography sx={{ fontSize: 10.6, color: qh.faint }}>
                  原始 {formatNumber(collectJob.rawCount)} · 清洗 {formatNumber(collectJob.cleanedCount)} · 去重 {formatNumber(collectJob.dedupedCount)}
                </Typography>
              )}
            </Stack>
          </Box>
        )}
      </Paper>

      <Paper
        component="section"
        aria-label="采集管线与源状态"
        sx={{ mt: 1.4, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: qh.surface, overflow: 'hidden' }}
      >
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', md: 'repeat(4, minmax(0,1fr))' } }}>
          {metrics.map((metric, index) => (
            <Box
              key={metric.label}
              sx={{
                px: { xs: 1.3, sm: 1.7 },
                py: 1.15,
                minWidth: 0,
                borderRight: { xs: index % 2 === 0 ? '1px solid' : 'none', md: index < 3 ? '1px solid' : 'none' },
                borderBottom: { xs: index < 2 ? '1px solid' : 'none', md: 'none' },
                borderColor: 'divider',
              }}
            >
              <Typography sx={{ fontSize: 10, color: qh.faint, fontWeight: 650 }}>{metric.label}</Typography>
              <Typography sx={{ fontSize: 23, lineHeight: 1.35, fontWeight: 720, color: qh.ink, fontVariantNumeric: 'tabular-nums' }}>
                {metricValue(metric.value)}
              </Typography>
              <Typography sx={{ fontSize: 10, color: qh.faint }}>{metric.note}</Typography>
            </Box>
          ))}
        </Box>
        <Box sx={{ px: { xs: 1.3, sm: 1.7 }, py: 1.1, borderTop: '1px solid', borderColor: 'divider', bgcolor: qh.surfaceSoft }}>
          <Stack direction="row" spacing={0.6} alignItems="center" sx={{ mb: 0.7 }}>
            <Typography sx={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', color: qh.sage }}>真实源状态</Typography>
            <Typography sx={{ fontSize: 9.8, color: qh.faint }}>本次查询的回源条数与耗时</Typography>
          </Stack>
          {sources.length === 0 ? (
            <Typography sx={{ fontSize: 11.2, color: qh.faint }}>源状态尚未返回；首次查询后会显示各源结果。</Typography>
          ) : (
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', md: 'repeat(4, minmax(0,1fr))' }, gap: 0.8 }}>
              {sources.map((source) => {
                const tone = sourceTone(source.ok);
                return (
                  <Box key={source.id} title={source.error || undefined} sx={{ minWidth: 0, px: 0.9, py: 0.6, borderRadius: '8px', bgcolor: qh.surface, border: '1px solid', borderColor: qh.line }}>
                    <Stack direction="row" spacing={0.55} alignItems="center" sx={{ minWidth: 0 }}>
                      <Box sx={{ width: 6, height: 6, borderRadius: '6px', bgcolor: tone.dot, flex: '0 0 auto' }} />
                      <Typography noWrap sx={{ fontSize: 10.8, fontWeight: 650, color: qh.inkSoft }}>{source.name}</Typography>
                    </Stack>
                    <Typography noWrap sx={{ fontSize: 9.8, color: source.ok ? qh.faint : tone.text, fontVariantNumeric: 'tabular-nums', mt: 0.15 }}>
                      {source.ok ? `${formatNumber(source.count)} 条 · ${formatDuration(source.durationMs)}` : source.error || '源站请求失败'}
                    </Typography>
                  </Box>
                );
              })}
            </Box>
          )}
        </Box>
      </Paper>

      <Paper
        component="section"
        aria-label="场外情感与信号传导仪表盘"
        sx={{ mt: 1.8, p: { xs: 1.6, sm: 2 }, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: qh.surface }}
      >
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1.6, md: 2.2 }}>
          <Box sx={{ flex: { md: '0 0 280px' }, minWidth: 0 }}>
            <Stack direction="row" spacing={0.7} useFlexGap flexWrap="wrap" alignItems="center">
              <Typography variant="h5" sx={{ color: qh.ink }}>场外情感与信号传导</Typography>
              <Chip
                label={loading ? '同步中' : '7 源聚合'}
                size="small"
                sx={{ height: 20, borderRadius: '6px', bgcolor: qh.primarySoft, color: qh.primaryDeep, fontSize: 9.8, fontWeight: 700, '& .MuiChip-label': { px: 0.7 } }}
              />
            </Stack>
            <Typography sx={{ fontSize: 10.8, color: qh.faint, mt: 0.25 }}>
              当前查询的综合情绪指数与多空结构
            </Typography>
            <Stack direction="row" spacing={1} alignItems="baseline" sx={{ mt: 0.8 }}>
              <Typography sx={{ fontSize: 40, lineHeight: 1.1, fontWeight: 760, letterSpacing: '-0.03em', color: scoreTone.fg, fontVariantNumeric: 'tabular-nums' }}>
                {overallScore == null ? '—' : signedNumber(overallScore)}
              </Typography>
              <Chip
                label={summary?.overallLabel ? SENTIMENT_LABEL[summary.overallLabel] : '待分析'}
                size="small"
                sx={{ height: 22, borderRadius: '6px', bgcolor: scoreTone.bg, color: scoreTone.fg, fontSize: 10.2, fontWeight: 700, '& .MuiChip-label': { px: 0.75 } }}
              />
            </Stack>
            <Box sx={{ mt: 0.65, position: 'relative', height: 10, borderRadius: '6px', background: 'linear-gradient(90deg, #2E8A62 0%, #D8EBDD 42%, #F1F4EF 50%, #F7DFE3 58%, #C7485A 100%)' }}>
              {overallScore != null && (
                <Box
                  sx={{
                    position: 'absolute',
                    top: -4,
                    left: `calc(${scorePosition}% - 6px)`,
                    width: 12,
                    height: 18,
                    borderRadius: '6px',
                    bgcolor: qh.surface,
                    border: '2px solid',
                    borderColor: scoreTone.fg,
                    boxShadow: '0 2px 8px rgba(27,42,34,0.18)',
                  }}
                />
              )}
            </Box>
            <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.4 }}>
              <Typography sx={{ fontSize: 9.6, color: qh.down }}>看空 -100</Typography>
              <Typography sx={{ fontSize: 9.6, color: qh.faint }}>中性 0</Typography>
              <Typography sx={{ fontSize: 9.6, color: qh.up }}>看多 +100</Typography>
            </Stack>
          </Box>

          <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1}>
              <Typography sx={{ fontSize: 11, fontWeight: 700, color: qh.inkSoft }}>多空占比</Typography>
              <Typography sx={{ fontSize: 10.2, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
                多 {Math.round(bullPercent)}% · 空 {Math.round(bearPercent)}%
              </Typography>
            </Stack>
            <Box sx={{ display: 'flex', height: 10, mt: 0.65, borderRadius: '6px', overflow: 'hidden', bgcolor: qh.mist }}>
              {summary && (
                <>
                  {bullPercent > 0 && <Box sx={{ width: bullPercent + '%', bgcolor: qh.up }} />}
                  {bearPercent > 0 && <Box sx={{ width: bearPercent + '%', bgcolor: qh.down }} />}
                  {mixedBarPercent > 0 && <Box sx={{ width: mixedBarPercent + '%', bgcolor: qh.amber }} />}
                  {neutralBarPercent > 0 && <Box sx={{ width: neutralBarPercent + '%', bgcolor: qh.lineStrong }} />}
                </>
              )}
            </Box>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 0.7, mt: 1 }}>
              {[
                { label: '看多', value: counts?.bullish, color: qh.up },
                { label: '看空', value: counts?.bearish, color: qh.down },
                { label: '分歧', value: counts?.mixed, color: qh.amber },
                { label: '中性', value: counts?.neutral, color: qh.muted },
              ].map((entry) => (
                <Box key={entry.label} sx={{ px: 0.8, py: 0.55, borderRadius: '8px', bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: qh.line, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 9.7, color: qh.faint }}>{entry.label}</Typography>
                  <Typography sx={{ fontSize: 16, lineHeight: 1.35, fontWeight: 720, color: entry.color, fontVariantNumeric: 'tabular-nums' }}>
                    {formatNumber(entry.value)}
                  </Typography>
                </Box>
              ))}
            </Box>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mt: 1.25, mb: 0.6 }}>
              <Typography sx={{ fontSize: 11, fontWeight: 700, color: qh.inkSoft }}>六大特殊因素</Typography>
              <Typography sx={{ fontSize: 10, color: qh.faint }}>点击芯片筛选情报</Typography>
            </Stack>
            <Stack direction="row" spacing={0.6} useFlexGap flexWrap="wrap">
              {factorRows.map((entry) => {
                const active = factor === entry.id;
                return (
                  <Chip
                    key={entry.id}
                    label={entry.name + ' · ' + formatNumber(entry.count)}
                    size="small"
                    clickable
                    onClick={() => setFactor((current) => (current === entry.id ? 'all' : entry.id))}
                    title={entry.description
                      ? entry.description + (typeof entry.avgScore === 'number' ? ' · 平均分 ' + signedNumber(entry.avgScore) : '')
                      : undefined}
                    sx={{
                      height: 26,
                      borderRadius: '6px',
                      bgcolor: active ? qh.primarySoft : qh.surfaceSoft,
                      color: active ? qh.primaryDeep : qh.inkSoft,
                      border: '1px solid',
                      borderColor: active ? 'rgba(47,107,228,0.36)' : qh.line,
                      fontWeight: active ? 700 : 500,
                      fontSize: 10.4,
                      '& .MuiChip-label': { px: 0.85 },
                    }}
                  />
                );
              })}
              {factor !== 'all' && (
                <Chip
                  label="清除因素"
                  size="small"
                  clickable
                  onClick={() => setFactor('all')}
                  sx={{ height: 26, borderRadius: '6px', bgcolor: qh.surface, border: '1px dashed', borderColor: qh.lineStrong, color: qh.faint, fontSize: 10.2, '& .MuiChip-label': { px: 0.8 } }}
                />
              )}
            </Stack>
          </Box>
        </Stack>
      </Paper>

      <Box component="section" aria-label="情报筛选" sx={{ mt: 1.8 }}>
        <Stack
          direction={{ xs: 'column', md: 'row' }}
          spacing={1}
          justifyContent="space-between"
          alignItems={{ xs: 'stretch', md: 'flex-start' }}
        >
          <Stack spacing={0.8} sx={{ flex: '1 1 auto', minWidth: 0 }}>
            <Stack direction="row" spacing={0.55} useFlexGap flexWrap="wrap" alignItems="center">
              <Typography sx={filterLabelSx}>分类</Typography>
              {INTEL_CATEGORIES.map((key) => {
                const active = category === key;
                return (
                  <Chip
                    key={key}
                    label={INTEL_CATEGORY_LABEL[key]}
                    size="small"
                    clickable
                    onClick={() => {
                      setCategory(key);
                      setCompareAll(false);
                    }}
                    sx={filterChipSx(active)}
                  />
                );
              })}
            </Stack>
            <Stack direction="row" spacing={0.55} useFlexGap flexWrap="wrap" alignItems="center">
              <Typography sx={filterLabelSx}>情感</Typography>
              {SENTIMENT_FILTERS.map((key) => {
                const active = sentiment === key;
                const tone = key === 'all' ? { bg: qh.primarySoft, fg: qh.primaryDeep } : sentimentTone(key);
                return (
                  <Chip
                    key={key}
                    label={SENTIMENT_FILTER_LABEL[key]}
                    size="small"
                    clickable
                    onClick={() => setSentiment(key)}
                    sx={active
                      ? { ...filterChipSx(true), bgcolor: tone.bg, color: tone.fg, borderColor: tone.fg }
                      : filterChipSx(false)}
                  />
                );
              })}
            </Stack>
            <Stack direction="row" spacing={0.55} useFlexGap flexWrap="wrap" alignItems="center">
              <Typography sx={filterLabelSx}>因素</Typography>
              <Chip
                label="全部因素"
                size="small"
                clickable
                onClick={() => setFactor('all')}
                sx={filterChipSx(factor === 'all')}
              />
              {SIGNAL_FACTORS.map((entry) => {
                const active = factor === entry.id;
                return (
                  <Chip
                    key={entry.id}
                    label={entry.name}
                    size="small"
                    clickable
                    onClick={() => setFactor((current) => (current === entry.id ? 'all' : entry.id))}
                    title={entry.description}
                    sx={filterChipSx(active)}
                  />
                );
              })}
            </Stack>
            <Stack direction="row" spacing={0.55} useFlexGap flexWrap="wrap" alignItems="center">
              <Typography sx={filterLabelSx}>排序</Typography>
              {(['heat', 'relevance', 'time', 'sentiment_abs'] as IntelSort[]).map((key) => {
                const active = sort === key;
                return (
                  <Chip
                    key={key}
                    label={INTEL_SORT_LABEL[key]}
                    size="small"
                    clickable
                    onClick={() => setSort(key)}
                    sx={filterChipSx(active)}
                  />
                );
              })}
            </Stack>
          </Stack>
          <Stack
            direction="row"
            spacing={0.5}
            alignItems="center"
            sx={{ flex: '0 0 auto', pl: { md: 1 }, pt: { md: 0.1 } }}
          >
            <Typography sx={{ fontSize: 11.2, color: qh.muted }}>全局对照原始文本</Typography>
            <Switch
              size="small"
              checked={compareAll}
              onChange={(event) => setCompareAll(event.target.checked)}
              inputProps={{ 'aria-label': '全局对照原始文本' }}
            />
            <IconButton
              size="small"
              aria-label="刷新情报"
              onClick={() => setTick((value) => value + 1)}
              sx={{ ml: 0.3, color: qh.muted }}
            >
              <RefreshRounded sx={{ fontSize: 19 }} />
            </IconButton>
          </Stack>
        </Stack>
      </Box>

      <Stack direction="row" spacing={1} alignItems="baseline" useFlexGap flexWrap="wrap" sx={{ mt: 1.6, mb: 1 }}>
        <Typography variant="h6" sx={{ color: qh.ink }}>
          {activeQuery ? `关于「${activeQuery}」的情报` : '全市场最新情报'}
        </Typography>
        <Typography sx={{ fontSize: 11, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
          {loading ? '读取中' : `${formatNumber(total)} 条 · 按${INTEL_SORT_LABEL[sort]}`}
          {data?.stockName ? ` · ${data.stockName}` : ''}
          {data?.symbol ? ` · ${data.symbol}` : ''}
        </Typography>
        {compareAll && (
          <Chip label="已展开全部对照" size="small" sx={{ height: 22, borderRadius: '6px', bgcolor: qh.primarySoft, color: qh.primaryDeep, fontSize: 10.5 }} />
        )}
      </Stack>

      {loading && (
        <Stack spacing={1.2}>
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} variant="rounded" height={132} sx={{ borderRadius: '12px' }} />
          ))}
        </Stack>
      )}

      {!loading && error && (
        <Paper sx={{ p: { xs: 2.4, sm: 3 }, borderRadius: '12px', border: '1px solid', borderColor: 'rgba(199,72,90,0.24)', bgcolor: qh.surface, textAlign: 'center' }}>
          <Typography sx={{ fontSize: 14, fontWeight: 700, color: qh.ink }}>情报源暂时没有回应</Typography>
          <Typography sx={{ fontSize: 12, color: qh.muted, mt: 0.5, lineHeight: 1.7 }}>{error.message}</Typography>
          <Button variant="outlined" startIcon={<RefreshRounded sx={{ fontSize: 18 }} />} onClick={() => setTick((value) => value + 1)} sx={{ mt: 1.4 }}>
            重新查询
          </Button>
        </Paper>
      )}

      {!loading && !error && items.length === 0 && (
        <Paper sx={{ p: { xs: 2.4, sm: 3 }, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: qh.surface, textAlign: 'center' }}>
          <Typography sx={{ fontSize: 14, fontWeight: 700, color: qh.ink }}>没有匹配的情报</Typography>
          <Typography sx={{ fontSize: 12, color: qh.muted, mt: 0.5 }}>
            {activeQuery ? '可以换一个代码或主题，或立即抓取最新内容。' : '当前分类暂无条目，可以切换分类或立即抓取。'}
          </Typography>
          <Stack direction="row" spacing={1} justifyContent="center" sx={{ mt: 1.4 }}>
            <Button variant="outlined" onClick={clearQuery}>查看全部</Button>
            <Button variant="contained" onClick={() => { void startCollect(); }} disabled={collecting}>立即抓取</Button>
          </Stack>
        </Paper>
      )}

      {!loading && !error && items.length > 0 && (
        <Stack spacing={1.2}>
          {items.map((item) => {
            const expanded = compareAll || expandedIds.has(item.id);
            const tone = categoryTone(item.category);
            const rules = item.cleaningRules ?? [];
            const sentiment = item.sentiment;
            const badge = sentimentBadge(sentiment);
            const factorTags = (sentiment?.factors ?? []).slice(0, 4);
            const entityTags = (sentiment?.entities ?? []).slice(0, 4);
            const signalTags = (sentiment?.signals ?? []).slice(0, 3);
            const transmissions = (sentiment?.transmission ?? []).slice(0, 3);
            const signature = [item.mediaName, item.author, item.rating].filter(Boolean).join(' · ');
            return (
              <Paper
                key={item.id}
                component="article"
                sx={{ p: { xs: 1.5, sm: 1.9 }, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: qh.surface }}
              >
                <Stack direction="row" spacing={0.7} useFlexGap flexWrap="wrap" alignItems="center">
                  <Chip
                    label={INTEL_CATEGORY_LABEL[item.category]}
                    size="small"
                    sx={{ height: 20, borderRadius: '6px', bgcolor: tone.bg, color: tone.fg, fontSize: 9.8, fontWeight: 700, '& .MuiChip-label': { px: 0.8 } }}
                  />
                  <Chip
                    label={badge.label}
                    size="small"
                    title={factorTags.length > 0 ? '涉及 ' + factorTags.map((id) => factorName(id)).join('、') : undefined}
                    sx={{ height: 20, borderRadius: '6px', bgcolor: badge.bg, color: badge.fg, fontSize: 9.8, fontWeight: 700, '& .MuiChip-label': { px: 0.8 } }}
                  />
                  <Typography sx={{ fontSize: 10.5, color: qh.faint }}>{item.sourceName}</Typography>
                  {(item.mergedSources?.length ?? 0) > 1 && (
                    <Chip
                      label={`多源去重 · ${item.mergedSources?.length}`}
                      size="small"
                      sx={{ height: 19, borderRadius: '6px', bgcolor: qh.mist, color: qh.sageDeep, fontSize: 9.4, '& .MuiChip-label': { px: 0.7 } }}
                    />
                  )}
                  {item.symbol && (
                    <Typography sx={{ fontSize: 10.2, color: qh.sageDeep, fontVariantNumeric: 'tabular-nums' }}>
                      {item.symbol}
                      {item.stockName ? ` · ${item.stockName}` : ''}
                    </Typography>
                  )}
                  <Typography sx={{ fontSize: 10.3, color: qh.faint, ml: { xs: 0, sm: 'auto' }, fontVariantNumeric: 'tabular-nums' }}>
                    {item.publishedAt ? formatAsOf(item.publishedAt) : '发布时间未标注'}
                  </Typography>
                </Stack>

                {item.url ? (
                  <Link
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    underline="none"
                    sx={{
                      display: 'block',
                      mt: 0.55,
                      fontSize: { xs: 14, sm: 15 },
                      fontWeight: 680,
                      lineHeight: 1.55,
                      color: qh.ink,
                      wordBreak: 'break-word',
                      '&:hover': { color: qh.primaryDeep },
                    }}
                  >
                    {item.title}
                  </Link>
                ) : (
                  <Typography sx={{ mt: 0.55, fontSize: { xs: 14, sm: 15 }, fontWeight: 680, lineHeight: 1.55, color: qh.ink, wordBreak: 'break-word' }}>
                    {item.title}
                  </Typography>
                )}

                <Typography
                  sx={{
                    mt: 0.35,
                    fontSize: 12.2,
                    lineHeight: 1.72,
                    color: qh.muted,
                    display: expanded ? 'block' : '-webkit-box',
                    WebkitLineClamp: expanded ? 'unset' : 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                    wordBreak: 'break-word',
                  }}
                >
                  {item.summary || '原文未提供摘要'}
                </Typography>

                {(factorTags.length > 0 || entityTags.length > 0 || signalTags.length > 0) && (
                  <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 0.75 }}>
                    {factorTags.map((id) => (
                      <Chip
                        key={'factor-' + id}
                        label={factorName(id)}
                        size="small"
                        sx={{ height: 21, borderRadius: '6px', bgcolor: qh.primarySoft, color: qh.primaryDeep, fontSize: 9.6, fontWeight: 600, '& .MuiChip-label': { px: 0.7 } }}
                      />
                    ))}
                    {entityTags.map((entity) => (
                      <Chip
                        key={'entity-' + entity}
                        label={'实体 · ' + entity}
                        size="small"
                        sx={{ height: 21, borderRadius: '6px', bgcolor: qh.surface, color: qh.sageDeep, border: '1px solid', borderColor: qh.line, fontSize: 9.6, '& .MuiChip-label': { px: 0.7 } }}
                      />
                    ))}
                    {signalTags.map((signal, index) => {
                      const signalTone = sentimentTone(signal.polarity);
                      const weight = typeof signal.weight === 'number' ? ' · ' + signal.weight.toFixed(2) : '';
                      return (
                        <Chip
                          key={'signal-' + signal.term + '-' + index}
                          label={(signal.negated ? '否定 · ' : '') + signal.term}
                          size="small"
                          title={factorName(signal.factor) + weight}
                          sx={{ height: 21, borderRadius: '6px', bgcolor: signalTone.bg, color: signalTone.fg, fontSize: 9.6, fontWeight: 600, '& .MuiChip-label': { px: 0.7 } }}
                        />
                      );
                    })}
                  </Stack>
                )}

                {transmissions.map((entry, index) => {
                  const transTone = transmissionTone(entry.direction);
                  const sectors = (entry.sectors ?? []).slice(0, 3);
                  const symbols = (entry.symbols ?? []).slice(0, 3);
                  return (
                    <Box
                      key={'transmission-' + index}
                      sx={{ mt: 0.7, px: 0.9, py: 0.65, borderRadius: '8px', bgcolor: transTone.bg, borderLeft: '3px solid', borderColor: transTone.fg, minWidth: 0 }}
                    >
                      <Stack direction="row" spacing={0.45} useFlexGap flexWrap="wrap" alignItems="center">
                        <Typography sx={{ fontSize: 9.8, fontWeight: 760, color: transTone.fg }}>触发：</Typography>
                        <Typography sx={{ fontSize: 10.6, color: qh.inkSoft, fontWeight: 650, wordBreak: 'break-word' }}>
                          {signalTags.length > 0
                            ? signalTags.map((signal) => signal.term
                              + (typeof signal.weight === 'number' ? '(' + signedNumber(signal.weight) + ')' : '')
                              + (signal.negated ? '·否定' : '')).join('、')
                            : entry.trigger || '—'}
                        </Typography>
                        <Typography sx={{ fontSize: 10.2, color: qh.faint }}>→</Typography>
                        <Typography sx={{ fontSize: 9.8, fontWeight: 760, color: transTone.fg }}>传导：</Typography>
                        <Typography sx={{ fontSize: 10.6, color: qh.inkSoft, fontWeight: 650, wordBreak: 'break-word' }}>
                          {sectors.length > 0 ? sectors.join(' / ') : '—'}
                        </Typography>
                        <Chip
                          label={transTone.label}
                          size="small"
                          sx={{ height: 19, borderRadius: '6px', bgcolor: 'rgba(255,255,255,0.62)', color: transTone.fg, border: '1px solid', borderColor: transTone.border, fontSize: 9.3, fontWeight: 700, '& .MuiChip-label': { px: 0.65 } }}
                        />
                      </Stack>
                      <Typography sx={{ mt: 0.25, fontSize: 10.7, lineHeight: 1.6, color: qh.muted, wordBreak: 'break-word' }}>
                        影响：{entry.impact || '—'}
                      </Typography>
                      {symbols.length > 0 && (
                        <Stack direction="row" spacing={0.45} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 0.45 }}>
                          {symbols.map((symbol) => (
                            <Chip
                              key={'symbol-' + symbol}
                              label={symbol}
                              size="small"
                              sx={{ height: 19, borderRadius: '6px', bgcolor: 'rgba(255,255,255,0.62)', color: qh.sageDeep, border: '1px solid', borderColor: transTone.border, fontSize: 9.4, fontVariantNumeric: 'tabular-nums', '& .MuiChip-label': { px: 0.65 } }}
                            />
                          ))}
                        </Stack>
                      )}
                    </Box>
                  );
                })}

                <Stack direction="row" spacing={1.2} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 0.55 }}>
                  <Typography sx={{ fontSize: 10.5, color: qh.faint }}>
                    {signature || '来源未提供署名'}
                  </Typography>
                  <Typography sx={{ fontSize: 10.5, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
                    相关度 {formatNumber(item.relevanceScore)}
                  </Typography>
                  <Typography sx={{ fontSize: 10.5, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
                    热度 {formatNumber(item.heatScore)}
                  </Typography>
                  {typeof sentiment?.confidence === 'number' && (
                    <Typography sx={{ fontSize: 10.5, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
                      置信度 {Math.round(ratioPercent(sentiment.confidence))}%
                    </Typography>
                  )}
                  {sentiment?.intensity && (
                    <Typography sx={{ fontSize: 10.5, color: sentimentTone(sentiment.label).fg }}>
                      强度 {sentiment.intensity}
                    </Typography>
                  )}
                  {rules.length > 0 && (
                    <Typography sx={{ fontSize: 10.2, color: qh.sageDeep }}>
                      已执行 {rules.length} 项清洗
                    </Typography>
                  )}
                  <Button
                    size="small"
                    variant="text"
                    endIcon={expanded ? <ExpandLessRounded sx={{ fontSize: 17 }} /> : <ExpandMoreRounded sx={{ fontSize: 17 }} />}
                    onClick={() => {
                      if (compareAll) {
                        setCompareAll(false);
                        setExpandedIds(new Set([item.id]));
                        return;
                      }
                      setExpandedIds((current) => {
                        const next = new Set(current);
                        if (next.has(item.id)) next.delete(item.id);
                        else next.add(item.id);
                        return next;
                      });
                    }}
                    sx={{ ml: { xs: 0, sm: 'auto' }, minHeight: 28, fontSize: 11.2, px: 1 }}
                  >
                    {expanded ? '收起原文对照' : '对照原文'}
                  </Button>
                </Stack>

                {expanded && (
                  <Box sx={{ mt: 1, pt: 1, borderTop: '1px dashed', borderColor: qh.lineStrong, bgcolor: qh.surfaceSoft, borderRadius: '8px', p: { xs: 1.1, sm: 1.3 } }}>
                    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,1fr) minmax(0,1fr)' }, gap: 1.2 }}>
                      <Box sx={{ minWidth: 0 }}>
                        <Stack direction="row" spacing={0.7} alignItems="center" sx={{ mb: 0.4 }}>
                          <Chip label="原始" size="small" sx={{ height: 18, borderRadius: '6px', bgcolor: 'rgba(116,132,122,0.12)', color: qh.muted, fontSize: 9.5, '& .MuiChip-label': { px: 0.7 } }} />
                          <Typography sx={{ fontSize: 9.8, color: qh.faint }}>{item.rawPublishedAt ? formatAsOf(item.rawPublishedAt) : '原始时间未保存'}</Typography>
                        </Stack>
                        <Typography sx={{ fontSize: 11.8, fontWeight: 650, color: qh.inkSoft, lineHeight: 1.6, wordBreak: 'break-word' }}>
                          {item.rawTitle || '原文标题未保存'}
                        </Typography>
                        <Typography sx={{ fontSize: 11.3, color: qh.muted, lineHeight: 1.7, mt: 0.3, wordBreak: 'break-word' }}>
                          {item.rawSummary || '原文摘要未保存'}
                        </Typography>
                      </Box>
                      <Box sx={{ minWidth: 0 }}>
                        <Stack direction="row" spacing={0.7} alignItems="center" sx={{ mb: 0.4 }}>
                          <Chip label="清洗后" size="small" sx={{ height: 18, borderRadius: '6px', bgcolor: qh.sageSoft, color: qh.sageDeep, fontSize: 9.5, '& .MuiChip-label': { px: 0.7 } }} />
                          <Typography sx={{ fontSize: 9.8, color: qh.faint }}>{item.publishedAt ? formatAsOf(item.publishedAt) : '发布时间未标注'}</Typography>
                        </Stack>
                        <Typography sx={{ fontSize: 11.8, fontWeight: 650, color: qh.ink, lineHeight: 1.6, wordBreak: 'break-word' }}>
                          {item.title}
                        </Typography>
                        <Typography sx={{ fontSize: 11.3, color: qh.muted, lineHeight: 1.7, mt: 0.3, wordBreak: 'break-word' }}>
                          {item.summary || '未提供摘要'}
                        </Typography>
                      </Box>
                    </Box>
                    <Stack direction="row" spacing={0.6} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 1 }}>
                      <Typography sx={{ fontSize: 9.8, color: qh.faint }}>清洗规则</Typography>
                      {rules.length === 0 ? (
                        <Typography sx={{ fontSize: 9.8, color: qh.faint }}>本次未返回规则</Typography>
                      ) : (
                        rules.map((rule) => (
                          <Chip
                            key={rule}
                            label={CLEANING_RULE_LABEL[rule] ?? rule}
                            size="small"
                            sx={{ height: 19, borderRadius: '6px', bgcolor: qh.surface, border: '1px solid', borderColor: qh.line, color: qh.inkSoft, fontSize: 9.4, '& .MuiChip-label': { px: 0.7 } }}
                          />
                        ))
                      )}
                      {item.url && (
                        <Link href={item.url} target="_blank" rel="noreferrer" sx={{ fontSize: 10.2, color: qh.primaryDeep, ml: { xs: 0, sm: 'auto' } }}>
                          查看原文
                        </Link>
                      )}
                    </Stack>
                  </Box>
                )}
              </Paper>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}
