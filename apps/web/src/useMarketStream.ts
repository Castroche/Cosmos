import { useEffect, useRef, useState } from 'react'
import { getMarketWindow, openMarketStream } from './api'
import type { MarketStreamEvent, MarketWindow } from './types'

const CHART_CANDLE_LIMIT = 300

export function useMarketStream(active: boolean, selected: string, timeframe: string) {
  const lastMarketEventAt = useRef(0)
  const [marketWindow, setMarketWindow] = useState<MarketWindow | null>(null)
  const [chartBusy, setChartBusy] = useState(false)
  const [chartError, setChartError] = useState<string | null>(null)
  const [streamState, setStreamState] = useState<'connecting' | 'live' | 'stale' | 'offline'>('connecting')
  useEffect(() => {
    if (!active) return
    let stopped = false
    let socket: WebSocket | null = null
    let reconnectTimer: number | undefined
    let reconnectDelay = 1_000
    let frame: number | undefined
    let pendingMarket: MarketStreamEvent | null = null
    let windowInFlight = false
    let lastPoll = 0
    const marketSymbol = selected.replace(':USDT', '')
    const sessionStartedAt = Date.now()

    const loadWindow = async (showBusy: boolean) => {
      if (windowInFlight) return
      windowInFlight = true
      const requestedAt = Date.now()
      lastPoll = requestedAt
      if (showBusy) setChartBusy(true)
      try {
        const result = await getMarketWindow(marketSymbol, timeframe, CHART_CANDLE_LIMIT)
        if (!stopped) {
          setMarketWindow((current) => {
            if (
              !current ||
              current.market.symbol !== marketSymbol ||
              current.timeframe !== timeframe ||
              lastMarketEventAt.current <= requestedAt
            )
              return result
            // REST repairs history; quotes received while it was in flight own the live tail.
            const tailStart = Date.parse(result.candles.at(-1)?.timestamp ?? '')
            const merged = new Map(result.candles.map((candle) => [candle.timestamp, candle]))
            for (const candle of current.candles) {
              if (!Number.isFinite(tailStart) || Date.parse(candle.timestamp) >= tailStart)
                merged.set(candle.timestamp, candle)
            }
            return {
              ...result,
              market:
                Date.parse(current.market.timestamp) >= Date.parse(result.market.timestamp)
                  ? current.market
                  : result.market,
              candles: [...merged.values()]
                .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
                .slice(-CHART_CANDLE_LIMIT),
            }
          })
          setChartError(null)
        }
      } catch (reason) {
        if (!stopped) {
          setChartError(reason instanceof Error ? reason.message : '实时 K 线加载失败')
          setStreamState('offline')
        }
      } finally {
        windowInFlight = false
        if (!stopped && showBusy) setChartBusy(false)
      }
    }

    const renderMarket = (event: MarketStreamEvent) => {
      if (stopped || event.market.symbol !== marketSymbol) return
      const receivedAt = Date.now()
      lastMarketEventAt.current = receivedAt
      setStreamState('live')
      setMarketWindow((current) => {
        if (!current || current.market.symbol !== marketSymbol || current.timeframe !== timeframe)
          return current
        if (Date.parse(event.market.timestamp) < Date.parse(current.market.timestamp)) return current
        const forming = event.candles[timeframe]
        let candles = current.candles
        if (forming) {
          candles = [...current.candles]
          const last = candles[candles.length - 1]
          const formingTime = Date.parse(forming.timestamp)
          const lastTime = last ? Date.parse(last.timestamp) : 0
          if (formingTime === lastTime) candles[candles.length - 1] = forming
          else if (formingTime > lastTime) candles = [...candles.slice(-(CHART_CANDLE_LIMIT - 1)), forming]
        }
        return { ...current, market: event.market, candles }
      })
    }

    const applyMarket = (event: MarketStreamEvent) => {
      if (stopped || event.market.symbol !== marketSymbol) return
      const age = Date.parse(event.server_time) - Date.parse(event.market.timestamp)
      if (!Number.isFinite(age) || Math.abs(age) > 15_000) return
      lastMarketEventAt.current = Date.now()
      pendingMarket = event
      if (frame !== undefined) return
      frame = window.requestAnimationFrame(() => {
        frame = undefined
        if (pendingMarket) renderMarket(pendingMarket)
        pendingMarket = null
      })
    }

    const connect = () => {
      if (stopped) return
      setStreamState('connecting')
      socket = openMarketStream(marketSymbol, timeframe, applyMarket, (state) => {
        if (stopped) return
        if (state === 'connected') {
          reconnectDelay = 1_000
          // An open socket is not evidence of a fresh quote.
          return
        }
        if (state === 'error') setStreamState('offline')
        if (state === 'disconnected') {
          setStreamState('offline')
          reconnectTimer = window.setTimeout(connect, reconnectDelay)
          reconnectDelay = Math.min(reconnectDelay * 2, 30_000)
        }
      })
    }

    lastMarketEventAt.current = 0
    void loadWindow(true)
    connect()
    const staleTimer = window.setInterval(() => {
      const now = Date.now()
      const stale = now - (lastMarketEventAt.current || sessionStartedAt) > 15_000
      if (stale) setStreamState((value) => (value === 'offline' ? value : 'stale'))
      // Background tabs stay subscribed but need no additional REST traffic.
      if (!document.hidden && now - lastPoll >= (stale ? 10_000 : 60_000)) void loadWindow(false)
    }, 1_000)
    return () => {
      stopped = true
      if (frame !== undefined) window.cancelAnimationFrame(frame)
      socket?.close()
      if (reconnectTimer) window.clearTimeout(reconnectTimer)
      window.clearInterval(staleTimer)
    }
  }, [active, selected, timeframe])

  return { marketWindow, chartBusy, chartError, streamState }
}
