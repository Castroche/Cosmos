import { useState } from 'react'
import { ArrowUpRight, ChevronRight } from 'lucide-react'
import { isActualPosition, isPendingEntry } from './api'
import { coins, fmt, pct, sign, useDesk, utc } from './desk'
import { fill, validOrder } from './paper'
import ProfessionalChart from './ProfessionalChart'
import { Spark, Evidence } from './DeskEvidence'

const intervals = ['1m', '5m', '15m', '1h', '4h', '1d']

function DepthRows() {
  const { coin, depth, quote } = useDesk()
  if (!depth)
    return (
      <div className="cx-pad">
        <h3>Top of book</h3>
        <div className="cx-row">
          Ask <b className="down">{fmt(quote?.ask)}</b>
        </div>
        <div className="cx-row">
          Bid <b className="up">{fmt(quote?.bid)}</b>
        </div>
        <div className="cx-row">
          Spread · bp <b>{fmt(quote?.spread_bps)}</b>
        </div>
      </div>
    )
  const scale = Math.max(...[...depth.bids, ...depth.asks].map((row) => Number(row[1])), 1e-8)
  const rows = (side: 'bids' | 'asks') =>
    (side === 'asks' ? [...depth.asks].reverse() : depth.bids).map(([price, quantity]) => (
      <div className={'cx-row cx-level ' + (side === 'asks' ? 'down' : 'up')} key={price}>
        <i style={{ width: (100 * Number(quantity)) / scale + '%' }} />
        {fmt(price)}
        <b>{fmt(quantity, 4)}</b>
      </div>
    ))
  return (
    <div className="cx-pad">
      <h3>Depth · {coin}</h3>
      <small>Snapshot {new Date(depth.observed_at).toISOString().slice(11, 19)} UTC</small>
      {rows('asks')}
      <div className="cx-row">
        Last <b>{fmt(quote?.last)}</b>
      </div>
      {rows('bids')}
    </div>
  )
}

export function Watch() {
  const { coin, select, board, quote, navigate, replay, stats } = useDesk()
  const assets = board.data?.assets
  const moves = Object.values(assets ?? {}).flatMap((x) => (x.change == null ? [] : [x.change]))
  const advancing = moves.filter((x) => x > 0).length
  return (
    <div className="cx-watch">
      <div className="cx-row">
        <span>Perpetuals</span>
        <span>24H · 1H bars</span>
      </div>
      {coins.map((c) => {
        const a = assets?.[c]
        return (
          <button key={c} aria-pressed={c === coin} onClick={() => select(c)}>
            <strong>
              {c}
              <small>USDT</small>
            </strong>
            <Spark values={a?.values.slice(-40)} />
            <span>
              {fmt(c === coin && quote ? quote.last : a?.values.at(-1))}
              <small className={sign(a?.change)}>{pct(a?.change)}</small>
            </span>
          </button>
        )
      })}
      <div className="cx-pad">
        <h3>Market breadth</h3>
        {moves.length ? (
          <>
            <div className="cx-bar">
              <i style={{ width: (100 * advancing) / moves.length + '%' }} />
            </div>
            <div className="cx-row">
              <span className="up">{advancing} up</span>
              <span>{moves.length - advancing} flat / down</span>
            </div>
          </>
        ) : (
          <p>Waiting for 25 hourly closes.</p>
        )}
        <button className="cx-link" onClick={() => navigate('Markets')}>
          All markets <ArrowUpRight />
        </button>
      </div>
      {replay ? (
        <div className="cx-pad">
          <h3>24H range</h3>
          <div className="cx-row">
            High close <b>{fmt(Math.max(...(stats?.values.slice(-24) ?? [])))}</b>
          </div>
          <div className="cx-row">
            Low close <b>{fmt(Math.min(...(stats?.values.slice(-24) ?? [])))}</b>
          </div>
          <div className="cx-row">
            Hourly closes <b>{stats?.values.length ?? '—'}</b>
          </div>
        </div>
      ) : (
        <DepthRows />
      )}
    </div>
  )
}

