import { createContext, useContext } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  api,
  getDashboard,
  getRiskState,
  getTradingIntelligenceOverview,
  getTradingIntelligenceTradeHistory,
} from './api'
import type { Candle, MarketStateV2 } from './types'
import type { PaperOrder, PaperFill } from './paper'
import { useMarketStream } from './useMarketStream'

export const coins = ['BTC', 'ETH', 'SOL'] as const
export type Coin = (typeof coins)[number]
export const pages = ['Trade', 'Markets', 'Research', 'Quant Lab', 'Portfolio', 'Risk', 'System'] as const
export type Page = (typeof pages)[number]
export const fmt = (v?: number | string | null, digits = 2) =>
  v == null || !Number.isFinite(+v)
    ? '—'
    : Number(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
export const pct = (v?: number | string | null, digits = 2) =>
  v == null ? '—' : (+v > 0 ? '+' : '') + fmt(+v * 100, digits) + '%'
export const sign = (v?: number | string | null) => (v == null || +v === 0 ? '' : +v > 0 ? 'up' : 'down')
export const utc = (v?: string | null) => (v ? new Date(v).toISOString().slice(0, 16).replace('T', ' ') : '—')

type Stats = {
  values: number[]
  change: number | null
  momentum: number | null
  volatility: number | null
  as_of: string | null
}
type Board = {
  source: string
  assets: Record<Coin, Stats>
  correlations: Record<string, { count: number; value: number | null }>
  external: {
    status: string
    rows: { name: string; key: string; date: string; values: number[]; origin: string }[]
  }
}
type Calendar = {
  events: { event_id: string; scheduled_at: string; summary: string; event_type: string; source: string }[]
  active_risk_windows: unknown[]
}
type Level = [string, string]
type Depth = { book: { bids: Level[]; asks: Level[]; observed_at: string } | null }
type Health = { status: string; workers: Record<string, boolean>; risk_halted: boolean }
export type Simulation = { step: number; order?: PaperOrder; fills: PaperFill[] }
type Controls = {
  coin: Coin
  select: (coin: Coin) => void
  page: Page
  navigate: (page: Page) => void
  replay: boolean
  toggle: () => void
  timeframe: string
  setTimeframe: (v: string) => void
  sim: Simulation
  update: (s: Simulation) => void
}

export function useDeskData(controls: Controls) {
  const { coin, replay, timeframe, sim, page } = controls
  const step = replay ? sim.step : 0
  const symbol: MarketStateV2['symbol'] = `${coin}/USDT:USDT`
  const stream = useMarketStream(!replay && page === 'Trade', symbol, timeframe)
  const board = useQuery({
    queryKey: ['markets', replay, step],
    refetchInterval: replay ? false : 30000,
    queryFn: ({ signal }) => api<Board>(`/api/terminal/markets?replay=${replay}&step=${step}`, { signal }),
  })
  const sample = useQuery({
    queryKey: ['replay', coin, timeframe, step],
    enabled: replay && page === 'Trade',
    queryFn: ({ signal }) =>
      api<{ candles: Candle[] }>(`/api/terminal/replay?coin=${coin}&timeframe=${timeframe}&step=${step}`, {
        signal,
      }),
    staleTime: Infinity,
  })
  const depth = useQuery({
    queryKey: ['publicDepth', coin],
    enabled: !replay && page === 'Trade',
    refetchInterval: 5000,
    staleTime: 0,
    queryFn: ({ signal }) => api<Depth>('/api/terminal/depth?coin=' + coin, { signal }),
  })
  const overview = useQuery({
    queryKey: ['intel'],
    queryFn: getTradingIntelligenceOverview,
    enabled: !replay,
    refetchInterval: 15000,
  })
  const risk = useQuery({ queryKey: ['risk'], queryFn: getRiskState, enabled: !replay, refetchInterval: 10000 })
  const dashboard = useQuery({
    queryKey: ['account'],
    queryFn: getDashboard,
    enabled: !replay && ['Trade', 'Risk', 'Portfolio'].includes(page),
    refetchInterval: 30000,
  })
  const history = useQuery({
    queryKey: ['history'],
    queryFn: () => getTradingIntelligenceTradeHistory(null, 30),
    enabled: !replay && page === 'Portfolio',
  })
  const events = useQuery({
    queryKey: ['calendar'],
    queryFn: () => api<Calendar>('/api/trading-intelligence/official-events'),
    enabled: !replay && ['Research', 'Markets'].includes(page),
  })
  const health = useQuery({
    queryKey: ['workers'],
    enabled: page === 'System' && !replay,
    refetchInterval: 15000,
    queryFn: async ({ signal }) => {
      const res = await fetch('/api/readiness', { signal })
      if (!res.ok && res.status !== 503) throw Error('Worker status unavailable')
      return (await res.json()) as Health
    },
  })
  const currentWindow =
    !replay &&
    page === 'Trade' &&
    stream.marketWindow?.market.symbol === coin + '/USDT' &&
    stream.marketWindow.timeframe === timeframe
      ? stream.marketWindow
      : undefined
  const cached = useQuery({
    queryKey: ['closed-bars', coin, timeframe],
    enabled: !replay && page === 'Trade' && !currentWindow,
    refetchInterval: 30000,
    queryFn: ({ signal }) =>
      api<{ source: string; candles: Candle[] }>(
        '/api/terminal/closed-bars?coin=' + coin + '&timeframe=' + timeframe,
        { signal },
      ),
  })
  const usingCache = !replay && !currentWindow && page === 'Trade' && !!cached.data?.candles.length
  const candles = replay
    ? sample.data?.candles
    : (currentWindow?.candles ?? (usingCache ? cached.data?.candles : undefined))
  const intel = replay || overview.isError ? undefined : overview.data
  const stats = board.data?.assets[coin]
  const account = replay || dashboard.isError ? undefined : dashboard.data
  const quote = currentWindow?.market
  const price = replay ? stats?.values.at(-1) : usingCache ? candles?.at(-1)?.close : quote?.last
  const equity = 10000 + sim.fills.reduce((n, f) => n + f.pnl, 0)
  const state = intel?.market_states.find((m) => m.symbol === symbol)
  const quant = intel?.quant_predictions.find(
    (m) => m.symbol === symbol && Date.parse(m.expires_at) > overview.dataUpdatedAt,
  )
  const thesis = intel?.active_theses.find(
    (m) => m.symbol === symbol && Date.parse(m.expires_at) > overview.dataUpdatedAt,
  )
  const status = replay
    ? 'Synthetic'
    : page !== 'Trade'
      ? 'Local cache'
      : usingCache || (currentWindow?.quality?.is_cached && stream.streamState !== 'live')
        ? 'Cached'
        : stream.streamState !== 'live' && currentWindow && !stream.chartError
          ? 'REST snapshot'
          : stream.streamState
  return {
    ...controls,
    symbol,
    candles,
    price,
    quote,
    usingCache,
    stats,
    depth: replay || depth.isError ? null : depth.data?.book,
    intel,
    board,
    sample,
    account,
    history,
    events,
    risk,
    overview,
    health,
    stream,
    equity,
    state,
    quant,
    thesis,
    status,
    dashboard,
  }
}

export const Desk = createContext<ReturnType<typeof useDeskData> | null>(null)
export function useDesk() {
  const value = useContext(Desk)
  if (!value) throw Error('Missing terminal context')
  return value
}
