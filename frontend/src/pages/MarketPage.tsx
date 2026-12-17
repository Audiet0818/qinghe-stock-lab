import { useEffect, useMemo, useState } from 'react';
import Box from '@mui/material/Box';
import { PageHeader, SourceChip } from '../components/PageHeader';
import { SearchPanel } from '../components/SearchPanel';
import { StockHero } from '../components/StockHero';
import { StockList } from '../components/StockList';
import { MarketPulse } from '../components/MarketPulse';
import { WatchlistCard } from '../components/WatchlistCard';
import { StockIntelPanel } from '../components/StockIntelPanel';
import { QuantBoard } from '../components/quant/QuantBoard';
import { fetchStocks } from '../api';
import { useCatalog } from '../hooks/useCatalog';
import { useStockDetail } from '../hooks/useStockDetail';
import { sourceLabel } from '../format';
import type { Mode, RangeKey, StockSummary, StocksResponse } from '../types';

interface MarketPageProps {
  selectedSymbol: string;
  range: RangeKey;
  onRangeChange: (range: RangeKey) => void;
  onSelectStock: (symbol: string) => void;
  watchSymbols: string[];
  isWatched: (symbol: string) => boolean;
  onToggleWatch: (stock: StockSummary) => void;
  onOpenWatchlist: () => void;
  onOpenIntel: (query: string) => void;
  mode: Mode;
}

const EXAMPLE_SYMBOLS = ['600519', '300750', 'AAPL', '00700'];
const LIVE_EXAMPLE_SYMBOLS = ['600519', '300750'];