export function Chart() {
  const {
    coin,
    replay,
    price,
    candles,
    sample,
    usingCache,
    timeframe,
    setTimeframe,
    intel,
    symbol,
    stats,
    stream,
    status,
    toggle,
    board,
    quote,
  } = useDesk()
  const plan = intel?.active_plans.find((p) => p.symbol === symbol)
  const error = replay ? sample.error?.message : stream.chartError
  const busy = replay ? sample.isPending : stream.chartBusy && !usingCache
  return (
    <div className="cx-chart">
      <div className="cx-price">
        <div>
          <strong>{fmt(price)}</strong>
          <span className={sign(stats?.change)}>{pct(stats?.change)} · 24H</span>
        </div>
        <span>
          {usingCache && 'Cached open · '}
          {replay ? 'SIM' : board.data?.source.toUpperCase()} · {coin} / USDT
          <br />
          {quote?.timestamp
            ? new Date(quote.timestamp).toISOString().slice(0, 19).replace('T', ' ')
            : utc(candles?.at(-1)?.timestamp)}{' '}
          UTC
        </span>
      </div>
      <ProfessionalChart
        key={replay ? 'replay' : 'feed'}
        candles={candles ?? []}
        plan={plan ?? null}
        entryOrder={intel?.entry_orders?.find((e) => e.symbol === symbol && isPendingEntry(e))}
        exchange={replay ? 'Replay' : (board.data?.source ?? 'Exchange')}
        symbol={replay ? coin + ' · SIM' : symbol}
        timeframe={timeframe}
        timeframes={intervals}
        busy={busy}
        showPlan
        onTimeframeChange={setTimeframe}
      />
      {!candles?.length && !busy && (
        <div className="cx-nodata">
          <strong>{error ? 'Chart unavailable' : 'Waiting for market data'}</strong>
          <p>{error}</p>
          {!replay && (
            <button className="cx-action" onClick={toggle}>
              Explore sample replay
            </button>
          )}
        </div>
      )}
      {candles?.length && error && !usingCache ? (
        <div className="cx-alert">
          Last snapshot · {status} · {error}
        </div>
      ) : null}
    </div>
  )
}

export function Ticket() {
  const { price, coin, replay, toggle, timeframe, setTimeframe, sim, update, equity, sample, board } = useDesk()
  const [side, setSide] = useState<'Long' | 'Short'>('Long')
  const [qty, setQty] = useState('')
  const [stop, setStop] = useState('')
  const [target, setTarget] = useState('')
  const [preview, setPreview] = useState(false)
  const entry = Number(price)
  const order = { side, entry, quantity: +qty, stop: +stop, target: +target, opened: sim.step }
  const valid =
    validOrder(order, equity) &&
    (!replay || (!sample.isError && !board.isError && Number(sample.data?.candles.at(-1)?.close) === entry))
  const held = sim.order
  const long = side === 'Long'
  const ready = replay && timeframe === '1h'
  return (
    <div className="cx-ticket">
      <div className="cx-pad">
        <div className="cx-row">
          <span>Market · {coin}</span>
          <em>{replay ? 'PAPER ONLY' : 'PREVIEW ONLY'}</em>
        </div>
        {held ? (
          <>
            <h3>
              {held.side} · {held.quantity} {coin}
            </h3>
            <div className="cx-row">
              Entry <b>{fmt(held.entry)}</b>
            </div>
            <div className="cx-row">
              Stop <b>{fmt(held.stop)}</b>
            </div>
            <div className="cx-row">
              Target <b>{fmt(held.target)}</b>
            </div>
            {ready && (
              <button
                className="cx-action"
                disabled={!entry}
                onClick={() =>
                  update({ step: sim.step, fills: [fill(held, entry, sim.step, 'Manual'), ...sim.fills] })
                }
              >
                Close paper position
              </button>
            )}
          </>
        ) : (
          <>
            <div className="cx-sides">
              {(['Long', 'Short'] as const).map((s) => (
                <button
                  key={s}
                  className={s === side ? (long ? 'buy' : 'sell') : ''}
                  onClick={() => {
                    setSide(s)
                    setPreview(false)
                  }}
                >
                  {s === 'Long' ? 'Buy / Long' : 'Sell / Short'}
                </button>
              ))}
            </div>
            <label>
              Price · USDT
              <input value={fmt(price)} readOnly />
            </label>
            <label>
              Quantity · {coin}
              <input
                type="number"
                step="any"
                min="0"
                value={qty}
                placeholder="0.00"
                onChange={(e) => {
                  setQty(e.target.value)
                  setPreview(false)
                }}
              />
            </label>
            <div className="cx-pair">
              <label>
                Stop loss
                <input
                  type="number"
                  min="0"
                  value={stop}
                  placeholder="0.00"
                  onChange={(e) => {
                    setStop(e.target.value)
                    setPreview(false)
                  }}
                />
              </label>
              <label>
                Take profit
                <input
                  type="number"
                  min="0"
                  value={target}
                  placeholder="0.00"
                  onChange={(e) => {
                    setTarget(e.target.value)
                    setPreview(false)
                  }}
                />
              </label>
            </div>
            <div className="cx-row">
              Risk before costs{' '}
              <b>{valid ? fmt(Math.abs(entry - Number(stop)) * Number(qty)) + ' USDT' : '—'}</b>
            </div>
            {qty && stop && target && !valid && (
              <p className="down">Check the side, stop, target and paper balance.</p>
            )}
            {ready ? (
              <button
                className={'cx-action ' + (long ? 'buy' : 'sell')}
                disabled={!valid || sim.step === 200}
                onClick={() => update({ ...sim, order })}
              >
                Place paper order
              </button>
            ) : (
              !replay && (
                <button className="cx-action" disabled={!valid} onClick={() => setPreview(true)}>
                  Preview paper order
                </button>
              )
            )}
            {preview && valid && <p>Notional {fmt(entry * Number(qty))} USDT · No order submitted.</p>}
          </>
        )}
        {!ready && (
          <button className="cx-link" onClick={replay ? () => setTimeframe('1h') : toggle}>
            {replay ? 'Switch to 1H for fills' : 'Trade in sample replay'} <ChevronRight />
          </button>
        )}
        {ready && <p>1H replay · 5 bp per side · session only</p>}
      </div>
      <Evidence />
    </div>
  )
}

