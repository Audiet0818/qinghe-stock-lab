import { useCallback, useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Typography from '@mui/material/Typography';
import BoltRounded from '@mui/icons-material/BoltRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import { PageHeader } from '../components/PageHeader';
import { fetchDataJobs, fetchDataStatus, fetchIntelJobs, fetchIntelStatus, triggerRefresh } from '../api';
import { formatAsOf, formatClock, formatDuration, formatHitRate, formatNumber, formatTtl } from '../format';
import { monoStack, qh } from '../theme';
import { INTEL_CATEGORY_LABEL, JOB_STATUS_LABEL, JOB_TYPE_LABEL } from '../types';
import type { DataStatus, IntelJob, IntelStatus, Job, JobStatus } from '../types';

const POLL_MS = 5000;
const WAIT_TIMEOUT_MS = 120000;
const TERMINAL: JobStatus[] = ['success', 'partial', 'failed'];
const INTEL_SOURCE_BASE = [
  { id: 'eastmoney_news', name: '东方财富新闻' },
  { id: 'cninfo_ann', name: '巨潮公告' },
  { id: 'eastmoney_ann', name: '东财公告' },
  { id: 'eastmoney_report', name: '东财研报' },
  { id: 'sina_flash', name: '新浪 7×24' },
  { id: 'eastmoney_flash', name: '东财快讯' },
  { id: 'eastmoney_guba', name: '东财股吧' },
] as const;

function isAbort(reason: unknown) {
  return reason instanceof DOMException && reason.name === 'AbortError';
}

function toError(reason: unknown) {
  return reason instanceof Error ? reason : new Error('数据中心暂时没有响应');
}

function delay(ms: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function statusTone(status: JobStatus) {
  if (status === 'success') return { bg: qh.downSoft, fg: qh.down };
  if (status === 'partial') return { bg: 'rgba(169,118,42,0.14)', fg: qh.amber };
  if (status === 'failed') return { bg: qh.upSoft, fg: qh.up };
  return { bg: qh.primarySoft, fg: qh.primaryDeep };
}

function ratioPercent(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(100, value <= 1 ? value * 100 : value);
}

function countPercent(value: unknown, total: number) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || total <= 0) return 0;
  return Math.min(100, (value / total) * 100);
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: 10.5, color: qh.faint, letterSpacing: '0.05em' }}>{label}</Typography>
      <Typography sx={{ fontSize: { xs: 15, sm: 16.5 }, fontWeight: 700, color: qh.ink, mt: 0.3, wordBreak: 'break-word' }}>{value}</Typography>
      {hint && <Typography sx={{ fontSize: 10.5, color: qh.faint, mt: 0.3, lineHeight: 1.6 }}>{hint}</Typography>}
    </Box>
  );
}

