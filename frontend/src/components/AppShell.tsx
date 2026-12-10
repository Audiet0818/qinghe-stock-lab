import type { ReactNode } from 'react';
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import ButtonBase from '@mui/material/ButtonBase';
import Paper from '@mui/material/Paper';
import Chip from '@mui/material/Chip';
import ShowChartRounded from '@mui/icons-material/ShowChartRounded';
import StarOutlineRounded from '@mui/icons-material/StarOutlineRounded';
import ArticleRounded from '@mui/icons-material/ArticleRounded';
import StorageRounded from '@mui/icons-material/StorageRounded';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import { ModeSwitch } from './ModeSwitch';
import { BrandLockup } from './BrandMark';
import { formatAsOf, sourceLabel } from '../format';
import { qh } from '../theme';
import type { PageKey, Route } from '../hooks/useHashRoute';
import { MODE_LABEL } from '../types';
import type { CacheState, Mode } from '../types';

export type ApiState = 'checking' | 'ok' | 'error';

interface NavItem {
  key: PageKey;
  label: string;
  icon: typeof ShowChartRounded;
}

const NAV: NavItem[] = [
  { key: 'market', label: '行情概览', icon: ShowChartRounded },
  { key: 'watchlist', label: '自选清单', icon: StarOutlineRounded },
  { key: 'intel', label: '场外情报', icon: ArticleRounded },
  { key: 'data', label: '数据中心', icon: StorageRounded },
  { key: 'about', label: '关于项目', icon: InfoOutlined },
];

interface AppShellProps {
  route: Route;
  navigate: (route: Route) => void;
  watchCount: number;
  asOf?: string | null;
  apiState: ApiState;
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  source?: string | null;
  cache?: CacheState;
  children: ReactNode;
}

