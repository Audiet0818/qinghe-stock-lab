import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import AutoGraphRounded from '@mui/icons-material/AutoGraphRounded';
import BookmarkAddedRounded from '@mui/icons-material/BookmarkAddedRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import InsightsRounded from '@mui/icons-material/InsightsRounded';
import LayersRounded from '@mui/icons-material/LayersRounded';
import StorageRounded from '@mui/icons-material/StorageRounded';
import { BrandGlyph } from '../components/BrandMark';
import { PageHeader } from '../components/PageHeader';
import { formatAsOf, sourceLabel } from '../format';
import { monoStack, qh } from '../theme';
import { MODE_LABEL } from '../types';
import type { Mode } from '../types';

interface AboutPageProps {
  mode: Mode;
  source?: string | null;
  asOf?: string | null;
  watchCount: number;
  onExplore: () => void;
  onOpenWatchlist: () => void;
}

function smooth(values: number[], width: number, height: number) {
  const step = width / (values.length - 1);
  const points = values.map((value, index) => [index * step, height - value] as const);
  let d = 'M ' + points[0][0] + ' ' + points[0][1];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ' C ' + c1x.toFixed(2) + ' ' + c1y.toFixed(2) + ', ' + c2x.toFixed(2) + ' ' + c2y.toFixed(2) + ', ' + p2[0].toFixed(2) + ' ' + p2[1].toFixed(2);
  }
  return d;
}

function HeroChart() {
  const values = [176, 168, 172, 150, 158, 136, 144, 122, 130, 112, 118, 96, 104, 86, 92, 74];
  const line = smooth(values, 300, 176);
  return (
    <Box
      sx={{
        position: 'relative',
        borderRadius: '12px',
        border: '1px solid rgba(255,255,255,0.9)',
        background: 'rgba(255,255,255,0.72)',
        backdropFilter: 'blur(6px)',
        boxShadow: '0 24px 48px -32px rgba(27,42,34,0.45)',
        p: { xs: 1.6, sm: 2.2 },
        overflow: 'hidden',
      }}
    >
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.6 }}>
        <Box>
          <Typography sx={{ fontSize: 9.5, letterSpacing: '0.16em', color: qh.faint, fontWeight: 700 }}>TREND STUDY</Typography>
          <Typography sx={{ fontSize: 13, fontWeight: 700, color: qh.ink, mt: 0.2 }}>走势示意 · 手写 SVG</Typography>
        </Box>
        <Box sx={{ px: 0.9, py: 0.35, borderRadius: '6px', bgcolor: qh.mist, color: qh.sageDeep, fontSize: 10, fontWeight: 700 }}>
          SVG
        </Box>
      </Stack>
      <svg viewBox="0 0 330 230" role="img" aria-label="青禾行情界面中的走势示意图形" style={{ width: '100%', height: 'auto', display: 'block' }}>
        <defs>
          <linearGradient id="aboutArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4E8F70" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#4E8F70" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="aboutLine" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#2F6BE4" />
            <stop offset="100%" stopColor="#4E8F70" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3, 4].map((index) => (
          <line key={index} x1="15" x2="315" y1={30 + index * 42} y2={30 + index * 42} stroke="#DCE7DE" strokeWidth="1" strokeDasharray={index === 4 ? '0' : '2 5'} />
        ))}
        <g transform="translate(15, 22)">
          <path d={line + ' L 300 176 L 0 176 Z'} fill="url(#aboutArea)" />
          <path d={line} fill="none" stroke="url(#aboutLine)" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="300" cy={176 - values[values.length - 1]} r="4" fill="#2F6BE4" stroke="#fff" strokeWidth="2" />
        </g>
        <g fill="#8FA396" fontSize="9" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace">
          <text x="15" y="220">01 月</text>
          <text x="150" y="220">03 月</text>
          <text x="285" y="220">12 月</text>
        </g>
      </svg>
      <Box sx={{ position: 'absolute', right: 14, bottom: 12, opacity: 0.16, transform: 'rotate(-8deg)' }}>
        <BrandGlyph size={54} />
      </Box>
    </Box>
  );
}

