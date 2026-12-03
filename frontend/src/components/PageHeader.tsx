import type { ReactNode } from 'react';
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import CalendarMonthOutlined from '@mui/icons-material/CalendarMonthOutlined';
import { formatAsOf, sourceLabel } from '../format';
import { qh } from '../theme';
import type { CacheState, Mode } from '../types';

interface PageHeaderProps {
  code: string;
  title: string;
  subtitle: string;
  asOf?: string | null;
  source?: string | null;
  cache?: CacheState;
  mode?: Mode;
  actions?: ReactNode;
}

interface SourceChipProps {
  asOf?: string | null;
  source?: string | null;
  cache?: CacheState;
  mode?: Mode;
}

export function SourceChip({ asOf, source, cache, mode }: SourceChipProps) {
  return (
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
      <Box
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.75,
          px: 1.4,
          py: 0.7,
          borderRadius: '6px',
          border: '1px solid',
          borderColor: qh.line,
          bgcolor: 'rgba(255,255,255,0.82)',
          color: qh.inkSoft,
        }}
      >
        <CalendarMonthOutlined sx={{ fontSize: 15, color: qh.sage }} />
        <Typography component="span" sx={{ fontSize: 12.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
          {asOf ? `截至 ${formatAsOf(asOf)}` : '行情时间未标注'}
        </Typography>
      </Box>
      <Box
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.75,
          px: 1.4,
          py: 0.7,
          borderRadius: '6px',
          bgcolor: qh.sageSoft,
          color: qh.sageDeep,
        }}
      >
        <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: qh.sage }} />
        <Typography component="span" sx={{ fontSize: 12.5, fontWeight: 600 }}>
          {sourceLabel(source, mode)}
        </Typography>
      </Box>
      {cache === 'stale' && (
        <Box
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0.75,
            px: 1.4,
            py: 0.7,
            borderRadius: '6px',
            bgcolor: 'rgba(169,118,42,0.12)',
            color: qh.amber,
          }}
        >
          <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: qh.amber }} />
          <Typography component="span" sx={{ fontSize: 12.5, fontWeight: 600 }}>
            缓存数据
          </Typography>
        </Box>
      )}
    </Stack>
  );
}

export function PageHeader({ code, title, subtitle, asOf, source, cache, mode, actions }: PageHeaderProps) {
  return (
    <Box sx={{ mb: { xs: 2.4, md: 3.2 }, display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 2, alignItems: { sm: 'flex-end' }, justifyContent: 'space-between' }}>
      <Box sx={{ minWidth: 0 }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.7 }}>
          <Typography variant="overline" sx={{ color: qh.sage, fontSize: 10.5 }}>
            QINGHE / {code}
          </Typography>
          <Box sx={{ width: 26, height: 1, bgcolor: qh.lineStrong }} />
        </Stack>
        <Typography variant="h1" sx={{ color: qh.ink }}>
          {title}
        </Typography>
        <Typography variant="body2" sx={{ color: qh.muted, mt: 0.6, maxWidth: 560 }}>
          {subtitle}
        </Typography>
      </Box>
      <Box sx={{ flex: '0 0 auto' }}>{actions ?? <SourceChip asOf={asOf} source={source} cache={cache} mode={mode} />}</Box>
    </Box>
  );
}