export function Ledger() {
  const { intel, sim, replay, coin, price, timeframe, navigate, overview } = useDesk()
  const [tab, setTab] = useState(0)
  const positions = intel?.positions.filter(isActualPosition) ?? []
  const orders = intel?.entry_orders?.filter(isPendingEntry) ?? []
  const held = sim.order
  const rows = replay
    ? [
        held
          ? [
              [
                coin,
                held.side,
                held.quantity,
                fmt(held.entry),
                fmt(held.stop),
                fmt(held.target),
                timeframe === '1h' && price
                  ? fmt((+price - held.entry) * held.quantity * (held.side === 'Long' ? 1 : -1))
                  : '—',
              ],
            ]
          : [],
        [],
        sim.fills.map((f) => [coin, f.side, f.quantity, fmt(f.entry), fmt(f.exit), f.reason, fmt(f.pnl)]),
      ]
    : [
        positions.map((p) => [
          p.symbol,
          p.side,
          p.remaining_quantity,
          fmt(p.average_entry),
          fmt(p.current_stop),
          p.state,
          utc(p.updated_at),
        ]),
        orders.map((o) => [
          o.symbol,
          o.side,
          o.quantity,
          o.order_type,
          fmt(o.submitted_price),
          o.status,
          utc(o.updated_at),
        ]),
        intel?.episodes.map((e) => [e.symbol, e.status, e.order_ids.length, e.episode_id, utc(e.created_at)]) ??
          [],
      ]
  const heads = replay
    ? ['Instrument|Side|Size|Entry|Stop|Target|Gross P&L', '', 'Instrument|Side|Size|Entry|Exit|Reason|Net P&L']
    : [
        'Instrument|Side|Size|Entry|Stop|Status|Updated UTC',
        'Instrument|Side|Size|Type|Submitted|Status|Updated UTC',
        'Instrument|Status|Orders|Episode|Time UTC',
      ]
  const labels = replay ? ['Positions', '', 'Executions'] : ['Positions', 'Open orders', 'Decision log']
  return (
    <div className="cx-ledger">
      <div className="cx-tabs">
        {labels.map(
          (label, i) =>
            label && (
              <button key={label} aria-pressed={tab === i} onClick={() => setTab(i)}>
                {label} ({rows[i].length})
              </button>
            ),
        )}
        <button onClick={() => navigate('Portfolio')}>Portfolio ↗</button>
        {!replay && <a href="?section=intelligence">Automation ↗</a>}
      </div>
      <table>
        <thead>
          <tr>
            {heads[tab].split('|').map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows[tab].map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows[tab].length && (
        <p>
          {!replay && !intel
            ? overview.isError
              ? 'Account intelligence unavailable'
              : 'Checking activity…'
            : 'No ' + labels[tab].toLowerCase() + ' in this view.'}
        </p>
      )}
    </div>
  )
}