export function AppShell({
  route,
  navigate,
  watchCount,
  asOf,
  apiState,
  mode,
  onModeChange,
  source,
  cache,
  children,
}: AppShellProps) {
  const statusLabel = apiState === 'ok' ? '接口已连接' : apiState === 'error' ? '接口未连接' : '接口连接中';
  const statusColor = apiState === 'ok' ? qh.down : apiState === 'error' ? qh.up : qh.amber;
  const sourceName = sourceLabel(source, mode);
  const timeLabel = asOf ? `截至 ${formatAsOf(asOf)}` : '行情时间未标注';

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: qh.bg, position: 'relative' }}>
      <a href="#main-content" className="qh-skip">
        跳到主要内容
      </a>
      <Box
        aria-hidden
        sx={{
          position: 'fixed',
          inset: 0,
          pointerEvents: 'none',
          zIndex: 0,
          background:
            'radial-gradient(620px 460px at 94% -6%, rgba(47,107,228,0.075), transparent 70%),' +
            'radial-gradient(640px 520px at -4% 4%, rgba(78,143,112,0.10), transparent 72%)',
        }}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: '252px minmax(0,1fr)' }, minHeight: '100vh' }}>
        <Box
          component="aside"
          sx={{
            display: { xs: 'none', md: 'flex' },
            flexDirection: 'column',
            position: 'sticky',
            top: 0,
            height: '100vh',
            px: 2.1,
            py: 3,
            borderRight: '1px solid',
            borderColor: 'divider',
            bgcolor: 'rgba(250, 252, 247, 0.72)',
            backdropFilter: 'blur(14px)',
            overflowY: 'auto',
            zIndex: 3,
          }}
        >
          <Box sx={{ px: 1 }} onClick={() => navigate({ page: 'market' })} role="presentation" style={{ cursor: 'pointer' }}>
            <BrandLockup />
          </Box>

          <Typography variant="overline" sx={{ color: qh.faint, px: 1.5, mt: 4.4, mb: 1.1, fontSize: 10 }}>
            导航
          </Typography>
          <Stack spacing={0.5}>
            {NAV.map((item) => {
              const active = route.page === item.key;
              const Icon = item.icon;
              return (
                <ButtonBase
                  key={item.key}
                  onClick={() => navigate({ page: item.key })}
                  aria-current={active ? 'page' : undefined}
                  sx={{
                    width: '100%',
                    justifyContent: 'flex-start',
                    gap: 1.3,
                    px: 1.4,
                    py: 1.05,
                    borderRadius: '8px',
                    color: active ? qh.primaryDeep : qh.inkSoft,
                    bgcolor: active ? qh.primarySoft : 'transparent',
                    transition: 'background-color .18s ease, color .18s ease',
                    '&:hover': { bgcolor: active ? qh.primarySoft : 'rgba(78,143,112,0.08)' },
                  }}
                >
                  <Icon sx={{ fontSize: 20, color: active ? qh.primary : qh.muted }} />
                  <Box component="span" sx={{ flex: 1, textAlign: 'left', fontSize: 13.5, fontWeight: active ? 700 : 550 }}>
                    {item.label}
                  </Box>
                  {item.key === 'watchlist' && watchCount > 0 && (
                    <Box
                      component="span"
                      sx={{
                        minWidth: 20,
                        height: 20,
                        px: 0.6,
                        borderRadius: '6px',
                        bgcolor: active ? 'rgba(47,107,228,0.14)' : qh.sageSoft,
                        color: active ? qh.primaryDeep : qh.sageDeep,
                        display: 'grid',
                        placeItems: 'center',
                        fontSize: 11,
                        fontWeight: 700,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {watchCount}
                    </Box>
                  )}
                </ButtonBase>
              );
            })}
          </Stack>

          <Box sx={{ mt: 3.4, px: 0.5 }}>
            <Typography variant="overline" sx={{ color: qh.faint, px: 1, mb: 0.8, fontSize: 10 }}>
              数据模式
            </Typography>
            <ModeSwitch mode={mode} onChange={onModeChange} fullWidth />
            <Typography sx={{ fontSize: 10.2, color: qh.faint, mt: 0.8, px: 0.6, lineHeight: 1.6 }}>
              真实行情默认，选择保存在本机。
            </Typography>
          </Box>

          <Box sx={{ mt: 'auto', pt: 3 }}>
            <Paper variant="outlined" sx={{ p: 1.7, borderRadius: '12px', bgcolor: 'rgba(255,255,255,0.72)', borderColor: qh.line }}>
              <Stack direction="row" spacing={0.8} alignItems="center">
                <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: statusColor }} />
                <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: qh.inkSoft }}>{statusLabel}</Typography>
              </Stack>
              <Typography sx={{ fontSize: 10.5, color: qh.faint, mt: 1.4, letterSpacing: '0.06em' }}>数据来源</Typography>
              <Typography sx={{ fontSize: 12.5, fontWeight: 650, color: qh.ink, mt: 0.2 }}>{sourceName}</Typography>
              <Stack direction="row" spacing={0.6} useFlexGap flexWrap="wrap" sx={{ mt: 0.7 }}>
                <Chip
                  label={MODE_LABEL[mode]}
                  size="small"
                  sx={{ height: 20, bgcolor: qh.mist, color: qh.sageDeep, fontSize: 10, fontWeight: 700, '& .MuiChip-label': { px: 0.8 } }}
                />
                {cache === 'stale' && (
                  <Chip
                    label="缓存数据"
                    size="small"
                    sx={{ height: 20, bgcolor: 'rgba(169,118,42,0.12)', color: qh.amber, fontSize: 10, fontWeight: 700, '& .MuiChip-label': { px: 0.8 } }}
                  />
                )}
              </Stack>
              <Typography sx={{ fontSize: 10.5, color: qh.faint, mt: 0.6, fontVariantNumeric: 'tabular-nums' }}>
                {timeLabel}
              </Typography>
            </Paper>
            <Typography sx={{ fontSize: 10, color: qh.faint, letterSpacing: '0.16em', mt: 2, px: 1 }}>
              QINGHE · V1.1
            </Typography>
          </Box>
        </Box>

        <Box sx={{ minWidth: 0, position: 'relative', zIndex: 1 }}>
          <Box
            sx={{
              display: { xs: 'flex', md: 'none' },
              position: 'sticky',
              top: 0,
              zIndex: 10,
              px: 2,
              py: 1.1,
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 1,
              bgcolor: 'rgba(245,248,242,0.9)',
              backdropFilter: 'blur(14px)',
              borderBottom: '1px solid',
              borderColor: 'divider',
            }}
          >
            <BrandLockup compact />
            <ModeSwitch mode={mode} onChange={onModeChange} compact />
          </Box>

          <Box
            component="main"
            id="main-content"
            sx={{
              maxWidth: 1180,
              mx: 'auto',
              px: { xs: 2, sm: 3.2, lg: 4.2 },
              pt: { xs: 2.4, md: 3.8 },
              pb: { xs: 'calc(92px + env(safe-area-inset-bottom))', md: 5 },
            }}
          >
            {children}
            <Box
              component="footer"
              sx={{ mt: { xs: 5, md: 7 }, pt: 2.5, borderTop: '1px solid', borderColor: 'divider', display: 'flex', flexWrap: 'wrap', gap: 1.5, justifyContent: 'space-between' }}
            >
              <Typography sx={{ fontSize: 11.5, color: qh.faint }}>
                青禾行情 · QINGHE MARKETS — {MODE_LABEL[mode]} · {sourceName}
              </Typography>
              <Typography sx={{ fontSize: 11.5, color: qh.faint, fontVariantNumeric: 'tabular-nums' }}>{timeLabel}</Typography>
            </Box>
          </Box>
        </Box>
      </Box>

      <Paper
        elevation={0}
        sx={{
          display: { xs: 'block', md: 'none' },
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 20,
          borderRadius: 0,
          borderTop: '1px solid',
          borderColor: 'divider',
          bgcolor: 'rgba(255,255,255,0.94)',
          backdropFilter: 'blur(16px)',
          pb: 'env(safe-area-inset-bottom)',
        }}
      >
        <Stack direction="row" sx={{ maxWidth: 520, mx: 'auto' }}>
          {NAV.map((item) => {
            const active = route.page === item.key;
            const Icon = item.icon;
            return (
              <ButtonBase
                key={item.key}
                onClick={() => navigate({ page: item.key })}
                aria-current={active ? 'page' : undefined}
                sx={{
                  flex: 1,
                  minWidth: 0,
                  py: 0.7,
                  px: 0.2,
                  flexDirection: 'column',
                  gap: 0.25,
                  color: active ? qh.primaryDeep : qh.muted,
                }}
              >
                <Box
                  sx={{
                    px: 1.1,
                    py: 0.4,
                    borderRadius: '8px',
                    bgcolor: active ? qh.primarySoft : 'transparent',
                    display: 'grid',
                    placeItems: 'center',
                    transition: 'background-color .18s ease',
                    position: 'relative',
                  }}
                >
                  <Icon sx={{ fontSize: 20 }} />
                  {item.key === 'watchlist' && watchCount > 0 && (
                    <Box
                      sx={{
                        position: 'absolute',
                        top: 0,
                        right: 2,
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        bgcolor: qh.up,
                        border: '1.5px solid #fff',
                      }}
                    />
                  )}
                </Box>
                <Typography component="span" noWrap sx={{ fontSize: 9.5, lineHeight: 1.35, fontWeight: active ? 700 : 550, maxWidth: '100%' }}>
                  {item.label}
                </Typography>
              </ButtonBase>
            );
          })}
        </Stack>
      </Paper>
    </Box>
  );
}
