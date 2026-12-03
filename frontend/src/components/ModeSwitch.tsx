import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import { qh } from '../theme';
import { MODE_LABEL, MODE_SHORT, MODES } from '../types';
import type { Mode } from '../types';

interface ModeSwitchProps {
  mode: Mode;
  onChange: (mode: Mode) => void;
  compact?: boolean;
  fullWidth?: boolean;
}

export function ModeSwitch({ mode, onChange, compact = false, fullWidth = false }: ModeSwitchProps) {
  return (
    <ToggleButtonGroup
      exclusive
      size="small"
      value={mode}
      aria-label="数据模式切换"
      onChange={(_, next: Mode | null) => {
        if (next) onChange(next);
      }}
      sx={{
        bgcolor: qh.mist,
        p: 0.4,
        gap: 0.4,
        borderRadius: '8px',
        width: fullWidth ? '100%' : undefined,
        '& .MuiToggleButton-root': {
          border: 0,
          borderRadius: '6px !important',
          px: compact ? 1.1 : 1.4,
          py: compact ? 0.4 : 0.55,
          flex: fullWidth ? 1 : '0 0 auto',
          fontSize: compact ? 10.8 : 11.5,
          fontWeight: 700,
          lineHeight: 1.25,
          whiteSpace: 'nowrap',
          color: qh.muted,
        },
        '& .MuiToggleButton-root.Mui-selected': {
          bgcolor: '#FFFFFF',
          color: qh.primaryDeep,
          boxShadow: '0 6px 12px -10px rgba(27,42,34,0.55)',
          '&:hover': { bgcolor: '#FFFFFF' },
        },
      }}
    >
      {MODES.map((item) => (
        <ToggleButton key={item} value={item} aria-label={MODE_LABEL[item]}>
          {compact ? MODE_SHORT[item] : MODE_LABEL[item]}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}
