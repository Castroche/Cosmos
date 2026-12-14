import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  DockviewDefaultTab,
  DockviewReact,
  type DockviewReadyEvent,
  type IDockviewPanelHeaderProps,
} from 'dockview-react'
import { ChevronRight, LayoutPanelLeft, Search, StepForward } from 'lucide-react'
import { api, haltTrading } from './api'
import {
  coins,
  Desk,
  fmt,
  pages,
  pct,
  sign,
  useDesk,
  useDeskData,
  utc,
  type Coin,
  type Page,
  type Simulation,
} from './desk'
import { settle } from './paper'
import { Watch, Chart, Ticket, Ledger } from './TradePanels'
import '@fontsource-variable/inter/index.css'
import 'dockview-react/dist/styles/dockview.css'
import './terminal.css'

const DeskPages = lazy(() => import('./DeskPages'))
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 5000, refetchOnWindowFocus: false } },
})
const layoutKey = 'cosmos.terminal.layout.v2'
const components = { watch: Watch, chart: Chart, ticket: Ticket, ledger: Ledger }
function Tab(props: IDockviewPanelHeaderProps) {
  return <DockviewDefaultTab {...props} hideClose />
}
function Docks() {
  const [narrow, setNarrow] = useState(() => innerWidth < 1000)
  useEffect(() => {
    const resize = () => setNarrow(innerWidth < 1000)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const ready = ({ api }: DockviewReadyEvent) => {
    let restored = false
    try {
      const raw = localStorage.getItem(layoutKey)
      if (raw) {
        api.fromJSON(JSON.parse(raw))
        restored = Object.keys(components).every((k) => api.getPanel(k))
      }
    } catch {
      /* Restore defaults if the persisted layout is incompatible. */
    }
    if (!restored) {
      api.clear()
      const panel = (id: keyof typeof components, title: string) => ({
        id,
        title,
        component: id,
        renderer: 'always' as const,
      })
      api.addPanel({ ...panel('chart', 'Price chart'), minimumWidth: 385, minimumHeight: 285 })
      api.addPanel({
        ...panel('watch', 'Watchlist'),
        position: { direction: 'left' },
        initialWidth: Math.max(210, innerWidth * 0.148),
        minimumWidth: 185,
      })
      api.addPanel({
        ...panel('ticket', 'Order ticket'),
        position: { direction: 'right' },
        initialWidth: Math.max(272, innerWidth * 0.225),
        minimumWidth: 245,
      })
      api.addPanel({
        ...panel('ledger', 'Activity'),
        position: { direction: 'below' },
        initialHeight: Math.max(150, innerHeight * 0.2),
        minimumHeight: 110,
      })
      api.getPanel('watch')?.api.setSize({ width: Math.max(210, Math.round(innerWidth * 0.148)) })
      api.getPanel('ticket')?.api.setSize({ width: Math.max(272, Math.round(innerWidth * 0.225)) })
    }
    api.onDidLayoutChange(() => {
      if (api.panels.length === 4) localStorage.setItem(layoutKey, JSON.stringify(api.toJSON()))
    })
  }
  return narrow ? (
    <div className="cx-mobile">
      <Chart />
      <Watch />
      <Ticket />
      <Ledger />
    </div>
  ) : (
    <div className="cx-dock">
      <DockviewReact
        className="dockview-theme-dark"
        defaultTabComponent={Tab}
        components={components}
        onReady={ready}
      />
    </div>
  )
}

function Account() {
  const { replay, sim, equity, account, risk, intel } = useDesk()
  const [error, setError] = useState('')
  const p = account?.portfolio
  const halted = !risk.isError && risk.data?.halted
  const halt = async () => {
    if (!confirm('Halt trading across this COSMOS instance? This does not close existing positions.')) return
    try {
      await haltTrading('COSMOS terminal operator halt')
      const verified = await risk.refetch()
      setError(verified.isError || !verified.data?.halted ? 'Verify halt status' : '')
    } catch {
      setError('Halt failed · verify risk state')
    }
  }
  const fields = replay
    ? [
        ['Paper balance', fmt(equity) + ' USDT'],
        ['Realized P&L', fmt(equity - 10000)],
        ['Closed trades', sim.fills.length],
        ['Paper position', sim.order?.side ?? 'Flat'],
      ]
    : [
        ['Equity · ' + (account?.system.mode ?? 'account'), fmt(p?.equity)],
        ['Daily P&L', p ? fmt(+p.equity - +p.daily_start_equity) : '—'],
        ['Gross exposure', fmt(p?.gross_exposure)],
        ['Daily drawdown', pct(p?.daily_drawdown_fraction)],
        ['Risk status', risk.isError || !risk.data ? 'Unknown' : halted ? 'Halted' : 'Not halted'],
      ]
  return (
    <>
      <div className="cx-account">
        {fields.map(([label, value]) => (
          <span key={label}>
            {label}
            <strong>{value}</strong>
          </span>
        ))}
        {!replay && (
          <button className="cx-stop" disabled={halted} onClick={() => void halt()}>
            {error || (halted ? 'Halted' : 'Halt trading')}
          </button>
        )}
      </div>
      <footer>
        {replay
          ? 'Synthetic prices · isolated per instrument · no exchange connection'
          : `Automation · ${intel?.automation.status ?? 'Unknown'}     /     Reconciliation · ${utc(intel?.automation.last_reconciliation_at)} UTC`}
        <span>Live execution disabled</span>
      </footer>
    </>
  )
}

function Clock() {
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  return <time>UTC {now.toISOString().slice(11, 19)}</time>
}

function Shell() {
  const [page, navigate] = useState<Page>(
    () =>
      pages.find(
        (p) => p.toLowerCase().replace(' ', '-') === new URLSearchParams(location.search).get('desk'),
      ) ?? 'Trade',
  )
  const [coin, select] = useState<Coin>(
    () => coins.find((c) => c === new URLSearchParams(location.search).get('coin')) ?? 'BTC',
  )
  const [replay, setReplay] = useState(() => new URLSearchParams(location.search).get('replay') === '1')
  const [timeframe, setTimeframe] = useState('1h')
  const [sessions, setSessions] = useState<Partial<Record<Coin, Simulation>>>({})
  const [revision, reset] = useState(0)
  const [search, setSearch] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const sim = replay ? (sessions[coin] ?? { step: 0, fills: [] }) : { step: 0, fills: [] }
  const update = (next: Simulation) => setSessions((prev) => ({ ...prev, [coin]: next }))
  useEffect(() => {
    const url = new URL(location.href)
    if (replay) url.searchParams.set('replay', '1')
    else url.searchParams.delete('replay')
    url.searchParams.set('desk', page.toLowerCase().replace(' ', '-'))
    url.searchParams.set('coin', coin)
    window.history.replaceState(null, '', url)
  }, [page, coin, replay])
  const toggle = () => {
    setReplay(!replay)
    setTimeframe('1h')
  }
  const data = useDeskData({
    coin,
    select,
    page,
    navigate,
    replay,
    toggle,
    timeframe,
    setTimeframe,
    sim,
    update,
  })
  const { quote, state, status, board, stream } = data
  const [advancing, setAdvancing] = useState(false)
  const [failure, setFailure] = useState('')
  const notices = [
    board.isError && 'Market cache unavailable',
    data.overview.isError && 'Intelligence unavailable',
    page === 'Trade' && stream.streamState !== 'live' && `Market stream · ${status} · check quote timestamps`,
    data.dashboard.isError && 'Account snapshot unavailable',
    data.risk.isError && 'Risk status unavailable',
  ].filter(Boolean)
  const advance = async () => {
    setAdvancing(true)
    setFailure('')
    try {
      const step = sim.step + 1
      const bars = await api<{ candles: NonNullable<typeof data.candles> }>(
        `/api/terminal/replay?coin=${coin}&timeframe=1h&step=${step}`,
      )
      const closed = sim.order && settle(sim.order, bars.candles.at(-1)!, step)
      update(closed ? { step, fills: [closed, ...sim.fills] } : { ...sim, step })
    } catch {
      setFailure('Replay unavailable')
    } finally {
      setAdvancing(false)
    }
  }
  useEffect(() => {
    const hotkey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearch('')
        dialog.current?.showModal()
      }
    }
    document.addEventListener('keydown', hotkey)
    return () => document.removeEventListener('keydown', hotkey)
  }, [])
  const results = [...pages, ...coins].filter((k) => k.toLowerCase().includes(search.toLowerCase()))
  const choose = (v: Page | Coin) => {
    if (coins.includes(v as Coin)) {
      select(v as Coin)
      navigate('Trade')
    } else navigate(v as Page)
    dialog.current?.close()
  }
  return (
    <Desk.Provider value={data}>
      <div className="cx">
        <header className="cx-head">
          <strong>COSMOS</strong>
          <nav>
            {pages.map((p) => (
              <button key={p} aria-current={page === p ? 'page' : undefined} onClick={() => navigate(p)}>
                {p}
              </button>
            ))}
          </nav>
          <button className={'cx-mode ' + (replay ? 'replay' : '')} onClick={toggle}>
            {replay ? 'Exit replay' : 'Sample replay'}
          </button>
          <Clock />
          <button
            title="Search instruments and pages"
            onClick={() => {
              setSearch('')
              dialog.current?.showModal()
            }}
          >
            <Search /> Ctrl K
          </button>
          {page === 'Trade' && (
            <button
              title="Reset panel layout"
              aria-label="Reset panel layout"
              onClick={() => {
                localStorage.removeItem(layoutKey)
                reset((r) => r + 1)
              }}
            >
              <LayoutPanelLeft />
            </button>
          )}
        </header>
        <div className="cx-strip">
          {coins.map((c) => {
            const s = board.data?.assets[c]
            return (
              <button key={c} aria-pressed={c === coin} onClick={() => select(c)}>
                <span>{c} / USDT</span>
                <strong>{fmt(c === coin && quote ? quote.last : s?.values.at(-1))}</strong>
                <em className={sign(s?.change)}>{pct(s?.change)}</em>
              </button>
            )
          })}
          <div>
            <span>{replay ? 'Momentum · 12H' : 'Funding ' + (quote?.funding_interval ?? '')}</span>
            <strong>{replay ? pct(data.stats?.momentum) : pct(quote?.funding_rate, 4)}</strong>
          </div>
          <div>
            <span>{replay ? 'Volatility · 24 bars' : 'Open interest · USD'}</span>
            <strong>{replay ? pct(data.stats?.volatility) : fmt(quote?.open_interest_value, 0)}</strong>
          </div>
          <div>
            <span>{state ? 'Market regime' : 'Data source'}</span>
            <strong>{state?.regime.replaceAll('_', ' ') ?? status}</strong>
          </div>
        </div>
        {replay ? (
          <div className="cx-replay">
            <b>Sample replay</b> {coin} · 1H step {sim.step} / 200
            <button disabled={advancing || sim.step >= 200} onClick={() => void advance()}>
              <StepForward />
              Next hour
            </button>
            <button
              disabled={advancing}
              onClick={() => {
                if (confirm('Reset this instrument’s paper balance and fills?')) update({ step: 0, fills: [] })
              }}
            >
              Reset
            </button>
            {failure}
          </div>
        ) : (
          notices.length > 0 && <div className="cx-alert">{notices.join(' / ')}</div>
        )}
        {page === 'Trade' ? (
          <div className="cx-host" inert={advancing}>
            <Docks key={revision + '-' + replay + '-' + coin} />
          </div>
        ) : (
          <Suspense fallback={<main className="cx-page">Loading workspace…</main>}>
            <DeskPages key={page + '-' + replay} />
          </Suspense>
        )}
        <Account />
        <dialog ref={dialog} className="cx-search">
          <input
            autoFocus
            placeholder="Find instrument or workspace"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results.length) choose(results[0])
            }}
          />
          {results.map((r) => (
            <button key={r} onClick={() => choose(r)}>
              {r}
              <ChevronRight />
            </button>
          ))}
          {!results.length && <p>No matches</p>}
          <button onClick={() => dialog.current?.close()}>Close · Esc</button>
        </dialog>
      </div>
    </Desk.Provider>
  )
}
export default function Terminal() {
  return (
    <QueryClientProvider client={client}>
      <Shell />
    </QueryClientProvider>
  )
}