function featuresOf(mode: Mode) {
  return [
    mode === 'live'
      ? {
          no: '01',
          icon: InsightsRounded,
          title: '真实行情',
          body: '真实模式通过后端 mode=live 读取 8 支 A 股（沪市、深市），报价来自腾讯财经，前复权日线由腾讯财经、新浪财经与东方财富提供；港美股只在演示模式出现。',
          tag: 'SH / SZ · A 股',
        }
      : {
          no: '01',
          icon: InsightsRounded,
          title: '演示样本',
          body: '演示模式内置跨 A 股、美股、港股的样本，独立于真实采集链路，用于界面预览与联调；切换模式即清理上一次的数据。',
          tag: '600519 · AAPL · 00700',
        },
    mode === 'live' ? {
      no: '02',
      icon: AutoGraphRounded,
      title: '量化看板',
      body: '真实前复权日K、成交量与分时均价同屏呈现；MA、MACD、RSI、BOLL 经完整320根历史预热后计算，支持十字光标与缩放。',
      tag: 'Lightweight Charts · MA / MACD / RSI / BOLL',
    } : {
      no: '02',
      icon: AutoGraphRounded,
      title: '原生走势',
      body: '1W / 1M / 3M / 1Y 四个区间，面积与折线全部由手写 SVG 绘制；悬停或用方向键逐日查看收盘价，缺失值不参与计算。',
      tag: '5 / 22 / 66 / 252 个交易日',
    },
    {
      no: '03',
      icon: BookmarkAddedRounded,
      title: '本机自选',
      body: '星标收藏写入浏览器 localStorage，刷新与重新打开后仍在；真实与演示各自一份清单，互不影响。',
      tag: mode === 'live' ? 'qinghe.watchlist.live.v1' : 'qinghe.watchlist.v1',
    },
  ];
}

function stepsOf(mode: Mode) {
  if (mode === 'live') return [
    { no: '1', title: '采集与清洗', body: '后端从腾讯财经批量采集报价，并接入腾讯财经、新浪财经与东方财富日线，按各来源口径完成前复权、解码中文、换算单位，校验日期、去除重复与无效行。', code: 'Public market APIs → normalized rows' },
    { no: '2', title: '存储与调度', body: 'SQLite 保存报价、历史与任务。报价缓存 60 秒，日线缓存 6 小时；每 5 分钟采集，手动任务可刷新全部标的。', code: 'SQLite · TTL · collection jobs' },
    { no: '3', title: '量化与展示', body: '量化接口组合真实OHLCV、技术指标、上证指数对比和资金流；Lightweight Charts 负责K线、十字光标与缩放，原有情报和数据中心保持独立。', code: 'GET /api/quant/:symbol → Lightweight Charts' },
  ];
  return [
    { no: '1', title: '拉取标的目录', body: '页面挂载或切换模式时请求 /api/stocks?mode=，建立搜索、列表与市场温度的共用数据。', code: 'GET /api/stocks?mode=' + mode },
    { no: '2', title: '请求单支走势', body: '选中代码或切换区间时请求详情接口，只替换详情区域，并带上同一个 mode。', code: 'GET /api/stocks/:symbol?range=1M&mode=' + mode },
    { no: '3', title: '渲染与收藏', body: '后端返回 stock 与 history，前端计算区间涨跌、格式化指标，并把星标按模式保存在本机。', code: 'localStorage · 按模式隔离' },
  ];
}

const ENDPOINTS = [
  { method: 'GET', path: '/api/health?mode=', note: '服务状态、数据来源与行情时间' },
  { method: 'GET', path: '/api/stocks?mode=&query=', note: '标的目录，支持代码与名称筛选' },
  { method: 'GET', path: '/api/stocks/:symbol?range=1W|1M|3M|1Y&mode=', note: '单支详情与区间收盘序列' },
  { method: 'GET', path: '/api/quant/:symbol?range=1W|1M|3M|1Y', note: '真实OHLCV、技术指标、指数对比与资金流' },
  { method: 'GET', path: '/api/quant/:symbol/intraday', note: '分时价格、均价与增量成交量/额' },
  { method: 'GET', path: '/api/data/status', note: '采集状态、缓存命中与本地存储统计' },
  { method: 'GET', path: '/api/data/jobs?limit=20', note: '最近的采集任务记录' },
  { method: 'POST', path: '/api/data/refresh', note: '手动采集，返回 202 与任务对象' },
];

const STACK = ['React 19', 'Vite 7', 'MUI 7', 'TypeScript', 'Lightweight Charts', 'Express ESM', '腾讯行情', 'MA / MACD / RSI / BOLL', 'SQLite', 'TTL 缓存', '定时采集', 'localStorage'];