export function DataPage() {
  const [status, setStatus] = useState<DataStatus | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobsTotal, setJobsTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [statusError, setStatusError] = useState<Error | null>(null);
  const [jobsError, setJobsError] = useState<Error | null>(null);
  const [intelStatus, setIntelStatus] = useState<IntelStatus | null>(null);
  const [intelJobs, setIntelJobs] = useState<IntelJob[]>([]);
  const [intelError, setIntelError] = useState<Error | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const waitTokenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      waitTokenRef.current += 1;
    };
  }, []);

  const load = useCallback(async (signal?: AbortSignal) => {
    const [statusResult, jobsResult, intelStatusResult, intelJobsResult] = await Promise.allSettled([
      fetchDataStatus(signal),
      fetchDataJobs(20, signal),
      fetchIntelStatus(signal),
      fetchIntelJobs(5, signal),
    ]);
    if (!mountedRef.current || signal?.aborted) return;
    if (statusResult.status === 'fulfilled') {
      setStatus(statusResult.value);
      setStatusError(null);
    } else if (!isAbort(statusResult.reason)) {
      setStatusError(toError(statusResult.reason));
    }
    if (jobsResult.status === 'fulfilled') {
      setJobs(jobsResult.value.items);
      setJobsTotal(jobsResult.value.total);
      setJobsError(null);
    } else if (!isAbort(jobsResult.reason)) {
      setJobsError(toError(jobsResult.reason));
    }
    if (intelStatusResult.status === 'fulfilled') {
      setIntelStatus(intelStatusResult.value);
    } else if (!isAbort(intelStatusResult.reason)) {
      setIntelError(toError(intelStatusResult.reason));
    }
    if (intelJobsResult.status === 'fulfilled') {
      setIntelJobs(intelJobsResult.value.items);
    } else if (!isAbort(intelJobsResult.reason)) {
      setIntelError(toError(intelJobsResult.reason));
    }
    if (intelStatusResult.status === 'fulfilled' && intelJobsResult.status === 'fulfilled') {
      setIntelError(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    let controller: AbortController | null = null;
    const tick = async () => {
      if (!alive) return;
      controller?.abort();
      controller = new AbortController();
      await load(controller.signal);
      if (!alive) return;
      timer = window.setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      alive = false;
      controller?.abort();
      if (timer) window.clearTimeout(timer);
    };
  }, [load]);

  const handleRefresh = async () => {
    if (refreshing) return;
    const token = waitTokenRef.current + 1;
    waitTokenRef.current = token;
    setRefreshing(true);
    setRefreshNote('已提交采集请求，等待后端受理…');
    try {
      const { job } = await triggerRefresh();
      if (!mountedRef.current || token !== waitTokenRef.current) return;
      setRefreshNote('任务 ' + job.id.slice(0, 8) + (job.status === 'queued' ? ' 已排队，当前任务结束后开始采集…' : ' 已受理（202），等待采集完成…'));
      const deadline = Date.now() + WAIT_TIMEOUT_MS;
      let latest: Job = job;
      while (mountedRef.current && token === waitTokenRef.current && Date.now() < deadline) {
        await delay(2000);
        if (!mountedRef.current || token !== waitTokenRef.current) return;
        const response = await fetchDataJobs(20);
        if (!mountedRef.current || token !== waitTokenRef.current) return;
        setJobs(response.items);
        setJobsTotal(response.total);
        setJobsError(null);
        const found = response.items.find((item) => item.id === job.id);
        if (found) latest = found;
        if (TERMINAL.includes(latest.status)) {
          setRefreshNote(
            '采集完成：' +
              JOB_STATUS_LABEL[latest.status] +
              ' · 成功 ' +
              formatNumber(latest.successCount) +
              ' / 失败 ' +
              formatNumber(latest.failureCount) +
              ' · 耗时 ' +
              formatDuration(latest.durationMs),
          );
          await load();
          break;
        }
      }
      if (mountedRef.current && token === waitTokenRef.current && !TERMINAL.includes(latest.status)) {
        setRefreshNote('采集任务仍在进行，任务表会自动更新，可稍后回来查看。');
      }
    } catch (reason) {
      if (mountedRef.current && token === waitTokenRef.current) {
        setRefreshNote(toError(reason).message);
      }
    } finally {
      if (mountedRef.current && token === waitTokenRef.current) {
        setRefreshing(false);
      }
    }
  };

  const storage = status?.storage;
  const cache = status?.cache;
  const scheduler = status?.scheduler;
  const providerName = status?.provider?.name ?? '—';
  const persistentLabel = storage?.persistent ? '本地持久化' : storage ? '临时存储' : '—';
  const intelStorage = intelStatus?.storage;
  const intelScheduler = intelStatus?.scheduler;
  const intelCategories = ['news', 'flash', 'social', 'announcement', 'report'] as const;
  const intelSourceRows = [
    ...INTEL_SOURCE_BASE.map((base) => ({
      id: base.id,
      name: base.name,
      status: intelStatus?.sources?.find((source) => source.id === base.id),
    })),
    ...(intelStatus?.sources ?? [])
      .filter((source) => !INTEL_SOURCE_BASE.some((base) => base.id === source.id))
      .map((source) => ({ id: source.id, name: source.name, status: source })),
  ];
  const intelSourceCount = intelSourceRows.length;
  const intelSentiment = intelStatus?.sentimentDistribution;
  const intelSentimentTotal = [
    intelSentiment?.bullish,
    intelSentiment?.bearish,
    intelSentiment?.mixed,
    intelSentiment?.neutral,
  ].reduce<number>((sum, value) => sum + (typeof value === 'number' && Number.isFinite(value) ? value : 0), 0);
  const intelSentimentRows = [
    { label: '看多', value: intelSentiment?.bullish, ratio: intelSentiment?.bullishRatio, color: qh.up },
    { label: '看空', value: intelSentiment?.bearish, ratio: intelSentiment?.bearishRatio, color: qh.down },
    { label: '分歧', value: intelSentiment?.mixed, ratio: null, color: qh.amber },
    { label: '中性', value: intelSentiment?.neutral, ratio: null, color: qh.muted },
  ].map((entry) => ({
    ...entry,
    percent: entry.ratio != null ? ratioPercent(entry.ratio) : countPercent(entry.value, intelSentimentTotal),
  }));

  return (
    <Box className="qh-page">
      <PageHeader
        code="DATA"
        title="数据中心"
        subtitle="采集任务、缓存与本地存储的实时状态；页面每 5 秒自动刷新一次。"
        actions={
          <Stack direction="row" spacing={0.8} useFlexGap flexWrap="wrap" alignItems="center">
            <Chip
              label="每 5 秒自动刷新"
              size="small"
              sx={{ height: 26, bgcolor: 'rgba(238,244,234,0.8)', color: qh.sageDeep, fontWeight: 650, fontSize: 11 }}
            />
            <Chip
              label={'观察 ' + formatClock(status?.observedAt)}
              size="small"
              sx={{ height: 26, bgcolor: 'rgba(255,255,255,0.82)', border: '1px solid', borderColor: qh.line, color: qh.inkSoft, fontWeight: 600, fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
            />
          </Stack>
        }
      />

      {statusError && !status && (
        <Paper sx={{ p: 3, mb: 2, borderRadius: '12px', border: '1px solid', borderColor: qh.line, textAlign: 'center' }}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 650, color: qh.up }}>{statusError.message}</Typography>
          <Typography sx={{ fontSize: 11.5, color: qh.faint, mt: 0.5 }}>数据中心会自动重试，也可以手动刷新。</Typography>
          <Button size="small" variant="outlined" startIcon={<RefreshRounded sx={{ fontSize: 16 }} />} onClick={() => void load()} sx={{ mt: 1.2 }}>
            重新读取
          </Button>
        </Paper>
      )}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', sm: 'repeat(2, minmax(0,1fr))', lg: 'repeat(4, minmax(0,1fr))' }, gap: 2, mb: 2 }}>
        <Paper sx={{ p: 2.2, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: 'rgba(255,255,255,0.92)' }}>
          <Typography variant="h5" sx={{ color: qh.ink, mb: 1.4 }}>
            数据来源
          </Typography>
          <Stack spacing={1.2}>
            <Metric label="行情提供方" value={providerName} hint={status?.provider?.id ? 'provider: ' + status.provider.id : undefined} />
            <Metric label="最近成功采集" value={formatAsOf(status?.lastSuccessAt)} hint={'最近尝试 ' + formatAsOf(status?.lastAttemptAt)} />
          </Stack>
        </Paper>

        <Paper sx={{ p: 2.2, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: 'rgba(255,255,255,0.92)' }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.4 }}>
            <Typography variant="h5" sx={{ color: qh.ink }}>
              本地存储
            </Typography>
            <Chip
              label={persistentLabel}
              size="small"
              sx={{ height: 22, bgcolor: storage?.persistent ? qh.sageSoft : qh.mist, color: storage?.persistent ? qh.sageDeep : qh.muted, fontSize: 10.5, fontWeight: 650 }}
            />
          </Stack>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.4 }}>
            <Metric label="引擎" value={storage?.engine ?? '—'} />
            <Metric label="标的" value={formatNumber(storage?.stocks)} />
            <Metric label="报价" value={formatNumber(storage?.quotes)} />
            <Metric label="日线点" value={formatNumber(storage?.historyPoints)} />
          </Box>
          <Typography sx={{ fontSize: 10.5, color: qh.faint, mt: 1.2 }}>历史任务 {formatNumber(storage?.jobs)} 条</Typography>
        </Paper>

        <Paper sx={{ p: 2.2, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: 'rgba(255,255,255,0.92)' }}>
          <Typography variant="h5" sx={{ color: qh.ink, mb: 1.4 }}>
            缓存状态
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.4 }}>
            <Metric label="命中率" value={formatHitRate(cache?.hitRate)} hint="命中 ÷ (命中 + 未命中)" />
            <Metric label="命中 / 未命中" value={formatNumber(cache?.hits) + ' / ' + formatNumber(cache?.misses)} />
            <Metric label="报价 TTL" value={formatTtl(cache?.quoteTtlSeconds)} />
            <Metric label="日线 TTL" value={formatTtl(cache?.historyTtlSeconds)} />
          </Box>
          <Typography sx={{ fontSize: 10.5, color: qh.faint, mt: 1.2, lineHeight: 1.7 }}>
            命中表示直接复用本地缓存；未命中会向上游重新采集。
          </Typography>
        </Paper>

        <Paper sx={{ p: 2.2, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: 'rgba(255,255,255,0.92)' }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.4 }}>
            <Typography variant="h5" sx={{ color: qh.ink }}>
              定时采集
            </Typography>
            <Chip
              label={scheduler?.enabled ? (scheduler.isRunning ? '运行中' : '已启用') : scheduler ? '未启用' : '—'}
              size="small"
              sx={{ height: 22, bgcolor: scheduler?.enabled ? qh.primarySoft : qh.mist, color: scheduler?.enabled ? qh.primaryDeep : qh.muted, fontSize: 10.5, fontWeight: 650 }}
            />
          </Stack>
          <Stack spacing={1.2}>
            <Metric label="采集间隔" value={formatTtl(scheduler?.intervalSeconds)} />
            <Metric label="下次执行" value={formatAsOf(scheduler?.nextRunAt)} />
          </Stack>
          <Typography sx={{ fontSize: 10.5, color: qh.faint, mt: 1.2 }}>行情时间与采集时间分别标注，互不替代。</Typography>
        </Paper>
      </Box>

      <Paper
        component="section"
        aria-label="场外情报采集概览"
        sx={{ mb: 2, p: { xs: 2, sm: 2.4 }, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: 'rgba(255,255,255,0.94)' }}
      >
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1.2}>
          <Stack direction="row" spacing={0.8} useFlexGap flexWrap="wrap" alignItems="center">
            <Typography variant="h5" sx={{ color: qh.ink }}>场外情报</Typography>
            <Chip
              label={intelStorage?.engine ?? '—'}
              size="small"
              sx={{ height: 22, borderRadius: '6px', bgcolor: qh.primarySoft, color: qh.primaryDeep, fontSize: 10.5, fontWeight: 700 }}
            />
            <Chip
              label={intelStorage?.persistent ? '本地持久化' : intelStorage ? '临时存储' : '存储未标注'}
              size="small"
              sx={{ height: 22, borderRadius: '6px', bgcolor: intelStorage?.persistent ? qh.sageSoft : qh.mist, color: intelStorage?.persistent ? qh.sageDeep : qh.muted, fontSize: 10.5, fontWeight: 650 }}
            />
            <Chip
              label={formatNumber(intelSourceCount) + ' 个真实源'}
              size="small"
              sx={{ height: 22, borderRadius: '6px', bgcolor: qh.surfaceSoft, color: qh.sageDeep, border: '1px solid', borderColor: qh.line, fontSize: 10.5, fontWeight: 650 }}
            />
            {intelError && (
              <Chip
                label="情报接口重试中"
                size="small"
                title={intelError.message}
                sx={{ height: 22, borderRadius: '6px', bgcolor: 'rgba(169,118,42,0.12)', color: qh.amber, fontSize: 10.5, fontWeight: 650 }}
              />
            )}
          </Stack>
          <Button size="small" variant="outlined" href="#/intel" sx={{ alignSelf: { xs: 'stretch', sm: 'center' }, flex: '0 0 auto' }}>
            打开场外情报
          </Button>
        </Stack>
        <Typography sx={{ fontSize: 11.5, color: qh.faint, mt: 0.3 }}>
          7 个真实源的快讯、新闻、公告、研报与股吧舆情库存、分类分布、情绪结构、定时采集和最近任务。
        </Typography>

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', md: 'repeat(4, minmax(0,1fr))' }, gap: 1.4, mt: 1.6 }}>
          <Metric label="SQLite 入库总量" value={formatNumber(intelStorage?.totalItems)} hint="全部清洗去重后的情报" />
          <Metric label="累计查询" value={formatNumber(intelStorage?.totalQueries)} hint="检索与定向采集" />
          <Metric label="采集任务" value={formatNumber(intelStorage?.totalJobs)} hint="含手动与定时任务" />
          <Metric label="最近成功采集" value={formatAsOf(intelStatus?.lastSuccessAt)} hint={'观察 ' + formatClock(intelStatus?.observedAt)} />
        </Box>

        <Box sx={{ mt: 1.6 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1}>
            <Typography sx={{ fontSize: 10.5, color: qh.faint, letterSpacing: '0.05em' }}>真实源状态</Typography>
            <Typography sx={{ fontSize: 10, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
              {formatNumber(intelSourceCount)} 个源 · 每 5 秒同步
            </Typography>
          </Stack>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: 'repeat(4, minmax(0,1fr))', lg: 'repeat(7, minmax(0,1fr))' },
              gap: 0.65,
              mt: 0.65,
            }}
          >
            {intelSourceRows.map((row) => {
              const source = row.status as (typeof row.status & { supportsKeyword?: boolean; supportsSymbol?: boolean }) | undefined;
              const hasProbe = typeof source?.ok === 'boolean';
              const ok = hasProbe ? source?.ok === true : Boolean(source);
              const primaryText = !source
                ? '—'
                : hasProbe
                  ? (ok ? formatNumber(source.count) + ' 条' : '异常')
                  : '已接入';
              const subText = !source
                ? '尚未返回'
                : hasProbe
                  ? (ok ? formatDuration(source.durationMs) : '源站异常')
                  : source.supportsKeyword
                    ? '代码 · 关键词'
                    : '个股代码';
              return (
                <Box
                  key={row.id}
                  title={source?.error ?? undefined}
                  sx={{ px: 0.8, py: 0.6, borderRadius: '8px', border: '1px solid', borderColor: qh.line, bgcolor: ok ? qh.surface : qh.surfaceSoft, minWidth: 0 }}
                >
                  <Stack direction="row" spacing={0.4} alignItems="center" sx={{ minWidth: 0 }}>
                    <Box component="span" sx={{ width: 6, height: 6, borderRadius: '6px', bgcolor: source ? (ok ? qh.sage : qh.up) : qh.lineStrong, flex: '0 0 auto' }} />
                    <Typography noWrap sx={{ fontSize: 9.7, color: qh.inkSoft, minWidth: 0 }}>{row.name}</Typography>
                  </Stack>
                  <Typography sx={{ fontSize: 12.8, lineHeight: 1.5, fontWeight: 700, color: ok ? qh.ink : source ? qh.up : qh.faint, fontVariantNumeric: 'tabular-nums' }}>
                    {primaryText}
                  </Typography>
                  <Typography sx={{ fontSize: 9.3, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
                    {subText}
                  </Typography>
                </Box>
              );
            })}
          </Box>
        </Box>

        <Box sx={{ mt: 1.6 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1}>
            <Typography sx={{ fontSize: 10.5, color: qh.faint, letterSpacing: '0.05em' }}>库内多空分布</Typography>
            <Typography sx={{ fontSize: 10, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
              {intelSentimentTotal > 0 ? '共 ' + formatNumber(intelSentimentTotal) + ' 条' : '—'}
            </Typography>
          </Stack>
          <Box sx={{ display: 'flex', height: 9, mt: 0.6, borderRadius: '6px', overflow: 'hidden', bgcolor: qh.mist }}>
            {intelSentimentTotal > 0 && intelSentimentRows.map((row) => (
              row.percent > 0 ? <Box key={row.label} sx={{ width: row.percent + '%', bgcolor: row.color }} /> : null
            ))}
          </Box>
          <Stack direction="row" spacing={1.1} useFlexGap flexWrap="wrap" sx={{ mt: 0.6 }}>
            {intelSentimentRows.map((row) => (
              <Stack key={row.label} direction="row" spacing={0.45} alignItems="center">
                <Box component="span" sx={{ width: 6, height: 6, borderRadius: '6px', bgcolor: row.color, flex: '0 0 auto' }} />
                <Typography sx={{ fontSize: 10.2, color: qh.muted }}>
                  {row.label} {formatNumber(row.value)}
                </Typography>
                {intelSentimentTotal > 0 && (
                  <Typography sx={{ fontSize: 9.6, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
                    {Math.round(row.percent)}%
                  </Typography>
                )}
              </Stack>
            ))}
          </Stack>
        </Box>

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,1fr) minmax(0,1.2fr)' }, gap: 1.6, mt: 1.6 }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: 10.5, color: qh.faint, letterSpacing: '0.05em', mb: 0.7 }}>分类分布</Typography>
            <Stack direction="row" spacing={0.7} useFlexGap flexWrap="wrap">
              {intelCategories.map((category) => (
                <Box
                  key={category}
                  sx={{ px: 1, py: 0.55, borderRadius: '8px', border: '1px solid', borderColor: qh.line, bgcolor: qh.surfaceSoft, minWidth: 86 }}
                >
                  <Typography sx={{ fontSize: 9.8, color: qh.faint }}>{INTEL_CATEGORY_LABEL[category]}</Typography>
                  <Typography sx={{ fontSize: 14, fontWeight: 700, color: qh.ink, fontVariantNumeric: 'tabular-nums' }}>
                    {formatNumber(intelStorage?.byCategory?.[category])}
                  </Typography>
                </Box>
              ))}
            </Stack>
            <Typography sx={{ fontSize: 10.5, color: qh.faint, mt: 1, lineHeight: 1.7 }}>
              定时采集：{intelScheduler?.enabled ? '已启用，每 ' + formatTtl(intelScheduler.intervalSeconds) : intelScheduler ? '未启用' : '状态未标注'}
              {' · '}下次 {formatAsOf(intelScheduler?.nextRunAt)}
            </Typography>
          </Box>

          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 0.7 }}>
              <Typography sx={{ fontSize: 10.5, color: qh.faint, letterSpacing: '0.05em' }}>最近任务</Typography>
              <Typography sx={{ fontSize: 10, color: qh.faint }}>每 5 秒同步</Typography>
            </Stack>
            {intelJobs.length === 0 ? (
              <Box sx={{ py: 1.2, px: 1, borderRadius: '8px', bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: qh.line }}>
                <Typography sx={{ fontSize: 11.2, color: qh.faint }}>
                  {intelError ? '场外情报服务暂未响应，稍后自动重试。' : '还没有场外情报采集任务。'}
                </Typography>
              </Box>
            ) : (
              <Stack spacing={0.7}>
                {intelJobs.slice(0, 3).map((job) => {
                  const tone = statusTone(job.status);
                  const target = job.query || ((job.requestedSymbols ?? job.symbols)?.length ? (job.requestedSymbols ?? job.symbols)!.join('、') : '全市场');
                  return (
                    <Stack
                      key={job.id}
                      direction="row"
                      spacing={0.8}
                      useFlexGap
                      flexWrap="wrap"
                      alignItems="center"
                      sx={{ px: 1, py: 0.55, borderRadius: '8px', border: '1px solid', borderColor: qh.line, bgcolor: qh.surface, minWidth: 0 }}
                    >
                      <Box component="span" sx={{ px: 0.7, py: 0.1, borderRadius: '6px', bgcolor: tone.bg, color: tone.fg, fontSize: 9.8, fontWeight: 700 }}>
                        {JOB_STATUS_LABEL[job.status]}
                      </Box>
                      <Typography noWrap sx={{ fontSize: 11, color: qh.inkSoft, maxWidth: { xs: '100%', sm: 160 } }}>{target}</Typography>
                      <Typography sx={{ fontSize: 10.2, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>
                        入库 {formatNumber(job.storedCount ?? job.itemCount ?? job.newCount)} · {formatAsOf(job.startedAt)}
                      </Typography>
                    </Stack>
                  );
                })}
              </Stack>
            )}
          </Box>
        </Box>

        {intelError && intelStatus && (
          <Typography sx={{ fontSize: 10.5, color: qh.amber, mt: 1 }}>
            情报任务刷新失败：{intelError.message}
          </Typography>
        )}
      </Paper>

      <Paper sx={{ borderRadius: '12px', border: '1px solid', borderColor: qh.line, overflow: 'hidden', bgcolor: 'rgba(255,255,255,0.94)' }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1.2} sx={{ px: { xs: 2, sm: 2.4 }, pt: 2.2, pb: 1.6 }}>
          <Box>
            <Stack direction="row" spacing={0.8} alignItems="center">
              <Typography variant="h5" sx={{ color: qh.ink }}>
                采集任务
              </Typography>
              <Box component="span" sx={{ px: 0.9, py: 0.12, borderRadius: '6px', bgcolor: qh.mist, color: qh.sageDeep, fontSize: 10.5, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {formatNumber(jobs.length)} / {formatNumber(jobsTotal)}
              </Box>
            </Stack>
            <Typography sx={{ fontSize: 11.5, color: qh.faint, mt: 0.25 }}>最近 20 条 · 手动采集会返回 202 并等待任务完成</Typography>
          </Box>
          <Button
            variant="contained"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
            startIcon={refreshing ? <CircularProgress size={15} color="inherit" /> : <BoltRounded sx={{ fontSize: 18 }} />}
            sx={{ alignSelf: { xs: 'stretch', sm: 'center' }, flex: '0 0 auto' }}
          >
            {refreshing ? '等待采集中…' : '立即采集'}
          </Button>
        </Stack>

        {refreshNote && (
          <Box sx={{ mx: { xs: 1.6, sm: 2.2 }, mb: 1.2, p: 1.2, borderRadius: '8px', bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: qh.line }}>
            <Typography sx={{ fontSize: 11.8, color: qh.inkSoft, lineHeight: 1.7 }}>{refreshNote}</Typography>
          </Box>
        )}

        {jobsError && jobs.length === 0 && (
          <Box sx={{ px: 2, py: 4, textAlign: 'center' }}>
            <Typography sx={{ fontSize: 13, color: qh.up, fontWeight: 600 }}>{jobsError.message}</Typography>
            <Button size="small" variant="outlined" startIcon={<RefreshRounded sx={{ fontSize: 16 }} />} onClick={() => void load()} sx={{ mt: 1.2 }}>
              重新读取
            </Button>
          </Box>
        )}

        {!jobsError && jobs.length === 0 && !loading && (
          <Box sx={{ px: 2, py: 4, textAlign: 'center' }}>
            <Typography sx={{ fontSize: 13, color: qh.inkSoft, fontWeight: 650 }}>还没有采集记录</Typography>
            <Typography sx={{ fontSize: 11.5, color: qh.faint, mt: 0.4 }}>点击「立即采集」拉取一次真实行情。</Typography>
          </Box>
        )}

        {jobs.length > 0 && (
          <TableContainer sx={{ overflowX: 'auto', pb: 1 }}>
            <Table size="small" sx={{ minWidth: 620 }}>
              <TableHead>
                <TableRow>
                  {['类型', '状态', '开始时间', '耗时', '成功 / 失败', '行情 · 日线', '错误'].map((label) => (
                    <TableCell key={label} sx={{ fontSize: 10.5, color: qh.faint, fontWeight: 700, borderColor: qh.line, whiteSpace: 'nowrap' }}>
                      {label}
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {jobs.map((job) => {
                  const tone = statusTone(job.status);
                  return (
                    <TableRow key={job.id} hover sx={{ '& td': { borderColor: qh.line, fontSize: 11.8, py: 1.1 } }}>
                      <TableCell sx={{ color: qh.inkSoft, whiteSpace: 'nowrap' }}>{JOB_TYPE_LABEL[job.type] ?? job.type}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <Box component="span" sx={{ display: 'inline-block', px: 0.8, py: 0.15, borderRadius: '6px', bgcolor: tone.bg, color: tone.fg, fontSize: 10.5, fontWeight: 700 }}>
                          {JOB_STATUS_LABEL[job.status] ?? job.status}
                        </Box>
                      </TableCell>
                      <TableCell sx={{ color: qh.inkSoft, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{formatAsOf(job.startedAt)}</TableCell>
                      <TableCell sx={{ color: qh.muted, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{formatDuration(job.durationMs)}</TableCell>
                      <TableCell sx={{ color: qh.muted, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        {formatNumber(job.successCount)} / {formatNumber(job.failureCount)}
                      </TableCell>
                      <TableCell sx={{ color: qh.muted, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        {formatNumber(job.quoteCount)} · {formatNumber(job.historyCount)}
                      </TableCell>
                      <TableCell sx={{ color: job.error ? qh.up : qh.faint, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={job.error ?? ''}>
                        {job.error ?? '—'}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}

        <Box sx={{ px: { xs: 2, sm: 2.4 }, py: 1.2, borderTop: '1px solid', borderColor: qh.line, display: 'flex', flexWrap: 'wrap', gap: 1, justifyContent: 'space-between' }}>
          <Typography sx={{ fontSize: 10.5, color: qh.faint, fontFamily: monoStack }}>GET /api/data/status · /api/data/jobs · POST /api/data/refresh · /api/intel/status</Typography>
          <Typography sx={{ fontSize: 10.5, color: qh.faint }}>最近观察 {formatClock(status?.observedAt)}</Typography>
        </Box>
      </Paper>
    </Box>
  );
}
