import { pct, sign, useDesk, utc } from './desk'

export function Spark({ values = [], large = false }: { values?: number[]; large?: boolean }) {
  if (values.length < 2) return <span className="cx-empty">—</span>
  const min = Math.min(...values),
    range = Math.max(...values) - min
  const path = values
    .map((v, i) => [(i * 200) / (values.length - 1), range ? 56 - (52 * (v - min)) / range : 30].join(','))
    .join(' ')
  return (
    <svg
      aria-hidden="true"
      className={'cx-spark ' + (large ? 'large ' : '') + sign(values.at(-1)! - values[0])}
      viewBox="0 0 200 60"
      preserveAspectRatio="none"
    >
      <polygon fill="currentColor" opacity=".09" points={'0,60 ' + path + ' 200,60'} />
      <polyline
        points={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

export function Evidence() {
  const { thesis, quant, stats, state, replay, navigate, page } = useDesk()
  return (
    <div className="cx-pad">
      <h3>AI intelligence</h3>
      <p>
        {replay ? 'No AI calls during replay.' : (thesis?.statement ?? 'No active thesis for this instrument.')}
      </p>
      {!replay && (
        <>
          <div className="cx-row">
            Thesis <b>{thesis?.direction ?? '—'}</b>
          </div>
          <div className="cx-row">
            Regime <b>{state?.regime ?? '—'}</b>
          </div>
          <div className="cx-row">
            Model edge · 5m <b>{pct(quant?.expected_return_after_cost, 3)}</b>
          </div>
        </>
      )}
      {quant && <small>Expires {utc(quant.expires_at)} UTC</small>}
      <div className="cx-row">
        Momentum · 12H <b className={sign(stats?.momentum)}>{pct(stats?.momentum)}</b>
      </div>
      {page === 'Trade' && (
        <button className="cx-link" onClick={() => navigate('Research')}>
          View decision evidence ↗
        </button>
      )}
    </div>
  )
}
