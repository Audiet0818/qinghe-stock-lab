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
import { fetchDataJobs, fetchDataStatus, triggerRefresh } from '../api';
import { formatAsOf, formatClock, formatDuration, formatHitRate, formatNumber, formatTtl } from '../format';
import { monoStack, qh } from '../theme';
import { JOB_STATUS_LABEL, JOB_TYPE_LABEL } from '../types';
import type { DataStatus, Job, JobStatus } from '../types';

const POLL_MS = 5000;
const WAIT_TIMEOUT_MS = 120000;
const TERMINAL: JobStatus[] = ['success', 'partial', 'failed'];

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
    const [statusResult, jobsResult] = await Promise.allSettled([
      fetchDataStatus(signal),
      fetchDataJobs(20, signal),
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
          <Typography sx={{ fontSize: 10.5, color: qh.faint, fontFamily: monoStack }}>GET /api/data/status · GET /api/data/jobs · POST /api/data/refresh</Typography>
          <Typography sx={{ fontSize: 10.5, color: qh.faint }}>最近观察 {formatClock(status?.observedAt)}</Typography>
        </Box>
      </Paper>
    </Box>
  );
}
