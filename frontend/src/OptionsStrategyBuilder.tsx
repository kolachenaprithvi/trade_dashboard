import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Save, Trash2 } from 'lucide-react'

type OptionType = 'CALL' | 'PUT'
type Action = 'BUY' | 'SELL'
type StrategyKind = 'CUSTOM' | 'BUY_CALL' | 'SELL_PUT' | 'BULL_CALL' | 'BULL_PUT' | 'CALL_RATIO_BACKSPREAD' | 'CALL_CONDOR' | 'CALL_BUTTERFLY' | 'LONG_SYNTHETIC' | 'BUY_PUT' | 'SELL_CALL' | 'BEAR_CALL' | 'BEAR_PUT' | 'PUT_RATIO_BACKSPREAD' | 'PUT_CONDOR' | 'PUT_BUTTERFLY' | 'SHORT_SYNTHETIC' | 'IRON_CONDOR' | 'IRON_BUTTERFLY' | 'LONG_STRADDLE' | 'SHORT_STRADDLE' | 'LONG_STRANGLE' | 'SHORT_STRANGLE'
type ChainRow = { strike_price?: number; call_options?: { instrument_key?: string; market_data?: { ltp?: number; bid_price?: number; ask_price?: number }; option_greeks?: { delta?: number; gamma?: number; theta?: number; vega?: number; iv?: number } }; put_options?: { instrument_key?: string; market_data?: { ltp?: number; bid_price?: number; ask_price?: number }; option_greeks?: { delta?: number; gamma?: number; theta?: number; vega?: number; iv?: number } } }
type Leg = { id: string; action: Action; type: OptionType; strike: string; premium: string; ratio: string }
type Structure = { version: 1; kind: StrategyKind; underlying: string; expiry: string; lots: number; lotSize: number; fees: number; legs: Array<{ action: Action; type: OptionType; strike: number; premium: number; ratio: number }> }
type SavedStrategy = { id: string; name: string; description: string; entry_rules: string; exit_rules: string; structure: Structure | null }
type Props = { apiBaseUrl: string; password: string; onUnauthorized: () => void; onRequestUnderlying: (symbol: string) => void; selected: string; expiry: string; setExpiry: (expiry: string) => void; spot?: number | null; chain: ChainRow[]; chainLoading: boolean; chainError: string; suggestedLotSize?: number }

const labels: Record<StrategyKind, string> = { CUSTOM: 'Custom multi-leg', BUY_CALL: 'Buy Call', SELL_PUT: 'Sell Put', BULL_CALL: 'Bull Call Spread', BULL_PUT: 'Bull Put Spread', CALL_RATIO_BACKSPREAD: 'Call Ratio Backspread', CALL_CONDOR: 'Call Condor', CALL_BUTTERFLY: 'Call Butterfly', LONG_SYNTHETIC: 'Long Synthetic Future', BUY_PUT: 'Buy Put', SELL_CALL: 'Sell Call', BEAR_CALL: 'Bear Call Spread', BEAR_PUT: 'Bear Put Spread', PUT_RATIO_BACKSPREAD: 'Put Ratio Backspread', PUT_CONDOR: 'Put Condor', PUT_BUTTERFLY: 'Put Butterfly', SHORT_SYNTHETIC: 'Short Synthetic Future', IRON_CONDOR: 'Iron Condor', IRON_BUTTERFLY: 'Iron Butterfly', LONG_STRADDLE: 'Long Straddle', SHORT_STRADDLE: 'Short Straddle', LONG_STRANGLE: 'Long Strangle', SHORT_STRANGLE: 'Short Strangle' }
type Category = 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'OTHERS'
const readyMade: Array<{ kind: StrategyKind; category: Category; glyph: string }> = [
  { kind: 'BUY_CALL', category: 'BULLISH', glyph: 'M30 36 L58 36 L82 14' }, { kind: 'SELL_PUT', category: 'BULLISH', glyph: 'M30 36 L58 36 L82 14' }, { kind: 'BULL_CALL', category: 'BULLISH', glyph: 'M30 36 L45 36 L68 14 L82 14' }, { kind: 'BULL_PUT', category: 'BULLISH', glyph: 'M30 14 L45 14 L68 36 L82 36' }, { kind: 'CALL_RATIO_BACKSPREAD', category: 'BULLISH', glyph: 'M30 36 L50 36 L60 44 L82 12' }, { kind: 'CALL_CONDOR', category: 'BULLISH', glyph: 'M30 36 L42 36 L50 16 L65 16 L74 36 L82 36' },
  { kind: 'SELL_CALL', category: 'BEARISH', glyph: 'M30 14 L58 14 L82 36' }, { kind: 'BUY_PUT', category: 'BEARISH', glyph: 'M30 14 L58 14 L82 36' }, { kind: 'BEAR_CALL', category: 'BEARISH', glyph: 'M30 14 L45 14 L68 36 L82 36' }, { kind: 'BEAR_PUT', category: 'BEARISH', glyph: 'M30 36 L45 36 L68 14 L82 14' }, { kind: 'PUT_RATIO_BACKSPREAD', category: 'BEARISH', glyph: 'M30 12 L52 44 L62 36 L82 36' }, { kind: 'PUT_CONDOR', category: 'BEARISH', glyph: 'M30 36 L42 36 L50 16 L65 16 L74 36 L82 36' },
  { kind: 'IRON_CONDOR', category: 'NEUTRAL', glyph: 'M30 36 L42 36 L50 16 L65 16 L74 36 L82 36' }, { kind: 'IRON_BUTTERFLY', category: 'NEUTRAL', glyph: 'M30 36 L55 14 L82 36' }, { kind: 'CALL_BUTTERFLY', category: 'NEUTRAL', glyph: 'M30 36 L55 14 L82 36' }, { kind: 'PUT_BUTTERFLY', category: 'NEUTRAL', glyph: 'M30 36 L55 14 L82 36' }, { kind: 'LONG_STRADDLE', category: 'NEUTRAL', glyph: 'M30 36 L52 14 L60 14 L82 36' }, { kind: 'SHORT_STRADDLE', category: 'NEUTRAL', glyph: 'M30 14 L52 36 L60 36 L82 14' }, { kind: 'LONG_STRANGLE', category: 'NEUTRAL', glyph: 'M30 36 L45 36 L58 16 L68 36 L82 36' }, { kind: 'SHORT_STRANGLE', category: 'NEUTRAL', glyph: 'M30 16 L45 16 L58 36 L68 16 L82 16' },
  { kind: 'LONG_SYNTHETIC', category: 'OTHERS', glyph: 'M30 36 L82 14' }, { kind: 'SHORT_SYNTHETIC', category: 'OTHERS', glyph: 'M30 14 L82 36' },
]
const currency = (value: number | null) => value == null || !Number.isFinite(value) ? '—' : `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const legId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`
const numeric = (value: string, fallback = 0) => Number.isFinite(Number(value)) && value !== '' ? Number(value) : fallback