export function MarketPage({
  selectedSymbol,
  range,
  onRangeChange,
  onSelectStock,
  watchSymbols,
  isWatched,
  onToggleWatch,
  onOpenWatchlist,
  onOpenIntel,
  mode,
}: MarketPageProps) {
  const catalog = useCatalog(mode);
  const effectiveSymbol = mode === 'live' && !/^\d{6}$/.test(selectedSymbol) ? '600519' : selectedSymbol;
  const detail = useStockDetail(effectiveSymbol, range, mode);
  const [queryInput, setQueryInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [searchData, setSearchData] = useState<StocksResponse | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<Error | null>(null);
  const [searchTick, setSearchTick] = useState(0);

  useEffect(() => {
    setQueryInput('');
    setActiveQuery('');
    setSearchData(null);
    setSearchError(null);
    setSearchLoading(false);
  }, [mode]);

  useEffect(() => {
    if (!activeQuery) {
      setSearchData(null);
      setSearchError(null);
      setSearchLoading(false);
      return;
    }
    const controller = new AbortController();
    setSearchData(null);
    setSearchLoading(true);
    setSearchError(null);
    fetchStocks(activeQuery, mode, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setSearchData(response);
        if (response.items.length === 1) onSelectStock(response.items[0].symbol);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        setSearchError(reason instanceof Error ? reason : new Error('搜索失败'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setSearchLoading(false);
      });
    return () => controller.abort();
  }, [activeQuery, searchTick, onSelectStock, mode]);

  const submitSearch = () => {
    const next = queryInput.trim();
    if (next === activeQuery) {
      if (next) setSearchTick((value) => value + 1);
      return;
    }
    setActiveQuery(next);
  };

  const clearSearch = () => {
    setQueryInput('');
    setActiveQuery('');
    setSearchData(null);
    setSearchError(null);
  };

  const runExample = (symbol: string) => {
    setQueryInput(symbol);
    if (activeQuery === symbol) setSearchTick((value) => value + 1);
    else setActiveQuery(symbol);
    handleSelect(symbol);
  };

  const handleSelect = (symbol: string) => {
    onSelectStock(symbol);
    window.setTimeout(() => {
      document.getElementById('stock-hero')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  };

  const examples = useMemo(() => {
    if (!catalog.data) return [];
    const preferred = mode === 'live' ? LIVE_EXAMPLE_SYMBOLS : EXAMPLE_SYMBOLS;
    const ordered = preferred
      .map((symbol) => catalog.data?.items.find((item) => item.symbol === symbol))
      .filter((item): item is StockSummary => Boolean(item));
    return ordered.length ? ordered : catalog.data.items.slice(0, 4);
  }, [catalog.data, mode]);

  const listItems = activeQuery ? searchData?.items ?? [] : catalog.data?.items ?? [];
  const listTotal = activeQuery ? searchData?.total ?? catalog.data?.total ?? 0 : catalog.data?.total ?? 0;
  const listLoading = activeQuery ? searchLoading : catalog.loading;
  const listError = activeQuery ? searchError : catalog.error;
  const asOf = detail.data?.asOf ?? catalog.data?.asOf ?? null;
  const source = detail.data?.dataSource ?? catalog.data?.dataSource ?? null;
  const cache = detail.data?.metadata?.cache ?? catalog.data?.metadata?.cache;
  const sourceName = sourceLabel(source, mode);

  return (
    <Box className="qh-page">
      <PageHeader
        code="MARKET"
        title="行情概览"
        subtitle={
          mode === 'live'
            ? `由${sourceName}采集的 A 股真实行情，安静地看清走势与指标。`
            : '演示样本里，安静地看清一支股票的走势与指标。'
        }
        asOf={asOf}
        source={source}
        cache={cache}
        mode={mode}
        actions={
          <Box sx={{ display: { xs: 'none', sm: 'block' } }}>
            <SourceChip asOf={asOf} source={source} cache={cache} mode={mode} />
          </Box>
        }
      />

      <SearchPanel
        value={queryInput}
        onChange={setQueryInput}
        onSubmit={submitSearch}
        onClear={clearSearch}
        onExample={runExample}
        examples={examples}
        total={catalog.data?.total ?? 0}
        activeQuery={activeQuery}
        loading={searchLoading}
        mode={mode}
      />

      <Box id="stock-hero">
        <StockHero
          data={detail.data}
          loading={detail.loading}
          error={detail.error}
          onRetry={detail.reload}
          range={range}
          onRangeChange={onRangeChange}
          watched={isWatched(effectiveSymbol)}
          onToggleWatch={() => {
            if (detail.data) onToggleWatch(detail.data.stock);
          }}
          mode={mode}
          cache={detail.data?.metadata?.cache ?? cache}
          showPriceChart={mode !== 'live'}
        />
      </Box>

      {mode === 'live' && (
        <QuantBoard symbol={effectiveSymbol} range={range} onRangeChange={onRangeChange} />
      )}

      {mode === 'live' && (
        <StockIntelPanel
          symbol={effectiveSymbol}
          stockName={detail.data?.stock.name}
          onOpenAll={onOpenIntel}
        />
      )}

      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'minmax(0,1.6fr) minmax(0,1fr)' },
          gap: 2,
          mt: 2,
          alignItems: 'start',
        }}
      >
        <StockList
          items={listItems}
          total={listTotal}
          loading={listLoading}
          error={listError}
          onRetry={activeQuery ? () => setSearchTick((value) => value + 1) : catalog.reload}
          onSelect={handleSelect}
          onToggleWatch={onToggleWatch}
          isWatched={isWatched}
          selectedSymbol={effectiveSymbol}
          query={activeQuery}
          onClearQuery={clearSearch}
          mode={mode}
        />
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', sm: '1fr 1fr', lg: 'minmax(0,1fr)' }, gap: 2 }}>
          <MarketPulse
            items={catalog.data?.items ?? []}
            total={catalog.data?.total ?? 0}
            loading={catalog.loading}
            watchCount={watchSymbols.length}
            onOpenWatchlist={onOpenWatchlist}
            mode={mode}
          />
          <WatchlistCard
            symbols={watchSymbols}
            items={catalog.data?.items ?? []}
            loading={catalog.loading}
            onOpen={onOpenWatchlist}
            onSelect={handleSelect}
            onBrowse={() => {
              document.getElementById('stock-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            mode={mode}
          />
        </Box>
      </Box>
    </Box>
  );
}
