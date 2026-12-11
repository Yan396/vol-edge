export interface VolSignal {
  ticker: string
  price: number
  atm_iv: number | null
  ivr: number | null
  ivp: number | null
  momentum_score: number
  iv_grade: string
  expected_move_pct: number
  expected_move_dollar: number
  straddle_cost_pct: number
  straddle_cost_dollar: number
  breakeven_up: number
  breakeven_down: number
  garch_rv: number | null
  spread_iv_rv: number | null
  vix_baseline: number
  net_edge: number | null
  signal: 'SELL_VOL' | 'BUY_VOL' | 'NEUTRAL' | 'NO_DATA' | string
  kelly_f: number
  half_kelly: number
  ou_multiplier: number
  final_size_pct: number
  skew_25d: number
  days_to_earnings: number | null
  earnings_flag: boolean
  expiry: string
  persistence: number
  iv_source: 'ibkr' | 'yfinance' | 'error' | string
  iv_timestamp?: string | null
  timestamp: string
  notes: string[]
  error?: string
}

export interface ScanResult {
  signals: VolSignal[]
  vix_baseline: number
  market_open?: boolean
  is_stale?: boolean
  scanned_at: string
  count: number
}

export interface AppSettings {
  ibkr_enabled: boolean
  ibkr_host: string
  ibkr_port: number
  ibkr_client_id: number
  sell_threshold: number
  buy_threshold: number
  earnings_buffer_days: number
  forecast_horizon: number
  portfolio_size: number
  feishu_webhook: string
  scan_push_enabled?: boolean
  iv_a_push_enabled?: boolean
  alert_mode?: boolean
  alert_sensitivity?: 'flip_only' | 'edge_every_scan' | string
  last_alert_sent?: string
  watchlist?: string[]
}

export interface VolSeriesPoint {
  date: string
  atm_iv: number
  garch_rv: number
}

export interface EdgeHistoryPoint {
  scanned_at: string
  net_edge: number | null
  signal?: string
}

export interface EarningsPlayRow {
  quarter: string
  actual_move_pct: number
  direction: 'UP' | 'DOWN' | string
}

export interface EarningsPlayData {
  eligible: boolean
  reason?: string
  ticker?: string
  days_to_earnings?: number | null
  implied_move_pct?: number
  implied_move_dollar?: number
  historical_rows?: EarningsPlayRow[]
  avg_historical_move_pct?: number
  max_historical_move_pct?: number
  beat_count?: number
  total_count?: number
  edge_assessment?: string
  directional_bias?: string
  up_count?: number
  down_count?: number
  base_rate_bullish_pct?: number
  skew_history_conflict?: boolean
  skew_history_conflict_note?: string
  otm_call_target?: number
  otm_put_target?: number
}

export interface MomentumBuyData {
  ticker: string
  iv_grade: string
  iv_color: 'teal' | 'yellow' | 'orange' | 'red' | string
  iv_advice: string
  ivr: number | null
  ivp: number | null
  atm_iv: number
  momentum_score: number
  direction: string
  rsi: number
  mom_5d: number
  mom_20d: number
  macd_hist: number
  macd_cross: 'bullish' | 'bearish' | string
  vol_ratio: number
  iv_score: number
  entry_score: number
  entry_rating: string
  strategy_suggestion: string
  strategy_color: 'teal' | 'yellow' | 'orange' | 'red' | 'gray' | string
  straddle_note?: string
  recommended_dte: number
  call_strike: number
  put_strike: number
  strike_note: string
  option_cost_pct: number
  option_cost_dollar: number
}

export interface MomentumHistoryPoint {
  timestamp: string
  entry_score: number
  momentum_score: number
  iv_score: number
  direction: string
  rsi: number
  mom_5d: number
  ivp: number
  volume_ratio: number
}