function premiumAt(chain: ChainRow[], type: OptionType, action: Action, strike: number) {
  const row = chain.find(item => item.strike_price === strike)
  const market = type === 'CALL' ? row?.call_options?.market_data : row?.put_options?.market_data
  const quote = action === 'BUY' ? market?.ask_price : market?.bid_price
  return quote != null && Number.isFinite(quote) && quote > 0 ? String(quote) : ''
}

function makeLeg(chain: ChainRow[], action: Action, type: OptionType, strike: number): Leg {
  return { id: legId(), action, type, strike: String(strike), premium: premiumAt(chain, type, action, strike), ratio: '1' }
}

function blankLeg(action: Action, type: OptionType): Leg {
  return { id: legId(), action, type, strike: '', premium: '', ratio: '1' }
}

function buildPreset(kind: StrategyKind, chain: ChainRow[], spot?: number | null): Leg[] {
  const strikes = chain.map(row => row.strike_price).filter((value): value is number => value != null).sort((a, b) => a - b)
  if (!strikes.length) {
    const blanks: Record<StrategyKind, Array<[Action, OptionType]>> = {
      CUSTOM: [['BUY', 'CALL'], ['SELL', 'CALL']], BUY_CALL: [['BUY', 'CALL']], SELL_PUT: [['SELL', 'PUT']], BULL_CALL: [['BUY', 'CALL'], ['SELL', 'CALL']], BULL_PUT: [['SELL', 'PUT'], ['BUY', 'PUT']], CALL_RATIO_BACKSPREAD: [['SELL', 'CALL'], ['BUY', 'CALL']], CALL_CONDOR: [['BUY', 'CALL'], ['SELL', 'CALL'], ['SELL', 'CALL'], ['BUY', 'CALL']], CALL_BUTTERFLY: [['BUY', 'CALL'], ['SELL', 'CALL'], ['SELL', 'CALL']], LONG_SYNTHETIC: [['BUY', 'CALL'], ['SELL', 'PUT']], BUY_PUT: [['BUY', 'PUT']], SELL_CALL: [['SELL', 'CALL']], BEAR_CALL: [['SELL', 'CALL'], ['BUY', 'CALL']], BEAR_PUT: [['BUY', 'PUT'], ['SELL', 'PUT']], PUT_RATIO_BACKSPREAD: [['SELL', 'PUT'], ['BUY', 'PUT']], PUT_CONDOR: [['BUY', 'PUT'], ['SELL', 'PUT'], ['SELL', 'PUT'], ['BUY', 'PUT']], PUT_BUTTERFLY: [['BUY', 'PUT'], ['SELL', 'PUT'], ['SELL', 'PUT']], SHORT_SYNTHETIC: [['SELL', 'CALL'], ['BUY', 'PUT']], IRON_CONDOR: [['BUY', 'PUT'], ['SELL', 'PUT'], ['SELL', 'CALL'], ['BUY', 'CALL']], IRON_BUTTERFLY: [['BUY', 'PUT'], ['SELL', 'PUT'], ['SELL', 'CALL'], ['BUY', 'CALL']], LONG_STRADDLE: [['BUY', 'CALL'], ['BUY', 'PUT']], SHORT_STRADDLE: [['SELL', 'CALL'], ['SELL', 'PUT']], LONG_STRANGLE: [['BUY', 'PUT'], ['BUY', 'CALL']], SHORT_STRANGLE: [['SELL', 'PUT'], ['SELL', 'CALL']],
    }
    return (blanks[kind] || blanks.CUSTOM).map(([action, type]) => blankLeg(action, type))
  }
  const atmIndex = strikes.reduce((best, value, index) => Math.abs(value - (spot ?? strikes[0])) < Math.abs(strikes[best] - (spot ?? strikes[0])) ? index : best, 0)
  const at = (offset: number) => strikes[Math.max(0, Math.min(strikes.length - 1, atmIndex + offset))]
  if (kind === 'BUY_CALL') return [makeLeg(chain, 'BUY', 'CALL', at(0))]
  if (kind === 'SELL_PUT') return [makeLeg(chain, 'SELL', 'PUT', at(-1))]
  if (kind === 'SELL_CALL') return [makeLeg(chain, 'SELL', 'CALL', at(1))]
  if (kind === 'BUY_PUT') return [makeLeg(chain, 'BUY', 'PUT', at(0))]
  if (kind === 'BULL_CALL') return [makeLeg(chain, 'BUY', 'CALL', at(0)), makeLeg(chain, 'SELL', 'CALL', at(2))]
  if (kind === 'BEAR_CALL') return [makeLeg(chain, 'SELL', 'CALL', at(0)), makeLeg(chain, 'BUY', 'CALL', at(2))]
  if (kind === 'BEAR_PUT') return [makeLeg(chain, 'BUY', 'PUT', at(0)), makeLeg(chain, 'SELL', 'PUT', at(-2))]
  if (kind === 'BULL_PUT') return [makeLeg(chain, 'SELL', 'PUT', at(0)), makeLeg(chain, 'BUY', 'PUT', at(-2))]
  if (kind === 'CALL_RATIO_BACKSPREAD') return [makeLeg(chain, 'SELL', 'CALL', at(0)), { ...makeLeg(chain, 'BUY', 'CALL', at(2)), ratio: '2' }]
  if (kind === 'PUT_RATIO_BACKSPREAD') return [makeLeg(chain, 'SELL', 'PUT', at(0)), { ...makeLeg(chain, 'BUY', 'PUT', at(-2)), ratio: '2' }]
  if (kind === 'CALL_CONDOR') return [makeLeg(chain, 'BUY', 'CALL', at(-4)), makeLeg(chain, 'SELL', 'CALL', at(-2)), makeLeg(chain, 'SELL', 'CALL', at(2)), makeLeg(chain, 'BUY', 'CALL', at(4))]
  if (kind === 'PUT_CONDOR') return [makeLeg(chain, 'BUY', 'PUT', at(4)), makeLeg(chain, 'SELL', 'PUT', at(2)), makeLeg(chain, 'SELL', 'PUT', at(-2)), makeLeg(chain, 'BUY', 'PUT', at(-4))]
  if (kind === 'CALL_BUTTERFLY') return [makeLeg(chain, 'BUY', 'CALL', at(-2)), { ...makeLeg(chain, 'SELL', 'CALL', at(0)), ratio: '2' }, makeLeg(chain, 'BUY', 'CALL', at(2))]
  if (kind === 'PUT_BUTTERFLY') return [makeLeg(chain, 'BUY', 'PUT', at(2)), { ...makeLeg(chain, 'SELL', 'PUT', at(0)), ratio: '2' }, makeLeg(chain, 'BUY', 'PUT', at(-2))]
  if (kind === 'LONG_SYNTHETIC') return [makeLeg(chain, 'BUY', 'CALL', at(0)), makeLeg(chain, 'SELL', 'PUT', at(0))]
  if (kind === 'SHORT_SYNTHETIC') return [makeLeg(chain, 'SELL', 'CALL', at(0)), makeLeg(chain, 'BUY', 'PUT', at(0))]
  if (kind === 'LONG_STRADDLE') return [makeLeg(chain, 'BUY', 'CALL', at(0)), makeLeg(chain, 'BUY', 'PUT', at(0))]
  if (kind === 'SHORT_STRADDLE') return [makeLeg(chain, 'SELL', 'CALL', at(0)), makeLeg(chain, 'SELL', 'PUT', at(0))]
  if (kind === 'LONG_STRANGLE') return [makeLeg(chain, 'BUY', 'PUT', at(-2)), makeLeg(chain, 'BUY', 'CALL', at(2))]
  if (kind === 'SHORT_STRANGLE') return [makeLeg(chain, 'SELL', 'PUT', at(-2)), makeLeg(chain, 'SELL', 'CALL', at(2))]
  if (kind === 'IRON_BUTTERFLY') return [makeLeg(chain, 'BUY', 'PUT', at(-2)), makeLeg(chain, 'SELL', 'PUT', at(0)), makeLeg(chain, 'SELL', 'CALL', at(0)), makeLeg(chain, 'BUY', 'CALL', at(2))]
  if (kind === 'IRON_CONDOR') return [makeLeg(chain, 'BUY', 'PUT', at(-4)), makeLeg(chain, 'SELL', 'PUT', at(-2)), makeLeg(chain, 'SELL', 'CALL', at(2)), makeLeg(chain, 'BUY', 'CALL', at(4))]
  return [makeLeg(chain, 'BUY', 'CALL', at(0)), makeLeg(chain, 'SELL', 'CALL', at(2))]
}

