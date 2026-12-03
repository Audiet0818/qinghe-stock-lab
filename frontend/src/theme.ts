import { createTheme } from '@mui/material/styles';

export const qh = {
  bg: '#F5F8F2',
  surface: '#FFFFFF',
  surfaceSoft: '#F8FAF6',
  mist: '#EEF4EA',
  primary: '#2F6BE4',
  primaryDeep: '#1F52BE',
  primarySoft: '#E7EEFC',
  sage: '#4E8F70',
  sageDeep: '#356B52',
  sageSoft: '#E4F0E7',
  ink: '#1B2A22',
  inkSoft: '#43544A',
  muted: '#74847A',
  faint: '#9AA79E',
  line: '#E7EDE3',
  lineStrong: '#D9E2D5',
  up: '#C7485A',
  upSoft: '#FBE9EC',
  down: '#2E8A62',
  downSoft: '#E5F3EB',
  amber: '#A9762A',
  white: '#FFFFFF',
};

export const fontStack =
  '"Inter", "Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif';
export const monoStack =
  '"SFMono-Regular", "JetBrains Mono", "Cascadia Mono", Consolas, monospace';

export const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: qh.primary, light: '#6B93EE', dark: qh.primaryDeep, contrastText: '#FFFFFF' },
    secondary: { main: qh.sage, light: '#7FB497', dark: qh.sageDeep, contrastText: '#FFFFFF' },
    background: { default: qh.bg, paper: qh.surface },
    text: { primary: qh.ink, secondary: qh.muted },
    divider: qh.line,
    success: { main: qh.down },
    error: { main: qh.up },
    warning: { main: qh.amber },
    info: { main: qh.primary },
  },
  // sx 中的数字 borderRadius 会乘以 shape 半径，组件内统一写显式 px 字符串。
  shape: { borderRadius: 8 },
  typography: {
    fontFamily: fontStack,
    h1: { fontSize: 'clamp(28px, 3.2vw, 36px)', fontWeight: 700, letterSpacing: '-0.025em', lineHeight: 1.18 },
    h2: { fontSize: 'clamp(24px, 2.6vw, 30px)', fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.25 },
    h3: { fontSize: 22, fontWeight: 650, letterSpacing: '-0.015em' },
    h4: { fontSize: 19, fontWeight: 650 },
    h5: { fontSize: 17, fontWeight: 650 },
    h6: { fontSize: 15, fontWeight: 650 },
    subtitle1: { fontSize: 15, fontWeight: 600 },
    subtitle2: { fontSize: 13, fontWeight: 600, letterSpacing: '0.01em' },
    body1: { fontSize: 15, lineHeight: 1.7 },
    body2: { fontSize: 13.5, lineHeight: 1.65 },
    caption: { fontSize: 12, lineHeight: 1.5 },
    overline: { fontSize: 11.5, fontWeight: 700, letterSpacing: '0.14em', lineHeight: 1.6 },
    button: { fontSize: 14, fontWeight: 600, textTransform: 'none', letterSpacing: 0 },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        body: {
          WebkitFontSmoothing: 'antialiased',
          MozOsxFontSmoothing: 'grayscale',
          textRendering: 'optimizeLegibility',
        },
        '::selection': { background: 'rgba(47, 107, 228, 0.18)' },
        ':focus-visible': { outline: '2px solid ' + qh.primary, outlineOffset: 2 },
        '*': { scrollbarWidth: 'thin', scrollbarColor: qh.lineStrong + ' transparent' },
        '*::-webkit-scrollbar': { width: 8, height: 8 },
        '*::-webkit-scrollbar-thumb': { background: qh.lineStrong, borderRadius: '99px' },
        '*::-webkit-scrollbar-track': { background: 'transparent' },
      },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: { borderRadius: '8px', textTransform: 'none', fontWeight: 600, paddingInline: 20, minHeight: 42 },
        containedPrimary: { boxShadow: '0 8px 18px -10px rgba(47,107,228,0.65)' },
        sizeSmall: { minHeight: 34, paddingInline: 14, fontSize: 13 },
      },
    },
    MuiIconButton: {
      styleOverrides: { root: { borderRadius: '8px' } },
    },
    MuiChip: {
      styleOverrides: {
        root: { borderRadius: '6px', fontWeight: 500, fontSize: 12.5 },
        sizeSmall: { height: 26 },
      },
    },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: { root: { backgroundImage: 'none' } },
    },
    MuiTooltip: {
      styleOverrides: {
        tooltip: {
          backgroundColor: qh.ink,
          fontSize: 12,
          padding: '8px 12px',
          borderRadius: '8px',
          fontWeight: 500,
        },
        arrow: { color: qh.ink },
      },
    },
    MuiSkeleton: {
      defaultProps: { animation: 'wave' },
      styleOverrides: { root: { borderRadius: '8px', backgroundColor: 'rgba(78,143,112,0.10)' } },
    },
    MuiLinearProgress: {
      styleOverrides: { root: { height: 3, borderRadius: '999px', backgroundColor: 'rgba(47,107,228,0.10)' } },
    },
    MuiListItemButton: {
      styleOverrides: { root: { borderRadius: '8px' } },
    },
    MuiAlert: {
      styleOverrides: { root: { borderRadius: '8px', fontSize: 13.5 } },
    },
    MuiSnackbarContent: {
      styleOverrides: { root: { borderRadius: '8px', backgroundColor: qh.ink, fontSize: 13.5 } },
    },
  },
});