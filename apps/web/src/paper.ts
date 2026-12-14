import type { Candle } from './types'

export type PaperOrder = {
  side: 'Long' | 'Short'
  entry: number
  quantity: number
  stop: number
  target: number
  opened: number
}
export type PaperFill = PaperOrder & {
  exit: number
  reason: 'Stop' | 'Target' | 'Manual'
  pnl: number
  closed: number
}

export function validOrder(order: PaperOrder, equity: number) {
  const { side, entry, stop, target, quantity } = order
  return (
    [entry, stop, target, quantity, equity].every((n) => Number.isFinite(n) && n > 0) &&
    quantity * entry <= equity &&
    (side === 'Long' ? stop < entry && entry < target : target < entry && entry < stop)
  )
}

export function fill(order: PaperOrder, exit: number, closed: number, reason: PaperFill['reason']): PaperFill {
  const gross = (order.side === 'Long' ? 1 : -1) * (exit - order.entry)
  return { ...order, exit, closed, reason, pnl: (gross - (order.entry + exit) * 0.0005) * order.quantity }
}

// A candle cannot tell us which barrier came first. Prefer the adverse outcome.
export function settle(order: PaperOrder, bar: Candle, step: number) {
  if (step <= order.opened) return null
  const long = order.side === 'Long'
  if (long ? +bar.low <= order.stop : +bar.high >= order.stop) {
    return fill(order, long ? Math.min(+bar.open, order.stop) : Math.max(+bar.open, order.stop), step, 'Stop')
  }
  if (long ? +bar.high >= order.target : +bar.low <= order.target)
    return fill(order, order.target, step, 'Target')
  return null
}