function payoffAt(price: number, legs: Leg[], multiplier: number, fees: number) {
  const value = legs.reduce((total, leg) => {
    const strike = numeric(leg.strike), premium = numeric(leg.premium), ratio = numeric(leg.ratio)
    const intrinsic = leg.type === 'CALL' ? Math.max(price - strike, 0) : Math.max(strike - price, 0)
    return total + (leg.action === 'BUY' ? intrinsic - premium : premium - intrinsic) * ratio * multiplier
  }, 0)
  return value - fees
}

function payoffStats(legs: Leg[], lotSize: number, lots: number, fees: number) {
  const multiplier = lotSize * lots
  const strikes = [...new Set(legs.map(leg => numeric(leg.strike)).filter(value => value >= 0))].sort((a, b) => a - b)
  const pivots = [...new Set([0, ...strikes])]
  const values = pivots.map(price => ({ price, pnl: payoffAt(price, legs, multiplier, fees) }))
  const roots: number[] = []
  for (let index = 0; index < values.length - 1; index += 1) {
    const left = values[index], right = values[index + 1]
    if (left.pnl === 0) roots.push(left.price)
    else if ((left.pnl < 0 && right.pnl > 0) || (left.pnl > 0 && right.pnl < 0)) {
      roots.push(left.price + (right.price - left.price) * (-left.pnl / (right.pnl - left.pnl)))
    }
  }
  const last = values[values.length - 1]
  if (last?.pnl === 0 && values.length > 1) roots.push(last.price)
  const callSlope = legs.reduce((sum, leg) => leg.type === 'CALL' ? sum + (leg.action === 'BUY' ? 1 : -1) * numeric(leg.ratio) * multiplier : sum, 0)
  if (last && Math.abs(callSlope) > 1e-8) {
    const tailRoot = last.price - last.pnl / callSlope
    if (tailRoot > last.price) roots.push(tailRoot)
  }
  const maxPnl = Math.max(...values.map(value => value.pnl))
  const minPnl = Math.min(...values.map(value => value.pnl))
  const netCashFlow = legs.reduce((sum, leg) => sum + (leg.action === 'BUY' ? -1 : 1) * numeric(leg.premium) * numeric(leg.ratio) * multiplier, 0)
  return {
    breakEvens: [...new Set(roots.filter(value => Number.isFinite(value) && value >= 0).map(value => Math.round(value * 100) / 100))].sort((a, b) => a - b),
    maxGain: callSlope > 1e-8 ? Infinity : maxPnl,
    maxLoss: callSlope < -1e-8 ? Infinity : Math.max(0, -minPnl),
    netCashFlow,
  }
}

