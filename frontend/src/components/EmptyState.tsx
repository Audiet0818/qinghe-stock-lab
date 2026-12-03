import type { ReactNode } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { qh } from '../theme';

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  compact?: boolean;
}

export function EmptyState({ icon, title, description, action, compact = false }: EmptyStateProps) {
  return (
    <Box
      sx={{
        py: compact ? 3 : 6,
        px: 2,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
        gap: 1,
      }}
    >
      <Box
        sx={{
          width: compact ? 48 : 64,
          height: compact ? 48 : 64,
          borderRadius: compact ? '12px' : '16px',
          display: 'grid',
          placeItems: 'center',
          bgcolor: qh.mist,
          color: qh.sage,
          mb: 0.6,
        }}
      >
        {icon}
      </Box>
      <Typography variant="h6" sx={{ color: qh.ink }}>
        {title}
      </Typography>
      <Typography sx={{ fontSize: 12.5, color: qh.muted, maxWidth: 300, lineHeight: 1.7 }}>{description}</Typography>
      {action && <Box sx={{ mt: 1.2 }}>{action}</Box>}
    </Box>
  );
}
