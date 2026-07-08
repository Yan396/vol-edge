/** Column ids for scanner table header/cell tooltips */
export type ColumnTooltipId =
  | 'ticker'
  | 'price'
  | 'atm_iv'
  | 'ivr'
  | 'ivp'
  | 'momentum_score'
  | 'iv_grade'
  | 'garch_rv'
  | 'spread_iv_rv'
  | 'net_edge'
  | 'signal'
  | 'final_size_pct'
  | 'earnings'
  | 'expiry'
  | 'actions'

export const COLUMN_TOOLTIPS: Record<ColumnTooltipId, string> = {
  ticker: '股票/ETF 代码。',
  price: '当前最新股价。',
  atm_iv:
    '平值期权的隐含波动率（年化），针对所示到期日。市场对未来波动的定价。⚠️ 绝对值高 ≠ 期权贵；要和预测实际波动 (GARCH RV) 对比才知道贵不贵。',
  ivr:
    'IV Rank：当前 IV 在过去约一年（21 日实现波动率代理序列）高低区间中的位置（0% = 区间最低，100% = 最高）。看 IV 相对它自己历史的高低。',
  ivp:
    'IV Percentile：过去一年交易日里，有多少 % 的实现波动率代理低于当前 ATM IV。90% = 当前 IV 比一年里 90% 的日子都高 = 现在偏高。',
  momentum_score:
    '动量评分（0–100），基准 50。综合 RSI(14)、5 日/20 日收益率、MACD 柱线方向（牛/熊）、以及当日预估成交量相对 20 日均量。≥65 偏 CALL 方向，≤35 偏 PUT，中间为中性。',
  iv_grade:
    'IV$ 字母来自 IV Percentile（期权贵/便宜等级，非期限结构）：A（IVP<30%）便宜、B（<50%）公允、C（<70%）偏高、D 昂贵。表格只显示首字母 A/B/C/D。',
  garch_rv:
    'GJR-GARCH(1,1) 模型对未来窗口（默认约 12 个交易日）的条件波动率预测，年化 %。用来跟 ATM IV 对比的「公允波动」基准。',
  spread_iv_rv:
    '隐含波动率减 GARCH 预测实际波动率（ATM IV − GARCH RV）。正 = 期权定价高于预期波动（vol 贵 → 倾向 SELL VOL）；负 = 相对便宜（→ 倾向 BUY VOL）。',
  net_edge:
    'IV−RV 再减去动态 VIX baseline（%）。即 (ATM IV − GARCH RV) − VIX baseline。≥+5% → SELL VOL，≤−5% → BUY VOL，中间 NEUTRAL。',
  signal:
    'BUY VOL（期权相对预期波动便宜，考虑做多波动）／SELL VOL（期权贵，考虑做空波动）／NEUTRAL（无明显 edge）／NO DATA。⚠️ 这是波动率信号，不是方向（涨跌）信号——BUY VOL 不代表股票会涨。',
  final_size_pct:
    '建议仓位占比 %：半 Kelly（由 |net edge|/IV 估算胜率后计算）× OU 乘数。OU 乘数由 IV−RV 相对历史均值(8%)、标准差(6%) 的 z 分档：|z|>2.5→0.7×，|z|>1.5→1.1×，否则 1.4×。',
  earnings:
    '财报标记。「ERN Nd」= N 天后财报。财报前 IV 常飙升、财报后 IV crush，对 vol 交易很关键。',
  expiry: '用于拉取 ATM IV 并计算 IV/edge 的期权到期日。',
  actions: '操作：DETAIL（详情页）、ERN PLAY（财报专用 setup）、↻ Retry（该行无数据时重试）。',
}