function PayoffChart({ legs, spot, lotSize, lots, fees }: { legs: Leg[]; spot?: number | null; lotSize: number; lots: number; fees: number }) {
  const [hover, setHover] = useState<{ price: number; pnl: number; x: number; y: number } | null>(null)
  const chart = useMemo(() => {
    const valid = legs.filter(leg => numeric(leg.strike) > 0 && numeric(leg.premium) > 0 && numeric(leg.ratio) > 0)
    if (!valid.length) return null
    const strikes = valid.map(leg => numeric(leg.strike))
    const minStrike = Math.min(...strikes), maxStrike = Math.max(...strikes)
    const width = Math.max(maxStrike - minStrike, spot ? spot * 0.08 : 100, 50)
    const low = Math.max(0, Math.min(minStrike, spot ?? minStrike) - width * 0.6)
    const high = Math.max(maxStrike, spot ?? maxStrike) + width * 0.6
    const raw = Array.from({ length: 81 }, (_, index) => {
      const price = low + (high - low) * index / 80
      return { price, pnl: payoffAt(price, valid, lotSize * lots, fees) }
    })
    const values = raw.map(item => item.pnl)
    const min = Math.min(...values, 0), max = Math.max(...values, 0)
    const pad = Math.max((max - min) * 0.08, 1)
    const yMin = min - pad, yMax = max + pad
    const x = (price: number) => 46 + (price - low) / (high - low) * 650
    const y = (pnl: number) => 20 + (yMax - pnl) / (yMax - yMin) * 178
    return { low, high, x, y, raw, zeroY: y(0), points: raw.map(item => `${x(item.price)},${y(item.pnl)}`).join(' '), min, max }
  }, [legs, spot, lotSize, lots, fees])
  if (!chart) return <div className="builder-chart-empty">Select an option chain with available quotes and enter strikes to see its expiry payoff.</div>
  return <div className="builder-chart-wrap"><div className="builder-chart-tooltip" aria-live="polite">{hover ? <><span>UNDERLYING PRICE <strong>{currency(hover.price)}</strong></span><span>ESTIMATED EXPIRY P&amp;L <strong className={hover.pnl >= 0 ? 'up' : 'down'}>{currency(hover.pnl)}</strong></span></> : <span>Hover or tap the payoff line to inspect price and P&amp;L.</span>}</div><svg className="builder-chart" viewBox="0 0 720 235" role="img" aria-label="Estimated spread profit and loss at expiry by underlying price" onPointerLeave={() => setHover(null)} onPointerMove={event => { const rect = event.currentTarget.getBoundingClientRect(); const graphX = Math.max(46, Math.min(696, (event.clientX - rect.left) / rect.width * 720)); const index = Math.max(0, Math.min(chart.raw.length - 1, Math.round((graphX - 46) / 650 * (chart.raw.length - 1)))); const point = chart.raw[index]; setHover({ price: point.price, pnl: payoffAt(point.price, legs, lotSize * lots, fees), x: graphX, y: chart.y(point.pnl) }) }}><line x1="46" x2="696" y1={chart.zeroY} y2={chart.zeroY} className="payoff-zero"/><line x1="46" x2="46" y1="20" y2="198" className="payoff-axis"/><polyline points={chart.points} className="payoff-line" fill="none"/><rect x="46" y="20" width="650" height="178" className="payoff-hover-target"/><polyline points={chart.points} className="payoff-line payoff-line-hit" fill="none"/><line x1="46" x2="696" y1={chart.zeroY} y2={chart.zeroY} className="payoff-zero"/>{hover && <><line x1={hover.x} x2={hover.x} y1="20" y2="198" className="payoff-hover-guide"/><circle cx={hover.x} cy={hover.y} r="5" className="payoff-hover-dot"/></>}{spot != null && spot >= chart.low && spot <= chart.high && <line x1={chart.x(spot)} x2={chart.x(spot)} y1="20" y2="198" className="payoff-spot"/>}<text x="46" y="220" className="payoff-label">{currency(chart.low)}</text><text x="696" y="220" textAnchor="end" className="payoff-label">{currency(chart.high)}</text><text x="8" y="28" className="payoff-label">P&amp;L</text><text x="690" y="14" textAnchor="end" className="payoff-label">Underlying at expiry</text></svg><div className="builder-chart-range">Visible range: {currency(chart.min)} to {currency(chart.max)} · Dashed marker: current spot</div></div>
}

