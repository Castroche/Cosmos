# COSMOS 2.1 — isolated research foundation

Base: COSMOS 2.0 commit e594ebcb. This increment does not modify runtime decisions,
risk settings, credentials, execution, or live authorization.

Quant Lab retains the baseline and adds filtered momentum, trend alignment,
mean reversion and close-based range breakout. Candidate thresholds are fixed
research hypotheses. The new strategies may be flat. Stress holds the signal
path fixed and doubles costs; it does not retune. No automatic selection or
promotion is introduced. The lookback comparison remains training-only.

The period response now includes closed directional episodes, wins, losses,
break-even, win rate, profit factor, payoff ratio, mean net return, exposure,
and per-episode P&L attribution. These use the existing hourly rebalanced
exposure accounting (not fixed-quantity exchange fills); reversal closing
cost belongs to the previous episode. Undefined ratios are null. The original
equity curve is unchanged for baseline momentum. Funding, actual fill depth,
latency and liquidation are still excluded.

Historical AI replay remains a separate milestone: reuse DualLLMDecisionService
with an isolated virtual clock, chronological point-in-time MarketStateV2 and
QuantPrediction, immutable model/prompt versions, recorded learning availability,
simulated order/position state, bounded request budget and independent ledger.
Never invoke the production execution endpoint from research. Replaying a
current LLM on past data is retrospective evidence, not a genuinely prospective
test; recorded original decisions and prospective shadow tests must be labeled
separately. Do not fill missing market inputs with synthetic or current data.

The 500-hour local-cache path and 70/30 split remain for compatibility. A long
history, purged walk-forward, funding/carry and relative-value comparisons
require the existing archive/research services and dedicated integration.
No performance improvement is asserted before independent testing.

Run pytest backend/tests/test_terminal_research.py
backend/tests/test_terminal_strategy_lab.py and the frontend build in the
existing isolated preview environment. Compare the baseline with the original
report using identical frozen input and cost settings; do not retune on the
published holdout.
