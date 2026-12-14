import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import { coins, fmt, pct, sign, useDesk, utc } from './desk'

import { Spark, Evidence } from './DeskEvidence'

function Calendar() {
  const { events, replay } = useDesk()
  const items = [...(events.data?.events ?? [])].sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))
  return (
    <article>
      <h3>Economic calendar · UTC</h3>
      {replay ? (
        <p>Official events are excluded from sample replay.</p>
      ) : (
        <>
          <p>
            {events.isError
              ? 'Official feed unavailable'
              : events.isPending
                ? 'Loading…'
                : (events.data?.active_risk_windows.length ?? 0) + ' active risk windows'}
          </p>
          {items.length ? (
            items.map((e) => (
              <div className="cx-event" key={e.event_id}>
                <small>
                  {utc(e.scheduled_at)} · {e.source} / {e.event_type}
                </small>
                <p>{e.summary}</p>
              </div>
            ))
          ) : (
            <p>No events in the local calendar.</p>
          )}
        </>
      )}
    </article>
  )
}

function Markets() {
  const { board, select, navigate, replay } = useDesk()
  const ext = board.data?.external
  const [refreshing, setRefreshing] = useState(false)
  const [feedback, setFeedback] = useState('')
  const refresh = async () => {
    setRefreshing(true)
    setFeedback('')
    try {
      const result = await api<Record<string, boolean>>(
        '/api/terminal/macro/refresh',
        { method: 'POST' },
        60000,
      )
      await board.refetch()
      const missing = Object.keys(result).filter((key) => !result[key])
      setFeedback(
        missing.length
          ? 'Refresh failed for ' + missing.join(', ') + '. Existing data kept.'
          : 'Updated all three FRED series.',
      )
    } catch {
      setFeedback('FRED unavailable. Existing observations kept.')
    } finally {
      setRefreshing(false)
    }
  }
  return (
    <>
      <article className="wide">
        <h3>Perpetuals · hourly closes</h3>
        <div className="cx-heat">
          {coins.map((c) => {
            const a = board.data?.assets[c]
            return (
              <button
                key={c}
                className={sign(a?.change)}
                onClick={() => {
                  select(c)
                  navigate('Trade')
                }}
              >
                {c} / USDT <b>{pct(a?.change)}</b>
                <strong>{fmt(a?.values.at(-1))}</strong>
                <Spark large values={a?.values.slice(-96)} />
                <small>24H change · {utc(a?.as_of)} UTC</small>
              </button>
            )
          })}
        </div>
      </article>
      <article>
        <h3>Global markets · daily observations</h3>
        {!replay && (
          <>
            <button className="cx-action" disabled={refreshing} onClick={() => void refresh()}>
              {refreshing ? 'Updating observations…' : 'Refresh FRED data'}
            </button>
            <p>
              {feedback ||
                'S&P 500 · broad dollar index · US 10-year yield. Each series has its own observation date.'}
            </p>
          </>
        )}
        {ext?.rows.map((r) => (
          <div key={r.key} className="cx-row">
            <span>
              {r.name}
              <small>
                {r.date} ·{' '}
                {r.origin === 'FRED' ? (
                  <a href={'https://fred.stlouisfed.org/series/' + r.key} target="_blank" rel="noreferrer">
                    FRED ↗
                  </a>
                ) : (
                  'CSV'
                )}
              </small>
            </span>
            <Spark values={r.values} />
            <b>
              {fmt(r.values.at(-1))}
              {r.key === 'DGS10' ? '%' : ''}
            </b>
          </div>
        ))}
        {!ext?.rows.length && (
          <p>
            {replay
              ? 'Global data is excluded from sample replay.'
              : ext?.status === 'invalid'
                ? 'Invalid global-markets.csv. Check the file format.'
                : 'No local series. Import SP500, XAUUSD, DTWEXBGS or DGS10 in data/global-markets.csv (date,symbol,value).'}
          </p>
        )}
      </article>
      <Calendar />
    </>
  )
}