export default function OptionsStrategyBuilder({ apiBaseUrl, password, onUnauthorized, onRequestUnderlying, selected, expiry, setExpiry, spot, chain, chainLoading, chainError, suggestedLotSize }: Props) {
  const [kind, setKind] = useState<StrategyKind>('BULL_CALL')
  const [legs, setLegs] = useState<Leg[]>([])
  const [lots, setLots] = useState('1')
  const [lotSize, setLotSize] = useState('1')
  const [fees, setFees] = useState('0')
  const [templateName, setTemplateName] = useState('')
  const [templateDescription, setTemplateDescription] = useState('')
  const [saved, setSaved] = useState<SavedStrategy[]>([])
  const [libraryTab, setLibraryTab] = useState<'READY_MADE' | 'SAVED'>('READY_MADE')
  const [category, setCategory] = useState<Category>('BULLISH')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [analysisTab, setAnalysisTab] = useState<'PAYOFF' | 'TABLE' | 'GREEKS' | 'STRATEGY'>('PAYOFF')
  const [marginEstimate, setMarginEstimate] = useState<{ requiredMargin: number; finalMargin: number; asOf?: string } | null>(null)
  const [accountMargin, setAccountMargin] = useState<{ availableToTrade: number; cashAvailable?: number | null; pledgeAvailable?: number | null; marginUsed?: number | null } | null>(null)
  const [accountMarginError, setAccountMarginError] = useState('')
  const [accountMarginLoading, setAccountMarginLoading] = useState(false)
  const [marginLoading, setMarginLoading] = useState(false)
  const [marginError, setMarginError] = useState('')
  const [pendingTemplate, setPendingTemplate] = useState<SavedStrategy | null>(null)
  const pendingLoadStarted = useRef(false)
  const previousUnderlying = useRef(selected)
  const strikes = useMemo(() => chain.map(row => row.strike_price).filter((value): value is number => value != null).sort((a, b) => a - b), [chain])
  const safeLots = Math.max(1, Math.min(1000, Math.floor(numeric(lots, 1))))
  const safeLotSize = Math.max(1, Math.min(1_000_000, Math.floor(numeric(lotSize, 1))))
  const stats = useMemo(() => payoffStats(legs, safeLotSize, safeLots, Math.max(0, numeric(fees))), [legs, safeLotSize, safeLots, fees])
  const liveValues = useMemo(() => {
    if (spot == null || !legs.length) return null
    let marketValue = 0, intrinsicValue = 0, missingQuote = false
    const multiplier = safeLotSize * safeLots
    for (const leg of legs) {
      const row = chain.find(item => item.strike_price === numeric(leg.strike))
      const side = leg.type === 'CALL' ? row?.call_options : row?.put_options
      const ltp = side?.market_data?.ltp
      if (ltp == null) { missingQuote = true; continue }
      const sign = leg.action === 'BUY' ? 1 : -1
      const intrinsic = leg.type === 'CALL' ? Math.max(spot - numeric(leg.strike), 0) : Math.max(numeric(leg.strike) - spot, 0)
      marketValue += sign * ltp * numeric(leg.ratio) * multiplier
      intrinsicValue += sign * intrinsic * numeric(leg.ratio) * multiplier
    }
    return missingQuote ? null : { marketValue, intrinsicValue, timeValue: marketValue - intrinsicValue }
  }, [chain, legs, safeLotSize, safeLots, spot])
  const request = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(`${apiBaseUrl}${path}`, { ...init, headers: { 'X-Dashboard-Password': password, 'Content-Type': 'application/json', ...(init?.headers || {}) } })
    const body = await response.json().catch(() => ({})) as { detail?: unknown }
    if (response.status === 401) { onUnauthorized(); throw new Error('Dashboard access expired. Unlock it again to continue.') }
    if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : `Strategy API returned HTTP ${response.status}.`)
    return body as T
  }, [apiBaseUrl, onUnauthorized, password])

  const marginInstruments = useMemo(() => legs.map(leg => {
    const row = chain.find(item => item.strike_price === numeric(leg.strike))
    const option = leg.type === 'CALL' ? row?.call_options : row?.put_options
    return { instrument_key: option?.instrument_key || '', quantity: Math.round(safeLotSize * safeLots * numeric(leg.ratio)), transaction_type: leg.action, product: 'D' as const }
  }), [chain, legs, safeLotSize, safeLots])
  const marginSignature = JSON.stringify(marginInstruments)
  const canEstimateMargin = marginInstruments.length > 0 && marginInstruments.every(item => item.instrument_key && item.quantity > 0)
  useEffect(() => {
    if (!password || !canEstimateMargin) { setMarginEstimate(null); setMarginError(''); setMarginLoading(false); return }
    let live = true
    const timer = window.setTimeout(() => {
      setMarginLoading(true); setMarginError('')
      request<{ requiredMargin?: number; finalMargin?: number; asOf?: string }>('/api/option-margin', { method: 'POST', body: JSON.stringify({ instruments: marginInstruments }) })
        .then(result => {
          if (!live) return
          if (typeof result.requiredMargin !== 'number' || typeof result.finalMargin !== 'number' || !Number.isFinite(result.requiredMargin) || !Number.isFinite(result.finalMargin)) throw new Error('Upstox returned no margin estimate for this strategy.')
          setMarginEstimate({ requiredMargin: result.requiredMargin, finalMargin: result.finalMargin, asOf: result.asOf })
        })
        .catch(caught => { if (live) { setMarginEstimate(null); setMarginError(caught instanceof Error ? caught.message : 'Margin estimate is unavailable.') } })
        .finally(() => { if (live) setMarginLoading(false) })
    }, 400)
    return () => { live = false; window.clearTimeout(timer) }
  }, [canEstimateMargin, marginSignature, password, request])
  useEffect(() => {
    if (!password) { setAccountMargin(null); setAccountMarginError(''); setAccountMarginLoading(false); return }
    let live = true
    setAccountMarginLoading(true); setAccountMarginError('')
    request<{ availableToTrade?: number; cashAvailable?: number; pledgeAvailable?: number; marginUsed?: number }>('/api/account-margin')
      .then(result => {
        if (!live) return
        if (typeof result.availableToTrade !== 'number' || !Number.isFinite(result.availableToTrade)) throw new Error('Upstox returned no available-to-trade balance.')
        setAccountMargin({ availableToTrade: result.availableToTrade, cashAvailable: result.cashAvailable, pledgeAvailable: result.pledgeAvailable, marginUsed: result.marginUsed })
      })
      .catch(caught => { if (live) { setAccountMargin(null); setAccountMarginError(caught instanceof Error ? caught.message : 'Account margin is unavailable.') } })
      .finally(() => { if (live) setAccountMarginLoading(false) })
    return () => { live = false }
  }, [password, request])

  useEffect(() => {
    if (previousUnderlying.current !== selected) {
      previousUnderlying.current = selected
      setLegs([])
      setError('')
      setMessage('')
    }
  }, [selected])
  useEffect(() => {
    if (!strikes.length) return
    setLegs(current => current.length
      ? current.every(leg => !leg.strike && !leg.premium) ? buildPreset(kind, chain, spot) : current
      : buildPreset(kind, chain, spot))
  }, [chain, kind, spot, strikes])
  useEffect(() => { setLotSize(String(suggestedLotSize && Number.isFinite(suggestedLotSize) ? suggestedLotSize : 1)) }, [suggestedLotSize, selected])
  useEffect(() => {
    if (!password) return
    request<{ strategies: SavedStrategy[] }>('/api/paper-trading/strategies').then(result => setSaved(result.strategies)).catch(caught => setError(caught instanceof Error ? caught.message : 'Could not load saved strategies.'))
  }, [password, request])

  const setLeg = (id: string, patch: Partial<Leg>) => setLegs(current => current.map(leg => leg.id === id ? { ...leg, ...patch } : leg))
  const updateKind = (value: StrategyKind) => { setKind(value); setLegs(buildPreset(value, chain, spot)); setMessage(''); setError('') }
  const addLeg = () => {
    const strike = strikes.length ? strikes.reduce((best, value) => Math.abs(value - (spot ?? strikes[0])) < Math.abs(best - (spot ?? strikes[0])) ? value : best, strikes[0]) : null
    setLegs(current => current.length >= 8 ? current : [...current, strike == null ? blankLeg('BUY', 'CALL') : makeLeg(chain, 'BUY', 'CALL', strike)])
    setKind('CUSTOM')
  }
  const applyTemplate = (item: SavedStrategy) => {
    if (!item.structure) return
    if (item.structure.expiry) setExpiry(item.structure.expiry)
    setKind(item.structure.kind || 'CUSTOM')
    setLots(String(item.structure.lots || 1)); setLotSize(String(item.structure.lotSize || 1)); setFees(String(item.structure.fees || 0))
    setLegs(item.structure.legs.map(leg => ({ id: legId(), ...leg, strike: String(leg.strike), premium: premiumAt(chain, leg.type, leg.action, leg.strike) || String(leg.premium), ratio: String(leg.ratio) })))
    setMessage(`Loaded “${item.name}”. Verify the latest expiry and quotes before using the chart.`); setError('')
  }
  const loadTemplate = (item: SavedStrategy) => {
    setError(''); setMessage('')
    if (!item?.structure) { setError('This saved item contains text rules only. Choose a saved builder template.'); return }
    if (item.structure.underlying !== selected) {
      pendingLoadStarted.current = false
      setPendingTemplate(item)
      if (item.structure.expiry) setExpiry(item.structure.expiry)
      setMessage(`Switching to ${item.structure.underlying} and loading its option chain…`)
      onRequestUnderlying(item.structure.underlying)
      return
    }
    pendingLoadStarted.current = false; setPendingTemplate(null)
    applyTemplate(item)
  }
  useEffect(() => {
    const structure = pendingTemplate?.structure
    if (!structure || selected !== structure.underlying) return
    if (chainLoading) { pendingLoadStarted.current = true; return }
    if (!pendingLoadStarted.current) return
    if (chainError || !chain.length) {
      setError(`Could not load ${structure.underlying} contracts for this saved setup${chainError ? `: ${chainError}` : '.'}`)
      setPendingTemplate(null); pendingLoadStarted.current = false
      return
    }
    applyTemplate(pendingTemplate)
    setPendingTemplate(null); pendingLoadStarted.current = false
  }, [pendingTemplate, selected, chain, chainLoading, chainError])
  const saveTemplate = async () => {
    if (!templateName.trim()) { setError('Enter a name for this strategy template.'); return }
    if (legs.length < 1 || legs.some(leg => numeric(leg.strike) <= 0 || numeric(leg.premium) <= 0 || numeric(leg.ratio) <= 0)) { setError('Enter a valid strike, premium, and leg ratio for every leg.'); return }
    setBusy(true); setError(''); setMessage('')
    const structure: Structure = { version: 1, kind, underlying: selected, expiry, lots: safeLots, lotSize: safeLotSize, fees: Math.max(0, numeric(fees)), legs: legs.map(leg => ({ action: leg.action, type: leg.type, strike: numeric(leg.strike), premium: numeric(leg.premium), ratio: numeric(leg.ratio) })) }
    try {
      const created = await request<SavedStrategy>('/api/paper-trading/strategies', { method: 'POST', body: JSON.stringify({ name: templateName.trim(), description: templateDescription.trim() || labels[kind], entry_rules: '', exit_rules: '', structure }) })
      setSaved(current => [...current, created].sort((a, b) => a.name.localeCompare(b.name)))
      setLibraryTab('SAVED'); setTemplateName(''); setTemplateDescription(''); setMessage(`Saved “${created.name}” to the paper-trading strategy library.`)
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save this strategy template.') }
    finally { setBusy(false) }
  }
  const validStructureLegs = legs.length > 0 && legs.every(leg => numeric(leg.strike) > 0 && numeric(leg.ratio) > 0)
  const validLegs = validStructureLegs && legs.every(leg => numeric(leg.premium) > 0)
  const recordPaperTrade = async () => {
    if (!templateName.trim()) { setError('Name this setup before recording it as a paper trade.'); return }
    if (!validStructureLegs) { setError('Every leg needs a valid strike and ratio before recording the paper trade.'); return }
    setBusy(true); setError(''); setMessage('')
    const structure: Structure = { version: 1, kind, underlying: selected, expiry, lots: safeLots, lotSize: safeLotSize, fees: Math.max(0, numeric(fees)), legs: legs.map(leg => ({ action: leg.action, type: leg.type, strike: numeric(leg.strike), premium: numeric(leg.premium), ratio: numeric(leg.ratio) })) }
    const existing = saved.find(item => item.name.toLocaleLowerCase() === templateName.trim().toLocaleLowerCase())
    const sameStructure = (left: Structure | null | undefined, right: Structure) => !!left
      && left.kind === right.kind && left.underlying === right.underlying && left.expiry === right.expiry
      && left.lots === right.lots && left.lotSize === right.lotSize
      && left.legs.length === right.legs.length
      && left.legs.every((leg, index) => {
        const next = right.legs[index]
        return leg.action === next.action && leg.type === next.type && leg.strike === next.strike && leg.ratio === next.ratio
      })
    try {
      let strategy = existing
      if (strategy && !sameStructure(strategy.structure, structure)) {
        throw new Error('A saved strategy already uses this name with different legs. Change the name to save this setup separately.')
      }
      if (!strategy) {
        strategy = await request<SavedStrategy>('/api/paper-trading/strategies', { method: 'POST', body: JSON.stringify({ name: templateName.trim(), description: templateDescription.trim() || labels[kind], entry_rules: '', exit_rules: '', structure }) })
        setSaved(current => [...current, strategy as SavedStrategy].sort((a, b) => a.name.localeCompare(b.name)))
      }
      const legSummary = legs.map(leg => `${leg.action} ${numeric(leg.ratio)}× ${numeric(leg.strike)} ${leg.type === 'CALL' ? 'CE' : 'PE'}`).join('; ')
      await request('/api/paper-trading', { method: 'POST', body: JSON.stringify({
        strategy: strategy.name,
        instrument: `${selected} options · ${expiry.replace(/_/g, ' ')}`,
        quantity: safeLots,
        multiplier: safeLotSize,
        fees: Math.max(0, numeric(fees)),
        underlying: selected,
        expiry,
        legs: structure.legs.map(({ action, type, strike, ratio }) => ({ action, type, strike, ratio })),
        notes: `Entry legs: ${legSummary}. Entry premiums are captured from the latest Upstox option-chain snapshot; exit premiums are fetched from a fresh Upstox snapshot when closed.`,
      }) })
      setMessage(`Saved “${strategy.name}” and captured fresh option quotes for the paper position. No broker order was placed; review it in Paper Trading.`)
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not record this paper trade.') }
    finally { setBusy(false) }
  }
  const payoffPrices = useMemo(() => {
    const base = spot ?? legs.reduce((sum, leg) => sum + numeric(leg.strike), 0) / Math.max(legs.length, 1)
    return [...new Set([0.8, 0.9, 0.95, 1, 1.05, 1.1, 1.2].map(factor => Math.round(base * factor * 100) / 100).concat(legs.map(leg => numeric(leg.strike))).filter(price => price >= 0))].sort((a, b) => a - b)
  }, [legs, spot])
  const greeks = useMemo(() => {
    const keys = ['delta', 'gamma', 'theta', 'vega'] as const
    const totals: Record<string, number | null> = { delta: 0, gamma: 0, theta: 0, vega: 0 }
    for (const leg of legs) {
      const row = chain.find(item => item.strike_price === numeric(leg.strike))
      const option = leg.type === 'CALL' ? row?.call_options : row?.put_options
      const sign = leg.action === 'BUY' ? 1 : -1
      for (const key of keys) {
        const value = option?.option_greeks?.[key]
        if (value == null) totals[key] = null
        else if (totals[key] != null) totals[key] = totals[key]! + sign * value * numeric(leg.ratio) * safeLotSize * safeLots
      }
    }
    return totals
  }, [chain, legs, safeLotSize, safeLots])

  return <div className="panel module-panel option-builder">
    <div className="panel-heading"><div><span className="eyebrow-small">MULTI-LEG STRATEGY BUILDER</span><h2>Build an options position</h2><p>Model any listed call/put combination, including spreads, iron condors, and custom multi-leg setups.</p></div><span className="unavailable-pill">{chainLoading ? 'LOADING CHAIN' : chain.length ? `${selected} · ${expiry.replace(/_/g, ' ')}` : 'NO LIVE CHAIN'}</span></div>
    {chainError && <div className="inline-error">{chainError}</div>}
    {!chain.length && !chainLoading && <div className="builder-empty">No verified option-chain strikes are available. Configure the Upstox connection and select NIFTY or BANK NIFTY. Prices are never filled with sample data.</div>}
    <div className="builder-workspace">
    <div className="builder-left-pane">
    <div className="builder-top-controls">
      <label>STRATEGY SHAPE<select value={kind} onChange={event => updateKind(event.target.value as StrategyKind)}>{Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label>EXPIRY<select value={expiry} onChange={event => setExpiry(event.target.value)}><option value="current_week">Current week</option><option value="next_week">Next week</option><option value="current_month">Current month</option><option value="next_month">Next month</option></select></label>
      <label>LOTS<input type="number" min="1" max="1000" step="1" value={lots} onChange={event => setLots(event.target.value)}/></label>
      <label>CONTRACT LOT SIZE<input type="number" min="1" max="1000000" step="1" value={lotSize} onChange={event => setLotSize(event.target.value)}/></label>
      <label>ESTIMATED TOTAL FEES<input type="number" min="0" step="any" value={fees} onChange={event => setFees(event.target.value)}/></label>
    </div>
    <div className="builder-legs-heading"><strong>POSITION LEGS</strong><button className="builder-add-leg" type="button" onClick={addLeg} disabled={legs.length >= 8}><Plus size={13}/> Add leg</button></div>
    {legs.length > 0 && <div className="builder-legs">{legs.map((leg, index) => {
      const market = leg.type === 'CALL' ? chain.find(row => row.strike_price === numeric(leg.strike))?.call_options?.market_data : chain.find(row => row.strike_price === numeric(leg.strike))?.put_options?.market_data
      return <div className="builder-leg" key={leg.id}><span className="builder-leg-number">{index + 1}</span><label>POSITION<select value={leg.action} onChange={event => setLeg(leg.id, { action: event.target.value as Action, premium: premiumAt(chain, leg.type, event.target.value as Action, numeric(leg.strike)) })}><option>BUY</option><option>SELL</option></select></label><label>OPTION<select value={leg.type} onChange={event => setLeg(leg.id, { type: event.target.value as OptionType, premium: premiumAt(chain, event.target.value as OptionType, leg.action, numeric(leg.strike)) })}><option>CALL</option><option>PUT</option></select></label><label>STRIKE<input type="number" min="0.01" step="any" list={strikes.length ? 'builder-strikes' : undefined} value={leg.strike} onChange={event => setLeg(leg.id, { strike: event.target.value, premium: premiumAt(chain, leg.type, leg.action, numeric(event.target.value)) })} placeholder="Enter strike"/></label><label>ENTRY PREMIUM<input type="number" min="0.01" step="any" value={leg.premium} readOnly placeholder="Awaiting quote"/></label><label>RATIO<input type="number" min="1" max="100" step="1" value={leg.ratio} onChange={event => setLeg(leg.id, { ratio: event.target.value })}/></label><small className="builder-quote-note">{market?.bid_price != null || market?.ask_price != null ? `Current bid ${currency(market.bid_price ?? null)} · ask ${currency(market.ask_price ?? null)}` : 'No live bid/ask'}</small><button className="builder-remove-leg" type="button" aria-label={`Remove leg ${index + 1}`} onClick={() => setLegs(current => current.filter(item => item.id !== leg.id))}><Trash2 size={14}/></button></div>
    })}</div>}
    <datalist id="builder-strikes">{strikes.map(strike => <option key={strike} value={strike}/>)}</datalist>
    <div className="builder-library">{pendingTemplate?.structure && <div className="paper-message success" role="status">Switching to {pendingTemplate.structure.underlying} and loading the saved strategy’s option chain…</div>}{(error || (!pendingTemplate && message)) && <div className={`paper-message ${error ? 'error' : 'success'}`} role={error ? 'alert' : 'status'}>{error || message}</div>}<div className="builder-library-tabs"><button type="button" className={libraryTab === 'READY_MADE' ? 'active' : ''} onClick={() => setLibraryTab('READY_MADE')}>Ready-made</button><button type="button" className={libraryTab === 'SAVED' ? 'active' : ''} onClick={() => setLibraryTab('SAVED')}>Saved Strategies {saved.filter(item => item.structure).length ? `(${saved.filter(item => item.structure).length})` : ''}</button></div>
      {libraryTab === 'READY_MADE' ? <><div className="builder-category-tabs">{(['BULLISH', 'BEARISH', 'NEUTRAL', 'OTHERS'] as const).map(tab => <button type="button" key={tab} className={category === tab ? 'active' : ''} onClick={() => setCategory(tab)}>{tab[0] + tab.slice(1).toLowerCase()}</button>)}<span className="builder-library-expiry">Expiry · {expiry.replace(/_/g, ' ')}</span></div><div className="builder-ready-grid">{readyMade.filter(item => item.category === category).map(item => <button type="button" className="builder-ready-card" key={item.kind} onClick={() => { setKind(item.kind); setLegs(buildPreset(item.kind, chain, spot)); setMessage(`${labels[item.kind]} loaded. Review every leg, expiry, and premium.`); setError('') }}><svg viewBox="0 0 100 54" aria-hidden="true"><line x1="27" x2="87" y1="38" y2="38"/><line x1="27" x2="27" y1="9" y2="44"/><polyline points={item.glyph}/></svg><span>{labels[item.kind]}</span></button>)}</div></> : <div className="builder-saved-grid">{saved.filter(item => item.structure).length ? saved.filter(item => item.structure).map(item => <article key={item.id}><div><strong>{item.name}</strong><small>{item.description || labels[item.structure?.kind || 'CUSTOM']}</small><small>{item.structure?.underlying || 'Options'} · {item.structure?.legs?.length || 0} legs · {item.structure?.expiry?.replace(/_/g, ' ') || 'expiry not saved'}</small></div><button type="button" onClick={() => loadTemplate(item)}>Load</button></article>) : <div className="builder-chart-empty">No builder templates saved yet. Save this setup below to reuse it.</div>}</div>}
    </div>
    <div className="builder-save-block"><div className="builder-save-row"><label>STRATEGY NAME<input maxLength={80} value={templateName} onChange={event => setTemplateName(event.target.value)} placeholder={`e.g. ${selected} bull call spread`}/></label><label>NOTES<input maxLength={1000} value={templateDescription} onChange={event => setTemplateDescription(event.target.value)} placeholder="Optional setup description"/></label><button type="button" className="refresh-btn builder-save-button" disabled={busy || !templateName.trim() || !validLegs || !password} onClick={() => void saveTemplate()}><Save size={14}/>{busy ? 'Saving…' : 'Save strategy'}</button><button type="button" className="refresh-btn builder-save-button" disabled={busy || !templateName.trim() || !validStructureLegs || !password} onClick={() => void recordPaperTrade()}><Plus size={14}/>{busy ? 'Recording…' : 'Save & record paper trade'}</button></div><small className="builder-save-hint">Entry premiums for a paper position are fetched from Upstox when you record it (ask for buys, bid for sells). Open-position P&amp;L refreshes from later quote snapshots; closing captures fresh quotes automatically.</small></div>
    </div>
    <div className="builder-right-pane">
      <div className="builder-summary-grid"><div><span>MAX PROFIT</span><strong className="up">{stats.maxGain === Infinity ? 'Unlimited' : currency(stats.maxGain)}</strong></div><div><span>MAX LOSS</span><strong className="down">{stats.maxLoss === Infinity ? 'Unlimited' : currency(stats.maxLoss)}</strong></div><div><span>REWARD / RISK</span><strong>{stats.maxLoss > 0 && Number.isFinite(stats.maxGain) && Number.isFinite(stats.maxLoss) ? `${(stats.maxGain / stats.maxLoss).toFixed(2)} : 1` : '—'}</strong></div><div><span>PROBABILITY OF PROFIT</span><strong>Not modeled</strong></div><div><span>ENTRY CREDIT / DEBIT</span><strong className={stats.netCashFlow >= 0 ? 'up' : 'down'}>{stats.netCashFlow >= 0 ? 'Credit ' : 'Debit '}{currency(Math.abs(stats.netCashFlow))}</strong></div><div><span>BREAKEVEN · EXPIRY</span><strong>{stats.breakEvens.length ? stats.breakEvens.map(currency).join(' · ') : '—'}</strong></div><div><span>TIME VALUE · LIVE</span><strong>{liveValues ? currency(liveValues.timeValue) : '—'}</strong></div><div><span>INTRINSIC VALUE · LIVE</span><strong>{liveValues ? currency(liveValues.intrinsicValue) : '—'}</strong></div><div className="builder-margin-summary"><span>STRATEGY MARGIN · UPSTOX</span><strong>{marginLoading ? 'Calculating…' : marginEstimate ? currency(marginEstimate.finalMargin) : canEstimateMargin ? 'Unavailable' : '—'}</strong><small>{marginEstimate ? `Gross requirement ${currency(marginEstimate.requiredMargin)} · final after basket benefit` : marginError || (canEstimateMargin ? 'Margin estimate is not available for this token or contract.' : 'Build legs from a verified option chain to estimate margin.')}</small></div><div className="builder-account-summary"><span>ACCOUNT AVAILABLE TO TRADE</span><strong>{accountMarginLoading ? 'Loading…' : accountMargin ? currency(accountMargin.availableToTrade) : 'Unavailable'}</strong><small>{accountMargin ? `Cash ${currency(accountMargin.cashAvailable ?? null)} · pledged margin ${currency(accountMargin.pledgeAvailable ?? null)}${marginEstimate ? ` · estimated after this basket ${currency(accountMargin.availableToTrade - marginEstimate.finalMargin)}` : ''}` : accountMarginError || 'Upstox account funds endpoint unavailable.'}</small></div></div>
      <div className="builder-chart-card"><div className="builder-chart-title"><div><span className="eyebrow-small">EXPIRY PAYOFF · {selected}</span><h3>Profit / loss by underlying price</h3></div><span>{marginEstimate ? `Upstox margin · ${currency(marginEstimate.finalMargin)}` : marginLoading ? 'Calculating margin…' : 'Strategy margin unavailable'}</span></div>
        <div className="builder-analysis-tabs">{(['PAYOFF', 'TABLE', 'GREEKS', 'STRATEGY'] as const).map(tab => <button type="button" key={tab} className={analysisTab === tab ? 'active' : ''} onClick={() => setAnalysisTab(tab)}>{tab === 'PAYOFF' ? 'Payoff Graph' : tab === 'TABLE' ? 'P&L Table' : tab === 'GREEKS' ? 'Greeks' : 'Strategy Chart'}</button>)}</div>
        {analysisTab === 'PAYOFF' && <PayoffChart legs={legs} spot={spot} lotSize={safeLotSize} lots={safeLots} fees={Math.max(0, numeric(fees))}/>}
        {analysisTab === 'TABLE' && <div className="builder-analysis-content"><table className="builder-pnl-table"><thead><tr><th>UNDERLYING AT EXPIRY</th><th>NET P&amp;L</th></tr></thead><tbody>{payoffPrices.map(price => { const pnl = payoffAt(price, legs, safeLotSize * safeLots, Math.max(0, numeric(fees))); return <tr key={price}><td>{currency(price)}{spot != null && price === Math.round(spot * 100) / 100 ? ' · SPOT' : ''}</td><td className={pnl >= 0 ? 'up' : 'down'}>{currency(pnl)}</td></tr> })}</tbody></table></div>}
        {analysisTab === 'GREEKS' && <div className="builder-analysis-content"><div className="builder-greeks-grid">{Object.entries(greeks).map(([key, value]) => <div key={key}><span>{key.toUpperCase()}</span><strong>{value == null || !Number.isFinite(value) ? '—' : value.toLocaleString('en-IN', { maximumFractionDigits: 3 })}</strong></div>)}</div><p>Aggregate Greeks use the latest option-chain values when available; values are scaled by selected lots and lot size. Missing greeks remain blank.</p></div>}
        {analysisTab === 'STRATEGY' && <div className="builder-analysis-content"><div className="builder-strategy-summary"><strong>{labels[kind]} · {legs.length} legs</strong><span>{selected} · {expiry.replace(/_/g, ' ')} · {safeLots} lot(s) × {safeLotSize}</span>{legs.map((leg, index) => <span key={leg.id}>{index + 1}. {leg.action} {leg.ratio} × {leg.type} {numeric(leg.strike) || '—'} @ {currency(numeric(leg.premium) || null)}</span>)}<small>Expiry-only payoff. No target-date/time-decay scenario is modeled yet.</small></div></div>}
      </div>
    </div>
    </div>
    <p className="builder-disclaimer">Expiry-only theoretical payoff from quoted premiums and option intrinsic value. Quotes can be stale or unavailable; verify contract expiry, lot size, liquidity, slippage, and charges. This builder does not predict probability or place orders.</p>
  </div>
}
