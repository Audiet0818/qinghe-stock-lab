import { useCallback, useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Snackbar from '@mui/material/Snackbar';
import { AppShell, type ApiState } from './components/AppShell';
import { useHashRoute, type Route } from './hooks/useHashRoute';
import { useWatchlist } from './hooks/useWatchlist';
import { useDataMode } from './hooks/useDataMode';
import { fetchHealth } from './api';
import { MarketPage } from './pages/MarketPage';
import { WatchlistPage } from './pages/WatchlistPage';
import { DataPage } from './pages/DataPage';
import { IntelPage } from './pages/IntelPage';
import { AboutPage } from './pages/AboutPage';
import { MODE_LABEL } from './types';
import type { CacheState, Mode, RangeKey, StockSummary } from './types';

const TITLES: Record<string, string> = {
  market: '行情概览',
  watchlist: '自选清单',
  intel: '场外情报',
  data: '数据中心',
  about: '关于项目',
};

export default function App() {
  const { route, navigate } = useHashRoute();
  const { mode, setMode } = useDataMode();
  const watchlist = useWatchlist(mode);
  const [range, setRange] = useState<RangeKey>('1M');
  const [apiState, setApiState] = useState<ApiState>('checking');
  const [asOf, setAsOf] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [cache, setCache] = useState<CacheState | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    setApiState('checking');
    setAsOf(null);
    setSource(null);
    setCache(undefined);
    const check = async () => {
      try {
        const health = await fetchHealth(mode);
        if (!alive) return;
        setApiState('ok');
        setAsOf(health.asOf ?? null);
        setSource(health.dataSource ?? null);
        setCache(health.metadata?.cache);
      } catch {
        if (!alive) return;
        setApiState('error');
      }
    };
    void check();
    timer = window.setInterval(check, 30000);
    return () => {
      alive = false;
      if (timer) window.clearInterval(timer);
    };
  }, [mode]);

  useEffect(() => {
    document.title = (TITLES[route.page] ?? '行情概览') + ' · 青禾行情';
  }, [route.page]);

  useEffect(() => {
    if (mode === 'live' && route.symbol && !/^\d{6}$/.test(route.symbol)) {
      navigate({ page: 'market' });
    }
  }, [mode, route.symbol, navigate]);

  const goMarket = useCallback(
    (symbol?: string) => {
      navigate({ page: 'market', symbol });
    },
    [navigate],
  );

  const handleSelect = useCallback(
    (symbol: string) => {
      navigate({ page: 'market', symbol });
    },
    [navigate],
  );

  const handleModeChange = useCallback(
    (next: Mode) => {
      if (next === mode) return;
      setMode(next);
      setToast('已切换到' + MODE_LABEL[next] + '，当前模式的收藏与数据独立保留');
    },
    [mode, setMode],
  );

  const handleToggleWatch = useCallback(
    (stock: StockSummary) => {
      const added = watchlist.toggle(stock.symbol);
      setToast(added ? '已将 ' + stock.name + ' 加入自选' : '已将 ' + stock.name + ' 移出自选');
    },
    [watchlist],
  );

  const currentSymbol = route.symbol ?? '600519';

  return (
    <>
      <AppShell
        route={route}
        navigate={(next: Route) => navigate(next)}
        watchCount={watchlist.symbols.length}
        asOf={asOf}
        apiState={apiState}
        mode={mode}
        onModeChange={handleModeChange}
        source={source}
        cache={cache}
      >
        {route.page === 'market' && (
          <MarketPage
            selectedSymbol={currentSymbol}
            range={range}
            onRangeChange={setRange}
            onSelectStock={handleSelect}
            watchSymbols={watchlist.symbols}
            isWatched={watchlist.isWatched}
            onToggleWatch={handleToggleWatch}
            onOpenWatchlist={() => navigate({ page: 'watchlist' })}
            onOpenIntel={(query) => navigate({ page: 'intel', query })}
            mode={mode}
          />
        )}
        {route.page === 'watchlist' && (
          <WatchlistPage
            symbols={watchlist.symbols}
            onSelect={handleSelect}
            onToggleWatch={handleToggleWatch}
            onExplore={() => goMarket('600519')}
            mode={mode}
          />
        )}
        {route.page === 'intel' && (
          <IntelPage
            query={route.query}
            watchSymbols={watchlist.symbols}
            onQueryChange={(next) => navigate({ page: 'intel', query: next })}
          />
        )}
        {route.page === 'data' && <DataPage />}
        {route.page === 'about' && (
          <AboutPage
            watchCount={watchlist.symbols.length}
            onExplore={() => goMarket('600519')}
            onOpenWatchlist={() => navigate({ page: 'watchlist' })}
            mode={mode}
            source={source}
            asOf={asOf}
          />
        )}
      </AppShell>
      <Snackbar
        open={Boolean(toast)}
        autoHideDuration={2400}
        onClose={(_, reason) => {
          if (reason !== 'clickaway') setToast(null);
        }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        sx={{ bottom: { xs: 96, sm: 28 } }}
      >
        <Alert severity="success" variant="filled" onClose={() => setToast(null)} sx={{ borderRadius: '10px', bgcolor: '#2F4A3B', fontSize: 12.5 }}>
          {toast}
        </Alert>
      </Snackbar>
    </>
  );
}