function SectionTitle({ overline, title, description }: { overline: string; title: string; description: string }) {
  return (
    <Box sx={{ mb: 2, maxWidth: 720 }}>
      <Typography sx={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.18em', color: qh.sage }}>{overline}</Typography>
      <Typography variant="h5" sx={{ mt: 0.6, color: qh.ink }}>
        {title}
      </Typography>
      <Typography sx={{ mt: 0.6, fontSize: 12.8, color: qh.muted, lineHeight: 1.8 }}>{description}</Typography>
    </Box>
  );
}

export function AboutPage({ mode, source, asOf, watchCount, onExplore, onOpenWatchlist }: AboutPageProps) {
  const features = featuresOf(mode);
  const steps = stepsOf(mode);
  const sourceName = sourceLabel(source, mode);
  const timeText = asOf ? formatAsOf(asOf) : '未标注';
  const modeChip = mode === 'live' ? '真实行情 · 腾讯财经' : '演示样本 · 内置数据';

  return (
    <Box className="qh-page">
      <PageHeader
        code="ABOUT"
        title="关于项目"
        subtitle={
          mode === 'live'
            ? '青禾行情是一处安静的行情观察台：真实 A 股行情、清晰走势、克制的 Material 3 界面。'
            : '青禾行情是一处安静的行情观察台：演示样本、清晰走势、克制的 Material 3 界面。'
        }
        asOf={asOf}
        source={source}
        mode={mode}
      />

      <Paper
        sx={{
          position: 'relative',
          overflow: 'hidden',
          borderRadius: '12px',
          border: '1px solid',
          borderColor: qh.line,
          background: 'linear-gradient(132deg, #FFFFFF 0%, #F1F7EE 52%, #E9F1FC 100%)',
          p: { xs: 2.4, sm: 3.4, md: 4.2 },
          mb: 2.6,
        }}
      >
        <Box sx={{ position: 'absolute', width: 320, height: 320, borderRadius: '50%', bgcolor: 'rgba(78,143,112,0.10)', top: -160, right: -80, filter: 'blur(2px)' }} />
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,1.08fr) minmax(0,0.92fr)' }, gap: { xs: 2.4, md: 3.4 }, alignItems: 'center', position: 'relative' }}>
          <Box>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.6 }}>
              <BrandGlyph size={34} />
              <Typography sx={{ fontSize: 9.5, fontWeight: 800, letterSpacing: '0.2em', color: qh.sageDeep }}>QINGHE MARKETS · 项目说明</Typography>
            </Stack>
            <Typography component="h2" sx={{ fontSize: { xs: 26, sm: 31, md: 36 }, lineHeight: 1.3, fontWeight: 800, letterSpacing: '-0.02em', color: qh.ink }}>
              把行情读成一株
              <Box component="span" sx={{ color: qh.sageDeep }}>植物生长</Box>
              的样子。
            </Typography>
            <Typography sx={{ mt: 1.4, fontSize: 13.4, lineHeight: 1.9, color: qh.muted, maxWidth: 470 }}>
              这里没有跳动的红绿数字墙，只有一组被认真呈现的标的、一条可读的走势，和几个与你有关的指标。青是芽色，禾是作物；行情如禾，慢慢生长。
            </Typography>
            <Stack direction="row" spacing={0.8} useFlexGap flexWrap="wrap" sx={{ mt: 2 }}>
              <Chip label={modeChip} size="small" sx={{ bgcolor: qh.mist, color: qh.sageDeep, fontWeight: 650 }} />
              <Chip label="React 19 + MUI 7" size="small" sx={{ bgcolor: 'rgba(47,107,228,0.08)', color: qh.primary, fontWeight: 650 }} />
              <Chip label={watchCount > 0 ? '本机自选 ' + watchCount + ' 支' : '本机自选待收藏'} size="small" sx={{ bgcolor: 'rgba(255,255,255,0.7)', color: qh.muted }} />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 2.6 }}>
              <Button variant="contained" endIcon={<ArrowForwardRounded />} onClick={onExplore} sx={{ px: 2.2 }}>
                进入行情概览
              </Button>
              <Button variant="outlined" onClick={onOpenWatchlist} sx={{ bgcolor: 'rgba(255,255,255,0.7)' }}>
                查看自选清单
              </Button>
            </Stack>
          </Box>
          <HeroChart />
        </Box>
      </Paper>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'repeat(3, minmax(0,1fr))' }, gap: 2, mb: 2.6 }}>
        {features.map((feature) => {
          const Icon = feature.icon;
          return (
            <Paper key={feature.no} sx={{ p: 2.3, borderRadius: '12px', border: '1px solid', borderColor: qh.line, display: 'flex', flexDirection: 'column', gap: 1.2, bgcolor: 'rgba(255,255,255,0.92)' }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                <Box sx={{ width: 42, height: 42, borderRadius: '10px', bgcolor: qh.mist, color: qh.sageDeep, display: 'grid', placeItems: 'center' }}>
                  <Icon sx={{ fontSize: 21 }} />
                </Box>
                <Typography sx={{ fontFamily: monoStack, fontSize: 10.5, color: qh.faint, letterSpacing: '0.1em' }}>{feature.no}</Typography>
              </Stack>
              <Typography sx={{ fontSize: 15.5, fontWeight: 750, color: qh.ink }}>{feature.title}</Typography>
              <Typography sx={{ fontSize: 12.4, lineHeight: 1.85, color: qh.muted, flex: 1 }}>{feature.body}</Typography>
              <Typography sx={{ fontFamily: monoStack, fontSize: 10.2, color: qh.sageDeep, bgcolor: qh.mist, borderRadius: '6px', px: 1, py: 0.5, alignSelf: 'flex-start', wordBreak: 'break-all' }}>
                {feature.tag}
              </Typography>
            </Paper>
          );
        })}
      </Box>

      <Paper sx={{ p: { xs: 2.2, sm: 2.8 }, borderRadius: '12px', border: '1px solid', borderColor: qh.line, mb: 2.6, bgcolor: 'rgba(255,255,255,0.9)' }}>
        <SectionTitle
          overline="DATA FLOW"
          title={mode === 'live' ? '从数据源到页面，串起三个环节' : '一次查看，三个环节'}
          description="页面只通过后端 /api 取得数据；前端不内置行情常量，目录、走势与时间都来自当前模式的同一份来源。"
        />
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'repeat(3, minmax(0,1fr))' }, gap: 1.6 }}>
          {steps.map((step) => (
            <Box key={step.no} sx={{ position: 'relative', p: 2, borderRadius: '8px', bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: qh.line, minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Box sx={{ width: 24, height: 24, borderRadius: '50%', bgcolor: qh.primary, color: '#fff', display: 'grid', placeItems: 'center', fontSize: 11.5, fontWeight: 800 }}>{step.no}</Box>
                <Typography sx={{ fontSize: 13.5, fontWeight: 750, color: qh.ink }}>{step.title}</Typography>
              </Stack>
              <Typography sx={{ mt: 1, fontSize: 12, lineHeight: 1.85, color: qh.muted }}>{step.body}</Typography>
              <Typography sx={{ mt: 1.2, fontFamily: monoStack, fontSize: 10, color: qh.sageDeep, wordBreak: 'break-all' }}>{step.code}</Typography>
            </Box>
          ))}
        </Box>
        <Box sx={{ mt: 2, p: 1.6, borderRadius: '8px', border: '1px dashed', borderColor: qh.lineStrong, display: 'flex', gap: 1.2, alignItems: 'flex-start' }}>
          <StorageRounded sx={{ fontSize: 18, color: qh.sage, mt: 0.1 }} />
          <Typography sx={{ fontSize: 11.8, lineHeight: 1.8, color: qh.muted }}>
            当前为 <Box component="span" sx={{ fontWeight: 700, color: qh.ink }}>{MODE_LABEL[mode]}</Box>，行情时间 <Box component="span" sx={{ fontWeight: 700, color: qh.ink, fontVariantNumeric: 'tabular-nums' }}>{timeText}</Box>
            （Asia/Shanghai），来源 <Box component="span" sx={{ fontFamily: monoStack, color: qh.sageDeep }}>{sourceName}</Box>。真实模式的行情时间来自上游，采集时间在数据中心单独标注；1W / 1M / 3M / 1Y 分别按 5 / 22 / 66 / 252 个交易日切片，不足时返回实际条数。
          </Typography>
        </Box>
      </Paper>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,1.1fr) minmax(0,0.9fr)' }, gap: 2, mb: 2.6 }}>
        <Paper sx={{ p: { xs: 2.2, sm: 2.6 }, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: 'rgba(255,255,255,0.92)' }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.4 }}>
            <LayersRounded sx={{ fontSize: 19, color: qh.primary }} />
            <Typography sx={{ fontSize: 13.5, fontWeight: 750, color: qh.ink }}>接口契约</Typography>
            <Chip label="Express · 8787" size="small" sx={{ ml: 'auto', fontFamily: monoStack, fontSize: 9.5, height: 20, bgcolor: qh.mist, color: qh.sageDeep }} />
          </Stack>
          <Stack spacing={1}>
            {ENDPOINTS.map((endpoint) => (
              <Box key={endpoint.method + endpoint.path} sx={{ p: 1.4, borderRadius: '8px', bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: qh.line, minWidth: 0 }}>
                <Stack direction="row" spacing={0.9} alignItems="center" sx={{ minWidth: 0 }}>
                  <Box sx={{ fontFamily: monoStack, fontSize: 9, fontWeight: 800, color: qh.sageDeep, bgcolor: qh.mist, px: 0.7, py: 0.2, borderRadius: '6px', flex: '0 0 auto' }}>{endpoint.method}</Box>
                  <Typography sx={{ fontFamily: monoStack, fontSize: 10.8, color: qh.ink, wordBreak: 'break-all', minWidth: 0 }}>{endpoint.path}</Typography>
                </Stack>
                <Typography sx={{ mt: 0.5, fontSize: 11.2, color: qh.faint, pl: 0.2 }}>{endpoint.note}</Typography>
              </Box>
            ))}
          </Stack>
          <Typography sx={{ mt: 1.4, fontSize: 11.4, lineHeight: 1.8, color: qh.muted }}>
            404 返回 <Box component="span" sx={{ fontFamily: monoStack }}>STOCK_NOT_FOUND</Box>，400 返回 <Box component="span" sx={{ fontFamily: monoStack }}>INVALID_RANGE</Box> 或 <Box component="span" sx={{ fontFamily: monoStack }}>INVALID_MODE</Box>；错误响应包含结构化代码与说明，页面提供重试入口。
          </Typography>
        </Paper>

        <Paper sx={{ p: { xs: 2.2, sm: 2.6 }, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: 'rgba(255,255,255,0.92)', display: 'flex', flexDirection: 'column' }}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 750, color: qh.ink }}>实现选择</Typography>
          <Typography sx={{ mt: 0.5, fontSize: 11.8, color: qh.faint }}>用更少的依赖，把细节留在手里。</Typography>
          <Stack direction="row" spacing={0.8} useFlexGap flexWrap="wrap" sx={{ mt: 1.6 }}>
            {STACK.map((item) => (
              <Chip key={item} label={item} size="small" sx={{ bgcolor: qh.surfaceSoft, border: '1px solid', borderColor: qh.line, color: qh.inkSoft, fontWeight: 600 }} />
            ))}
          </Stack>
          <Stack spacing={1} sx={{ mt: 2 }}>
            {[
              '图表为手写 SVG，不引入图表库',
              'hash 路由承载页面状态，不引入路由库',
              '切换模式即清理上次数据，真实与演示不混用',
              '自选按模式隔离，旧演示收藏仍可读取',
              '缺失指标显示 —，不用 0 或估值替代',
              '400px 起无横向溢出，底部四导航切换页面',
            ].map((item) => (
              <Stack key={item} direction="row" spacing={1} alignItems="flex-start">
                <CheckCircleRounded sx={{ fontSize: 15, color: qh.sage, mt: 0.15 }} />
                <Typography sx={{ fontSize: 11.9, lineHeight: 1.7, color: qh.muted }}>{item}</Typography>
              </Stack>
            ))}
          </Stack>
          <Box sx={{ mt: 'auto', pt: 2 }}>
            <Button fullWidth variant="outlined" onClick={onOpenWatchlist} sx={{ justifyContent: 'space-between' }}>
              打开自选清单
              <ArrowForwardRounded sx={{ fontSize: 17 }} />
            </Button>
          </Box>
        </Paper>
      </Box>

      <Paper sx={{ p: { xs: 2.2, sm: 2.8 }, borderRadius: '12px', border: '1px solid', borderColor: qh.line, bgcolor: qh.ink, color: '#fff', display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        <BrandGlyph size={44} />
        <Box sx={{ flex: 1, minWidth: 220 }}>
          <Typography sx={{ fontSize: 14, fontWeight: 750, color: '#F3F8F2' }}>青禾行情 · QINGHE Markets</Typography>
          <Typography sx={{ fontSize: 11.6, color: 'rgba(243,248,242,0.66)', mt: 0.4, lineHeight: 1.8 }}>
            {MODE_LABEL[mode]}观察台 · {sourceName}。接口、列表、走势与自选，都是当前模式同一套数据的一次安静呈现。
          </Typography>
        </Box>
        <Button variant="outlined" onClick={onExplore} sx={{ color: '#F3F8F2', borderColor: 'rgba(243,248,242,0.34)', '&:hover': { borderColor: 'rgba(243,248,242,0.7)', bgcolor: 'rgba(255,255,255,0.06)' } }}>
          回到行情
        </Button>
      </Paper>
    </Box>
  );
}