type ModelNote = {
  report: { market: string; macro: string; counterevidence: string; limitations: string }
  evidence: { compiled_at: string; hourly: { as_of: string } }
  provider: string
  model: string
  dataset: string
}

function ModelResearch() {
  const { coin, stats } = useDesk()
  const [note, setNote] = useState<ModelNote>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const generate = async () => {
    if (
      !confirm(
        'Send hourly factors, macro observations and calendar dates to your configured model? Provider charges may apply.',
      )
    )
      return
    setPending(true)
    setError('')
    setNote(undefined)
    try {
      setNote(await api<ModelNote>('/api/terminal/report?coin=' + coin, { method: 'POST' }, 120000))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Report unavailable')
    } finally {
      setPending(false)
    }
  }
  return (
    <article className="wide">
      <h3>AI research · {coin} / USDT</h3>
      <button
        className="cx-action"
        disabled={pending || (stats?.values.length ?? 0) < 25}
        onClick={() => void generate()}
      >
        {pending ? 'Compiling report…' : 'Generate model report'}
      </button>
      <p>
        {(stats?.values.length ?? 0) < 25
          ? 'Requires 25 closed hourly bars.'
          : 'Uses the configured model gateway. No account information or orders are sent.'}
      </p>
      {error && (
        <p role="alert" className="down">
          {error}
        </p>
      )}
      {note && (
        <>
          <p>
            {note.provider} / {note.model} · Last close {utc(note.evidence.hourly.as_of)} UTC
          </p>
          {Object.entries(note.report).map(([section, text]) => (
            <div className="cx-event" key={section}>
              <h3>{section}</h3>
              <p>{text}</p>
            </div>
          ))}
          <a
            download={coin + '-research.json'}
            href={'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(note, null, 2))}
          >
            Download report & evidence ↓
          </a>
        </>
      )}
    </article>
  )
}

function Research() {
  const { state, coin, replay, stats, intel, symbol, thesis } = useDesk()
  const [report, setReport] = useState('')
  const generate = () => {
    const text = [
      coin + ' / USDT · ' + (replay ? 'Synthetic' : 'Local') + ' research brief',
      utc(stats?.as_of) + ' UTC',
      '24H change ' +
        pct(stats?.change) +
        '  |  12H momentum ' +
        pct(stats?.momentum) +
        '  |  1H volatility (24 bars) ' +
        pct(stats?.volatility),
      'Market state: ' + (state?.regime ?? 'unavailable') + ' · ' + utc(state?.data_as_of),
      'AI thesis: ' + (thesis?.statement ?? 'none') + ' · expiry ' + utc(thesis?.expires_at),
      'Invalidation: ' + (thesis?.invalidation_rules.join(' / ') || '—'),
      'Research only. Compiled from existing observations.',
    ].join('\n')
    setReport(text)
  }
  return (
    <>
      <article>
        <Evidence />
        {!replay && <a href="?section=researchAgent">Open AI research workspace ↗</a>}
      </article>
      <article>
        <h3>Research brief · {coin}</h3>
        <button className="cx-action" onClick={generate} disabled={!stats?.values.length && !state && !thesis}>
          Compile current evidence
        </button>
        {report ? (
          <>
            <pre>{report}</pre>
            <a
              download={coin + '-brief.txt'}
              href={'data:text/plain;charset=utf-8,' + encodeURIComponent(report)}
            >
              Download brief ↓
            </a>
          </>
        ) : (
          <p>Combine hourly factors with the latest model thesis and invalidation rules.</p>
        )}
      </article>
      {!replay && <ModelResearch />}
      <article>
        <h3>Decision trail</h3>
        {intel?.episodes
          .filter((e) => e.symbol === symbol)
          .map((e) => (
            <details key={e.episode_id}>
              <summary>
                {utc(e.created_at)} · {e.status}
              </summary>
              <pre>{JSON.stringify(e, null, 2)}</pre>
            </details>
          ))}
        {!intel?.episodes.some((e) => e.symbol === symbol) && <p>No recorded decisions.</p>}
      </article>
      <Calendar />
    </>
  )
}

type Period = {
  hourly_sharpe: number | null
  net: number
  drawdown: number
  turnover: number
  curve: number[]
  start: string
  bars: number
  trade_count?: number
  win_count?: number
  loss_count?: number
  win_rate?: number | null
  profit_factor?: number | null
  payoff_ratio?: number | null
  expectancy?: number | null
  exposure?: number
}
type Snapshot = { id: string; source: string; count: number; last_open: string }
type Study = {
  candidates: { lookback: number; net: number; drawdown: number; turnover: number; bars: number }[]
  source: string
  snapshot: string | null
  dataset: string
  train: Period
  test: Period
  stress: Period
  lookback: number
  strategy?: string
  fee: number
  slip: number
}
const labStrategies = {
  momentum: 'Baseline momentum',
  filtered_momentum: 'Filtered momentum',
  trend: 'Trend alignment',
  mean_reversion: 'Mean reversion',
  breakout: 'Range breakout',
}
function Lab() {
  const { coin, replay, sim, stats, board, toggle } = useDesk()
  const available = stats?.values.length ?? 0
  const [snapshot, chooseSnapshot] = useState('')
  const [saving, setSaving] = useState(false)
  const [archiveError, setArchiveError] = useState('')
  const snapshots = useQuery({
    queryKey: ['snapshots', coin, replay],
    queryFn: ({ signal }) =>
      api<Snapshot[]>('/api/terminal/snapshots?coin=' + coin + '&replay=' + replay, { signal }),
  })
  const canStudy = Boolean(snapshot) || (available >= 120 && !board.isError)
  const [inputs, setInputs] = useState({ lookback: '12', fee: '5', slip: '2', strategy: 'momentum' })
  const [config, setConfig] = useState(inputs)
  const [previous, save] = useState<Study>()
  const study = useQuery({
    enabled: canStudy,
    queryKey: ['study', coin, config, replay, sim.step, snapshot],
    refetchOnWindowFocus: false,
    staleTime: 0,
    queryFn: ({ signal }) =>
      api<Study>(
        `/api/terminal/backtest?coin=${coin}&replay=${replay}&step=${sim.step}&${new URLSearchParams(snapshot ? { ...config, snapshot } : config)}`,
        { signal },
      ),
  })
  const result = canStudy && !study.isError ? study.data : undefined
  const freeze = async () => {
    if (!result) return
    setSaving(true)
    setArchiveError('')
    try {
      const { id } = await api<{ id: string }>('/api/terminal/snapshots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ coin, replay, step: sim.step, dataset: result.dataset }),
      })
      await snapshots.refetch()
      chooseSnapshot(id)
    } catch (e) {
      setArchiveError(e instanceof Error ? e.message : 'Unable to archive')
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <article className="wide">
        <h3>Strategy research · 1H</h3>
        <div className="cx-archive">
          <label>
            Study data
            <select
              value={snapshot}
              disabled={saving}
              onChange={(e) => {
                chooseSnapshot(e.target.value)
                save(undefined)
                setArchiveError('')
              }}
            >
              <option value="">{replay ? 'Sample replay' : 'Latest closed candles'}</option>
              {snapshots.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.source} · {utc(s.last_open)} UTC · {s.count} bars · {s.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          <button disabled={!result || !!snapshot || saving || study.isFetching} onClick={() => void freeze()}>
            {saving ? 'Archiving…' : snapshot ? 'Frozen inputs' : 'Save Parquet snapshot'}
          </button>
          {result && (
            <a
              download={coin + '-study.json'}
              href={
                'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(result, null, 2))
              }
            >
              Export run ↓
            </a>
          )}
        </div>
        {(archiveError || snapshots.isError) && (
          <p role="alert" className="down">
            {archiveError || 'Snapshot list unavailable'}
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (result) save(result)
            setConfig({ ...inputs })
            if (JSON.stringify(config) === JSON.stringify(inputs)) void study.refetch()
          }}
        >
          <label>
            Strategy
            <select value={inputs.strategy} onChange={(e) => setInputs({ ...inputs, strategy: e.target.value })}>
              {Object.entries(labStrategies).map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          </label>
          {(['lookback', 'fee', 'slip'] as const).map((k, i) => (
            <label key={k}>
              {['Lookback · bars', 'Fee · bp / side', 'Slippage · bp / side'][i]}
              <input
                type="number"
                required
                min={i ? 0 : 2}
                max={i ? 100 : 48}
                step={i ? 'any' : '1'}
                value={inputs[k]}
                onChange={(e) => setInputs({ ...inputs, [k]: e.target.value })}
              />
            </label>
          ))}
          <button className="cx-action" disabled={!canStudy || study.isFetching || saving}>
            Run backtest
          </button>
        </form>
        <p>
          Signal at close · next open fill · 70 / 30 chronological split · 1× exposure · no funding. The stress
          run doubles costs without changing signals. Rule-based research only; not AI replay.
          Trade P&amp;L is attributed from the hourly equity curve. No strategy is automatically promoted.
        </p>
        {!replay && (
          <>
            <a href="?section=editor">Strategy editor ↗</a> · <a href="?section=library">Strategy library ↗</a>
          </>
        )}
      </article>
      {!canStudy && !board.isPending && (
        <article className="wide">
          <h3>Hourly history · {available} / 120 bars</h3>
          {!!snapshots.data?.length && (
            <button className="cx-action" onClick={() => chooseSnapshot(snapshots.data![0].id)}>
              Open latest {coin} snapshot · {utc(snapshots.data[0].last_open)} UTC
            </button>
          )}
          <p>
            Load the 1H chart to collect consecutive closed bars. The study will start when enough history is
            available.
          </p>
          {!replay && (
            <button className="cx-action" onClick={toggle}>
              Run with sample data
            </button>
          )}
        </article>
      )}
      {study.isError && <article className="wide">{study.error.message}</article>}
      {result && (
        <>
          {(['train', 'test', 'stress'] as const).map((k, i) => {
            const period = result[k]
            return (
              <article key={k}>
                <h3>{['In sample', 'Out of sample', 'Out of sample · 2× cost'][i]}</h3>
                <strong className={'cx-value ' + sign(period.net)}>{pct(period.net)}</strong>
                <Spark large values={period.curve} />
                <p>
                  {period.bars} bars from {utc(period.start)} UTC
                </p>
                <div className="cx-row">
                  Max drawdown <b>{pct(period.drawdown)}</b>
                </div>
                <div className="cx-row">
                  Hourly Sharpe <b>{fmt(period.hourly_sharpe, 3)}</b>
                </div>
                <div className="cx-row">
                  Turnover <b>{fmt(period.turnover, 0)}×</b>
                </div>
                <div className="cx-row">
                  Closed trades / wins <b>{period.trade_count ?? '—'} / {period.win_count ?? '—'}</b>
                </div>
                <div className="cx-row">
                  Win rate <b>{period.win_rate == null ? '—' : pct(period.win_rate)}</b>
                </div>
                <div className="cx-row">
                  Profit factor <b>{fmt(period.profit_factor ?? null, 2)}</b>
                </div>
                <div className="cx-row">
                  Payoff ratio <b>{fmt(period.payoff_ratio ?? null, 2)}</b>
                </div>
                <div className="cx-row">
                  Mean net return / trade <b>{period.expectancy == null ? '—' : pct(period.expectancy)}</b>
                </div>
                <div className="cx-row">
                  Time exposed <b>{period.exposure == null ? '—' : pct(period.exposure)}</b>
                </div>
              </article>
            )
          })}
          <article>
            <h3>Run comparison</h3>
            {[result, ...(previous && previous.dataset === result.dataset ? [previous] : [])].map((s, i) => (
              <div key={i} className="cx-row">
                {i ? 'Prior' : 'Current'} · {s.strategy ?? 'momentum'} · {s.lookback} bars · {s.fee + s.slip} bp <b>{pct(s.test.net)}</b>
              </div>
            ))}
            <p>Dataset SHA-256</p>
            <code>{result.dataset}</code>
          </article>
          <article className="wide">
            <h3>Lookback comparison · training data only</h3>
            <p>
              Same {result.candidates[0].bars} bars per candidate. Apply a window to compare it with the current
              run. Repeated holdout checks reduce its independence.
            </p>
            <table>
              <thead>
                <tr>
                  <th>Window</th>
                  <th>Net return</th>
                  <th>Drawdown</th>
                  <th>Turnover</th>
                  <th>Parameters</th>
                </tr>
              </thead>
              <tbody>
                {result.candidates.map((row) => (
                  <tr key={row.lookback}>
                    <td>{row.lookback}H</td>
                    <td className={sign(row.net)}>{pct(row.net)}</td>
                    <td>{pct(row.drawdown)}</td>
                    <td>{fmt(row.turnover, 0)}×</td>
                    <td>
                      <button
                        disabled={row.lookback === result.lookback || saving || study.isFetching}
                        onClick={() => {
                          const next = { ...config, lookback: String(row.lookback) }
                          save(result)
                          setInputs(next)
                          setConfig(next)
                        }}
                      >
                        {row.lookback === result.lookback ? 'Selected' : 'Apply ' + row.lookback + 'H'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        </>
      )}
    </>
  )
}

function Portfolio() {
  const { replay, history, sim, account } = useDesk()
  const h = history.data
  let total = 0
  const curve = replay
    ? [0, ...[...sim.fills].reverse().map((f) => (total += f.pnl))]
    : h?.equity_curve.map((p) => +p.cumulative_pnl)
  return (
    <>
      <article>
        <h3>{replay ? 'Paper · current instrument' : 'Closed trades · 30 days'}</h3>
        <strong className="cx-value">{fmt(replay ? total : h?.summary.net_pnl)} USDT</strong>
        <Spark large values={curve} />
        {!curve?.length && (
          <p>{history.isError ? 'History unavailable' : 'No closed trades in this period.'}</p>
        )}
      </article>
      <article>
        <h3>Attribution</h3>
        {replay ? (
          <p>{sim.fills.length} exits · fees included</p>
        ) : (
          <>
            <div className="cx-row">
              Win rate <b>{pct(h?.summary.win_rate)}</b>
            </div>
            <div className="cx-row">
              Max drawdown · USDT <b>{fmt(h?.summary.maximum_drawdown)}</b>
            </div>
            <div className="cx-row">
              Fees · USDT <b>{fmt(h?.summary.total_fees)}</b>
            </div>
            <div className="cx-row">
              Open positions <b>{account?.portfolio.open_positions.length ?? '—'}</b>
            </div>
            <a href="?section=portfolio">Manage orders & positions ↗</a>
          </>
        )}
      </article>
      <article className="wide">
        <h3>Executions</h3>
        {replay
          ? sim.fills.map((f, i) => (
              <div className="cx-row" key={i}>
                {f.side} · {f.reason} · {f.quantity}
                <b>{fmt(f.pnl)}</b>
              </div>
            ))
          : h?.items.map((t) => (
              <div className="cx-row" key={t.position_id}>
                {utc(t.closed_at)} · {t.symbol} · {t.side}
                <span>{t.exit_reason}</span>
                <b>{fmt(t.realized_pnl)}</b>
              </div>
            ))}
      </article>
    </>
  )
}

function Risk() {
  const { board, intel, replay, sim, risk } = useDesk()
  const policy = intel?.portfolio_policy
  return (
    <>
      <article>
        <h3>Hourly return correlations</h3>
        <table>
          <thead>
            <tr>
              <th>1H</th>
              {coins.map((c) => (
                <th key={c}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {coins.map((a) => (
              <tr key={a}>
                <th>{a}</th>
                {coins.map((b) => {
                  const cell = board.data?.correlations[a + '/' + b]
                  return (
                    <td className={sign(cell?.value)} key={b}>
                      {fmt(cell?.value)}
                      <small>{cell?.count ?? 0} pairs</small>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p>Latest 168 aligned hourly returns · minimum 24 pairs</p>
      </article>
      <article>
        <h3>Risk budget</h3>
        {replay ? (
          <p>Isolated simulation · 1× cap · {sim.order ? 'Stop ' + sim.order.stop : 'Flat'}</p>
        ) : (
          <>
            <div className="cx-row">
              Per trade <b>{pct(policy?.risk_per_trade)}</b>
            </div>
            <div className="cx-row">
              Portfolio <b>{pct(policy?.max_portfolio_risk)}</b>
            </div>
            <div className="cx-row">
              Max positions <b>{policy?.max_open_positions ?? '—'}</b>
            </div>
            <div className="cx-row">
              Daily loss limit <b>{pct(policy?.max_daily_drawdown)}</b>
            </div>
            <div className="cx-row">
              Leverage cap <b>{policy?.max_leverage ?? '—'}×</b>
            </div>
            <p>{risk.data?.reason}</p>
            <a href="?section=risk">Risk controls ↗</a>
          </>
        )}
      </article>
    </>
  )
}

function System() {
  const { intel, health, replay, toggle } = useDesk()
  if (replay)
    return (
      <article>
        <h3>Sample replay</h3>
        <button className="cx-action" onClick={toggle}>
          Exit replay to inspect services
        </button>
      </article>
    )
  return (
    <>
      <article>
        <h3>Workers · {health.data?.status ?? 'Unknown'}</h3>
        {Object.entries(health.data?.workers ?? {}).map(([k, v]) => (
          <div key={k} className="cx-row">
            {k}
            <b className={v ? 'up' : 'down'}>{v ? 'Running' : 'Stopped'}</b>
          </div>
        ))}
        {health.isError && <p>Worker status unavailable.</p>}
      </article>
      <article>
        <h3>Model health</h3>
        {intel?.quant_models.map((m) => (
          <div className="cx-row" key={m.symbol}>
            {m.symbol}
            <b>{m.health}</b>
          </div>
        ))}
        {Object.entries(intel?.llm_health ?? {}).map(([k, v]) => (
          <div className="cx-row" key={k}>
            {k}
            <b>{v.status}</b>
          </div>
        ))}
        <a href="?section=ai">Models & token usage ↗</a>
      </article>
      <article className="wide">
        <h3>Operations</h3>
        <a href="?section=settings">Exchange & API settings ↗</a> · <a href="?section=logs">Audit log ↗</a> ·{' '}
        <a href="?section=intelligence">Shadow / OKX Demo ↗</a>
      </article>
    </>
  )
}

export default function DeskPages() {
  const { page, coin, sim, board } = useDesk()
  return (
    <main className="cx-page">
      <h1>
        {page}{' '}
        <small>
          {coin} / USDT · {board.data?.source ?? 'Unavailable'}
        </small>
      </h1>
      <div className="cx-grid">
        {page === 'Markets' ? (
          <Markets />
        ) : page === 'Research' ? (
          <Research key={coin} />
        ) : page === 'Quant Lab' ? (
          <Lab key={coin + sim.step} />
        ) : page === 'Portfolio' ? (
          <Portfolio />
        ) : page === 'Risk' ? (
          <Risk />
        ) : (
          <System />
        )}
      </div>
    </main>
  )
}
