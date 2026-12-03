import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { qh } from '../theme';

export function BrandGlyph({ size = 42 }: { size?: number }) {
  return (
    <Box
      aria-hidden
      sx={{
        width: size,
        height: size,
        flex: '0 0 auto',
        borderRadius: Math.round(size * 0.28) + 'px',
        background: 'linear-gradient(145deg, #61A283 0%, #3F7F66 46%, #2F6BE4 135%)',
        display: 'grid',
        placeItems: 'center',
        boxShadow: '0 10px 20px -12px rgba(47, 107, 228, 0.65), inset 0 1px 0 rgba(255,255,255,0.35)',
      }}
    >
      <svg width={size * 0.58} height={size * 0.58} viewBox="0 0 24 24" fill="none">
        <path d="M12 20c0-6.6 2.4-10.5 7.2-12.1-.5 6.3-2.9 10.2-7.2 12.1Z" fill="#fff" fillOpacity="0.96" />
        <path d="M12 20C6.9 18.6 4.2 14.5 4.2 7.1c5.5 1.2 7.8 5.1 7.8 12.9Z" fill="#fff" fillOpacity="0.6" />
        <path d="M12 20v-5.6" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" opacity="0.72" />
      </svg>
    </Box>
  );
}

export function BrandLockup({ compact = false }: { compact?: boolean }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.35, minWidth: 0 }}>
      <BrandGlyph size={compact ? 34 : 42} />
      <Box sx={{ minWidth: 0 }}>
        <Typography
          component="div"
          sx={{ fontSize: compact ? 15 : 17, fontWeight: 800, letterSpacing: '0.02em', color: qh.ink, lineHeight: 1.25 }}
        >
          青禾行情
        </Typography>
        <Typography
          component="div"
          sx={{
            fontSize: compact ? 8 : 9,
            fontWeight: 600,
            letterSpacing: '0.24em',
            color: qh.sage,
            lineHeight: 1.5,
            whiteSpace: 'nowrap',
          }}
        >
          QINGHE MARKETS
        </Typography>
      </Box>
    </Box>
  );
}
