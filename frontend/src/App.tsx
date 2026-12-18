import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, ArrowDownRight, ArrowUpRight, BarChart3, Bell, ChevronDown, ClipboardList, Clock3, FileDown, Layers3, LockKeyhole, Moon, Radio, RefreshCw, Search, Settings2, ShieldCheck, Signal, Sun, TrendingUp, Wifi, WifiOff, X } from 'lucide-react'
import OiChangeChart, { type OiStrikeRange } from './OiChangeChart'
import MarketChart, { chartTimeframes, type ChartIndicators, type ChartTimeframe, type MarketCandle, type SupertrendSettings } from './MarketChart'
import SwingTrade from './SwingTrade'
import PaperTrading from './PaperTrading'
import OptionsStrategyBuilder from './OptionsStrategyBuilder'

type Quote = { instrumentKey: string; lastPrice: number | null; change: number | null; volume?: number | null; oi?: number | null; timestamp?: string | null; ohlc?: Record<string, number> }
type Dashboard = { mode: string; status: string; asOf: string | null; indices: Record<string, Quote>; technicals: Record<string, unknown>; bankStocks?: Record<string, Quote & { label?: string }>; message: string | null; serverTime?: string }
type FutureRow = { symbol: string; tradingSymbol?: string; expiry?: string; lastPrice?: number | null; change?: number | null; oi?: number | null; previousOi?: number | null }
type Candle = MarketCandle
type ChainRow = { strike_price?: number; call_options?: { instrument_key?: string; market_data?: { ltp?: number; oi?: number; prev_oi?: number; volume?: number; bid_price?: number; ask_price?: number }; option_greeks?: { delta?: number; iv?: number } }; put_options?: { instrument_key?: string; market_data?: { ltp?: number; oi?: number; prev_oi?: number; volume?: number; bid_price?: number; ask_price?: number }; option_greeks?: { delta?: number; iv?: number } } }
type OiMover = { strike: number; side: 'CALL' | 'PUT'; change: number }
const API = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')
type ScanNotice = { scanId: string; fileName: string; asOf: string; expiresAt: number; read: boolean }
type IndexNotice = { id: string; symbol: string; signal: 'LONG' | 'SHORT'; modelScore: number; asOf: string; validation: { signals: number; precision: number | null }; candidateSpread: null | { strategy: string; expiry?: string; lotSize?: number; estimatedDebitPerUnit: number; estimatedMaxLossPerLot: number | null; estimatedMaxProfitPerLot: number | null; legs: Array<{ action: string; type: string; strike: number; price: number }> }; read: boolean }
const scanNoticesKey = 'tradely-scan-notifications'
const indexNoticesKey = 'tradely-index-notifications'
const indexSoundKey = 'tradely-index-alert-sound'
const scanExportTtlMs = 30 * 60 * 1000
function readScanNotices(): ScanNotice[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(scanNoticesKey) || '[]')
    if (!Array.isArray(value)) return []
    return value.filter((item): item is ScanNotice => typeof item === 'object' && item !== null
      && typeof item.scanId === 'string' && typeof item.fileName === 'string'
      && typeof item.asOf === 'string' && typeof item.expiresAt === 'number'
      && typeof item.read === 'boolean').slice(0, 10)
  } catch {
    return []
  }
}
function readIndexNotices(): IndexNotice[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(indexNoticesKey) || '[]')
    if (!Array.isArray(value)) return []
    return value.filter((item): item is IndexNotice => typeof item === 'object' && item !== null
      && typeof item.id === 'string' && typeof item.symbol === 'string' && (item.signal === 'LONG' || item.signal === 'SHORT')
      && typeof item.asOf === 'string' && typeof item.modelScore === 'number' && typeof item.read === 'boolean').slice(0, 20)
  } catch { return [] }
}
const symbols = [{ id: 'NIFTY', label: 'NIFTY 50', short: 'NIFTY' }, { id: 'BANKNIFTY', label: 'BANK NIFTY', short: 'BANKNIFTY' }, { id: 'INDIA_VIX', label: 'INDIA VIX', short: 'VIX' }]
const modules = ['Overview', 'Futures', 'Option Chain', 'OI Analytics', 'Technicals', 'Strategy Lab']
const chartSettingsKey = 'tradely-chart-settings'
const dataFontSizeKey = 'tradely-data-font-size'
const defaultDataFontSize = 24
const defaultChartIndicators: ChartIndicators = { ema50: true, ema100: true, ema200: true, rsi: true, vwap: true, supertrend: true }
const defaultSupertrend: SupertrendSettings = { period: 10, multiplier: 3 }
const specialNseSessionDates = new Set(['2026-11-08'])
const empty = (): Dashboard => ({ mode: 'demo', status: 'connecting', asOf: null, indices: {}, bankStocks: {}, technicals: {}, message: 'Connecting to your private market data gateway…' })
const fmt = (v?: number | null, digits = 2) => v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })
const signedOi = (v?: number | null) => v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toLocaleString('en-IN')}`
const ago = (iso?: string | null) => { if (!iso) return '—'; const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000)); return s < 60 ? `${s}s ago` : `${Math.floor(s / 60)}m ago` }
const isNseMarketHours = () => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const weekday = parts.find(part => part.type === 'weekday')?.value
  const hour = Number(parts.find(part => part.type === 'hour')?.value)
  const minute = Number(parts.find(part => part.type === 'minute')?.value)
  const minutesSinceMidnight = hour * 60 + minute
  const date = `${parts.find(part => part.type === 'year')?.value}-${parts.find(part => part.type === 'month')?.value}-${parts.find(part => part.type === 'day')?.value}`
  const regularSession = weekday !== 'Sat' && weekday !== 'Sun'
    && minutesSinceMidnight >= 9 * 60 + 15 && minutesSinceMidnight < 15 * 60 + 30
  const specialSession = specialNseSessionDates.has(date)
    && minutesSinceMidnight >= 14 * 60 && minutesSinceMidnight < 15 * 60 + 30
  return regularSession || specialSession
}

function readChartSettings(): { symbol: string; indicators: ChartIndicators; timeframe: ChartTimeframe; supertrend: SupertrendSettings } {
  const defaults = { symbol: 'BANKNIFTY', indicators: defaultChartIndicators, timeframe: '15m' as ChartTimeframe, supertrend: defaultSupertrend }
  try {
    const stored = localStorage.getItem(chartSettingsKey)
    if (!stored) return defaults
    const parsed: unknown = JSON.parse(stored)
    if (typeof parsed !== 'object' || parsed === null) return defaults
    const settings = parsed as Record<string, unknown>
    const symbol = typeof settings.symbol === 'string' && symbols.some(item => item.id === settings.symbol) ? settings.symbol : defaults.symbol
    const savedIndicators = typeof settings.indicators === 'object' && settings.indicators !== null
      ? settings.indicators as Record<string, unknown>
      : {}
    const savedSupertrend = typeof settings.supertrend === 'object' && settings.supertrend !== null
      ? settings.supertrend as Record<string, unknown>
      : {}
    const savedTimeframe = typeof settings.timeframe === 'string' && chartTimeframes.some(option => option.value === settings.timeframe)
      ? settings.timeframe as ChartTimeframe
      : defaults.timeframe
    return {
      symbol,
      timeframe: savedTimeframe,
      supertrend: {
        period: typeof savedSupertrend.period === 'number' && Number.isFinite(savedSupertrend.period)
          ? Math.min(100, Math.max(1, Math.round(savedSupertrend.period)))
          : defaultSupertrend.period,
        multiplier: typeof savedSupertrend.multiplier === 'number' && Number.isFinite(savedSupertrend.multiplier)
          ? Math.min(10, Math.max(0.1, Math.round(savedSupertrend.multiplier * 10) / 10))
          : defaultSupertrend.multiplier,
      },
      indicators: {
        ema50: typeof savedIndicators.ema50 === 'boolean' ? savedIndicators.ema50 : defaultChartIndicators.ema50,
        ema100: typeof savedIndicators.ema100 === 'boolean' ? savedIndicators.ema100 : defaultChartIndicators.ema100,
        ema200: typeof savedIndicators.ema200 === 'boolean' ? savedIndicators.ema200 : defaultChartIndicators.ema200,
        rsi: typeof savedIndicators.rsi === 'boolean' ? savedIndicators.rsi : defaultChartIndicators.rsi,
        vwap: typeof savedIndicators.vwap === 'boolean' ? savedIndicators.vwap : defaultChartIndicators.vwap,
        supertrend: typeof savedIndicators.supertrend === 'boolean' ? savedIndicators.supertrend : defaultChartIndicators.supertrend,
      },
    }
  } catch (error) {
    console.warn('Unable to read saved chart settings from this browser.', error)
    return defaults
  }
}

function readDataFontSize() {
  try {
    const saved = Number(localStorage.getItem(dataFontSizeKey))
    return Number.isFinite(saved) && saved >= 18 && saved <= 36 ? saved : defaultDataFontSize
  } catch (error) {
    console.warn('Unable to read the saved data font size from this browser.', error)
    return defaultDataFontSize
  }
}

function MarketClock() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return <div className="market-clock"><span className="clock-dot"/> NSE <span>•</span> {new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(now)} IST</div>
}

function App() {
  const [password, setPassword] = useState(() => sessionStorage.getItem('tradely-password') || '')
  const [passwordDraft, setPasswordDraft] = useState('')
  const [showAccess, setShowAccess] = useState(!sessionStorage.getItem('tradely-password'))
  const onUnauthorized = useCallback(() => setShowAccess(true), [])
  const [data, setData] = useState<Dashboard>(empty)
  const [chartSettings, setChartSettings] = useState(readChartSettings)
  const [dataFontSize, setDataFontSize] = useState(readDataFontSize)
  const [dataFontSaveError, setDataFontSaveError] = useState('')
  const selected = chartSettings.symbol
  const [module, setModule] = useState('Overview')
  const [screen, setScreen] = useState<'terminal' | 'swing-trade' | 'paper-trading'>('terminal')
  const [chain, setChain] = useState<ChainRow[]>([])
  const [chainLotSize, setChainLotSize] = useState<number | undefined>()
  const [futures, setFutures] = useState<FutureRow[]>([])
  const [candles, setCandles] = useState<Candle[]>([])
  const [chartCandles, setChartCandles] = useState<Candle[]>([])
  const [chartLoading, setChartLoading] = useState(false)
  const [chartError, setChartError] = useState('')
  const [chartRefreshKey, setChartRefreshKey] = useState(0)
  const [chartSaveError, setChartSaveError] = useState('')
  const [candlesLoading, setCandlesLoading] = useState(false)
  const [candlesError, setCandlesError] = useState('')
  const [showAllStrikes, setShowAllStrikes] = useState(false)
  const [scanNotices, setScanNotices] = useState<ScanNotice[]>(readScanNotices)
  const [indexNotices, setIndexNotices] = useState<IndexNotice[]>(readIndexNotices)
  const [indexSound, setIndexSound] = useState(() => localStorage.getItem(indexSoundKey) === 'enabled')
  const [indexSignalStatus, setIndexSignalStatus] = useState('')
  const seenIndexNoticeIds = useRef(new Set(readIndexNotices().map(notice => notice.id)))
  const [showNotifications, setShowNotifications] = useState(false)
  const [downloadingNotice, setDownloadingNotice] = useState<string | null>(null)
  const [notificationError, setNotificationError] = useState('')
  const [theme, setTheme] = useState<'dark' | 'light'>(() => localStorage.getItem('tradely-theme') === 'light' ? 'light' : 'dark')
  const [futuresLoading, setFuturesLoading] = useState(false)
  const [futuresError, setFuturesError] = useState('')
  const [expiry, setExpiry] = useState('current_month')
  const [chainLoading, setChainLoading] = useState(false)
  const [chainError, setChainError] = useState('')
  const [chainRefreshKey, setChainRefreshKey] = useState(0)
  const [lastMessage, setLastMessage] = useState<number | null>(null)
  const [socketState, setSocketState] = useState('connecting')
  const [reconnectKey, setReconnectKey] = useState(0)
  const quote = data.indices[selected]
  const fresh = lastMessage !== null && Date.now() - lastMessage < 45000
  const status = fresh ? (data.status === 'connected' ? 'connected' : data.status) : (data.status === 'connected' ? 'stale' : data.status)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('tradely-theme', theme)
  }, [theme])

  useEffect(() => {
    try {
      localStorage.setItem(scanNoticesKey, JSON.stringify(scanNotices))
    } catch (error) {
      console.warn('Unable to save scan notifications in this browser.', error)
    }
  }, [scanNotices])

  useEffect(() => {
    try { localStorage.setItem(indexNoticesKey, JSON.stringify(indexNotices)) }
    catch (error) { console.warn('Unable to save index notifications in this browser.', error) }
  }, [indexNotices])

  const playIndexAlert = useCallback(() => {
    if (!indexSound) return
    try {
      const AudioContextType = window.AudioContext
      if (!AudioContextType) return
      const context = new AudioContextType()
      const now = context.currentTime
      ;[880, 1174].forEach((frequency, index) => {
        const oscillator = context.createOscillator()
        const gain = context.createGain()
        oscillator.frequency.value = frequency
        oscillator.type = 'sine'
        gain.gain.setValueAtTime(0.0001, now + index * 0.18)
        gain.gain.exponentialRampToValueAtTime(0.12, now + index * 0.18 + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.18 + 0.14)
        oscillator.connect(gain); gain.connect(context.destination)
        oscillator.start(now + index * 0.18); oscillator.stop(now + index * 0.18 + 0.15)
      })
      window.setTimeout(() => { void context.close() }, 650)
    } catch (error) { console.warn('Browser could not play the index alert sound.', error) }
  }, [indexSound])

  useEffect(() => {
    if (screen !== 'terminal' || !password) { setIndexSignalStatus(''); return }
    let stopped = false
    let running = false
    const checkSignals = async () => {
      if (stopped || running || !isNseMarketHours() || !fresh || socketState !== 'connected') return
      running = true
      setIndexSignalStatus('Checking NIFTY and BANK NIFTY model signals…')
      try {
        for (const symbol of ['NIFTY', 'BANKNIFTY']) {
          if (stopped) return
          const response = await fetch(`${API}/api/index-signal/${symbol}`, { headers: { 'X-Dashboard-Password': password } })
          if (response.status === 401) { onUnauthorized(); return }
          if (!response.ok) {
            const body = await response.json().catch(() => ({})) as { detail?: string }
            throw new Error(body.detail || `Signal service returned HTTP ${response.status}`)
          }
          const result = await response.json() as Omit<IndexNotice, 'id' | 'read' | 'validation'> & { status?: string; researchOnly?: boolean; validation?: Record<string, { signals: number; precision: number | null }> }
          if (result.status !== 'ready' || !['LONG', 'SHORT'].includes(result.signal)) continue
          const id = `${result.symbol}:${result.signal}:${result.asOf}`
          if (!seenIndexNoticeIds.current.has(id)) {
            seenIndexNoticeIds.current.add(id)
            const validation = result.validation?.[result.signal]
            const notice: IndexNotice = { ...result, id, read: false, validation: validation || { signals: 0, precision: null } }
            setIndexNotices(current => [notice, ...current].slice(0, 20))
            setShowNotifications(true)
            playIndexAlert()
          }
        }
        if (!stopped) setIndexSignalStatus('Index signals checked · next check in 15 minutes')
      } catch (error) {
        if (!stopped) setIndexSignalStatus(error instanceof Error ? error.message : 'Could not check index signals')
      } finally { running = false }
    }
    void checkSignals()
    const timer = window.setInterval(() => { void checkSignals() }, 15 * 60_000)
    return () => { stopped = true; window.clearInterval(timer) }
  }, [screen, password, fresh, socketState, onUnauthorized, playIndexAlert])

  useEffect(() => {
    document.documentElement.style.setProperty('--market-data-size', `${dataFontSize}px`)
    try {
      localStorage.setItem(dataFontSizeKey, String(dataFontSize))
      setDataFontSaveError('')
    } catch (error) {
      console.error('Unable to save the data font size in this browser.', error)
      setDataFontSaveError('Font size could not be saved in this browser.')
    }
  }, [dataFontSize])

  useEffect(() => {
    try {
      localStorage.setItem(chartSettingsKey, JSON.stringify(chartSettings))
      setChartSaveError('')
    } catch (error) {
      console.error('Unable to save chart settings in this browser.', error)
      setChartSaveError('Chart settings could not be saved in this browser.')
    }
  }, [chartSettings])

  const loadDashboard = useCallback(async (key = password) => {
    if (!key) return
    try {
      const res = await fetch(`${API}/api/dashboard`, { headers: { 'X-Dashboard-Password': key } })
      if (res.status === 401) { setShowAccess(true); setData({ ...empty(), status: 'locked' }); return }
      if (!res.ok) {
        const body = await res.json() as { detail?: unknown }
        const detail = typeof body.detail === 'string' ? body.detail : `Dashboard API returned HTTP ${res.status}.`
        const message = res.status === 503 && detail === 'Dashboard password is not configured'
          ? 'Dashboard password is not configured. Set DASHBOARD_PASSWORD in the repository-root .env file, then restart the backend.'
          : detail
        setData({ ...empty(), status: 'upstream_error', message })
        return
      }
      const body = await res.json() as Partial<Dashboard>
      setData({ ...empty(), ...body, indices: body.indices || {}, bankStocks: body.bankStocks || {}, technicals: body.technicals || {} })
      setLastMessage(Date.now())
    } catch { setData(prev => ({ ...prev, status: 'offline', message: 'API is not reachable. It may be waking from the free-tier sleep state.' })) }
  }, [password])

  useEffect(() => {
    if (!password) return
    void loadDashboard()
    let retry = 1000, stopped = false, timer: number | undefined
    let ws: WebSocket | undefined
    const connect = () => {
      if (stopped) return
      const scheme = API.startsWith('https:') ? 'wss:' : API.startsWith('http:') ? 'ws:' : location.protocol === 'https:' ? 'wss:' : 'ws:'
      const host = API ? API.replace(/^https?:/, '') : location.host
      ws = new WebSocket(`${scheme}//${host}/ws`)
      ws.onopen = () => { retry = 1000; setSocketState('connected'); ws?.send(JSON.stringify({ password })) }
      ws.onmessage = event => { try { setData(JSON.parse(event.data) as Dashboard); setLastMessage(Date.now()) } catch { /* ignore malformed frame */ } }
      ws.onerror = () => setSocketState('reconnecting')
      ws.onclose = () => { setSocketState('reconnecting'); if (!stopped) { timer = window.setTimeout(connect, retry); retry = Math.min(retry * 2, 30000) } }
    }
    connect()
    return () => { stopped = true; if (timer) clearTimeout(timer); ws?.close() }
  }, [password, reconnectKey, loadDashboard])

  useEffect(() => {
    if (screen !== 'terminal' || !['Overview', 'Option Chain', 'OI Analytics', 'Strategy Lab'].includes(module) || selected === 'INDIA_VIX' || !password) {
      setChain([]); setChainLotSize(undefined)
      setChainLoading(false)
      setChainError('')
      return
    }
    let live = true
    setChain([]); setChainLotSize(undefined)
    setChainLoading(true); setChainError('')
    fetch(`${API}/api/option-chain/${selected}?expiry=${expiry}`, { headers: { 'X-Dashboard-Password': password } })
      .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.detail || 'Could not load option chain'); return j })
      .then(j => { if (live) { setChain(j.rows || []); setChainLotSize(j.lotSize || undefined) } })
      .catch(e => { if (live) { setChain([]); setChainError(e.message) } })
      .finally(() => { if (live) setChainLoading(false) })
    return () => { live = false }
  }, [screen, module, selected, expiry, password, chainRefreshKey])

  useEffect(() => {
    if (!['Technicals', 'Strategy Lab'].includes(module) || !password || selected === 'INDIA_VIX') { setCandles([]); return }
    let live = true
    setCandlesLoading(true); setCandlesError('')
    fetch(`${API}/api/candles/${selected}?timeframe=daily`, { headers: { 'X-Dashboard-Password': password } })
      .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.detail || 'Could not load candle history'); return j })
      .then(j => { if (live) setCandles(j.candles || []) })
      .catch(e => { if (live) { setCandles([]); setCandlesError(e.message) } })
      .finally(() => { if (live) setCandlesLoading(false) })
    return () => { live = false }
  }, [module, selected, password])

  useEffect(() => {
    if (screen !== 'terminal' || module !== 'Overview' || !password) {
      setChartCandles([])
      setChartError('')
      setChartLoading(false)
      return
    }
    const controller = new AbortController()
    let live = true
    setChartLoading(true)
    setChartError('')
    fetch(`${API}/api/candles/${selected}?timeframe=${chartSettings.timeframe}`, {
      headers: { 'X-Dashboard-Password': password },
      signal: controller.signal,
    })
      .then(async response => {
        const body = await response.json()
        if (!response.ok) throw new Error(body.detail || 'Could not load chart candles')
        return body as { candles?: Candle[] }
      })
      .then(body => { if (live) setChartCandles(body.candles || []) })
      .catch(reason => {
        if (live && !controller.signal.aborted) {
          setChartCandles([])
          setChartError(reason instanceof Error ? reason.message : 'Could not load chart candles')
        }
      })
      .finally(() => { if (live) setChartLoading(false) })
    return () => { live = false; controller.abort() }
  }, [screen, module, selected, password, chartSettings.timeframe, chartRefreshKey])

  useEffect(() => {
    if (screen !== 'terminal' || module !== 'Overview' || !password) return
    const timer = window.setInterval(() => {
      if (isNseMarketHours()) setChartRefreshKey(key => key + 1)
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [screen, module, password])

  useEffect(() => {
    if (screen !== 'terminal' || module !== 'Overview' || !password) return
    const timer = window.setInterval(() => {
      if (isNseMarketHours()) setChainRefreshKey(key => key + 1)
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [screen, module, password])

  useEffect(() => {
    if (module !== 'Futures' || !password) return
    let live = true
    setFuturesLoading(true); setFuturesError('')
    fetch(`${API}/api/futures`, { headers: { 'X-Dashboard-Password': password } })
      .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.detail || 'Could not load futures'); return j })
      .then(j => { if (live) setFutures(j.rows || []) })
      .catch(e => { if (live) { setFutures([]); setFuturesError(e.message) } })
      .finally(() => { if (live) setFuturesLoading(false) })
    return () => { live = false }
  }, [module, password])
  const chainStats = useMemo(() => chain.reduce((acc, row) => { const call = row.call_options?.market_data, put = row.put_options?.market_data; acc.call += call?.oi || 0; acc.put += put?.oi || 0; if (call?.oi != null && call.prev_oi != null) { acc.callChange += call.oi - call.prev_oi; acc.callChangeCount += 1 } if (put?.oi != null && put.prev_oi != null) { acc.putChange += put.oi - put.prev_oi; acc.putChangeCount += 1 } return acc }, { call: 0, put: 0, callChange: 0, putChange: 0, callChangeCount: 0, putChangeCount: 0 }), [chain])
  const oiMovers = useMemo(() => {
    const strikes = chain
      .filter((row): row is ChainRow & { strike_price: number } => typeof row.strike_price === 'number' && Number.isFinite(row.strike_price))
      .sort((a, b) => a.strike_price - b.strike_price)
    if (!strikes.length) return []
    const spot = quote?.lastPrice
    const atmIndex = spot == null
      ? Math.floor(strikes.length / 2)
      : strikes.reduce((best, row, index) =>
        Math.abs(row.strike_price - spot) < Math.abs(strikes[best].strike_price - spot) ? index : best, 0)
    const visibleStrikes = strikes.slice(Math.max(0, atmIndex - 10), atmIndex + 11)
    return visibleStrikes.flatMap(row => {
      const strike = row.strike_price
      return (['CALL', 'PUT'] as const).flatMap(side => {
        const marketData = side === 'CALL' ? row.call_options?.market_data : row.put_options?.market_data
        if (marketData?.oi == null || marketData.prev_oi == null || !Number.isFinite(marketData.oi) || !Number.isFinite(marketData.prev_oi)) return []
        const change = marketData.oi - marketData.prev_oi
        return change === 0 ? [] : [{ strike, side, change }]
      })
    }).sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.strike - b.strike || Number(a.side === 'PUT') - Number(b.side === 'PUT')).slice(0, 5)
  }, [chain, quote?.lastPrice])
  const oiBands = useMemo(() => {
    const spot = quote?.lastPrice
    const strikes = chain.filter(row => typeof row.strike_price === 'number').sort((a, b) => (a.strike_price || 0) - (b.strike_price || 0))
    if (spot == null || !strikes.length) return null
    const atmIndex = strikes.reduce((best, row, index) => Math.abs((row.strike_price || 0) - spot) < Math.abs((strikes[best]?.strike_price || 0) - spot) ? index : best, 0)
    const summarize = (radius: number) => {
      const rows = strikes.slice(Math.max(0, atmIndex - radius), Math.min(strikes.length, atmIndex + radius + 1))
      const totals = rows.reduce((acc, row) => {
        const call = row.call_options?.market_data
        const put = row.put_options?.market_data
        if (call?.oi != null) { acc.callOi += call.oi; acc.callCount += 1 }
        if (put?.oi != null) { acc.putOi += put.oi; acc.putCount += 1 }
        if (call?.oi != null && call.prev_oi != null) { acc.callChange += call.oi - call.prev_oi; acc.callChangeCount += 1 }
        if (put?.oi != null && put.prev_oi != null) { acc.putChange += put.oi - put.prev_oi; acc.putChangeCount += 1 }
        return acc
      }, { callOi: 0, putOi: 0, callCount: 0, putCount: 0, callChange: 0, putChange: 0, callChangeCount: 0, putChangeCount: 0 })
      return {
        callOi: totals.callCount ? totals.callOi : null,
        putOi: totals.putCount ? totals.putOi : null,
        callChange: totals.callChangeCount ? totals.callChange : null,
        putChange: totals.putChangeCount ? totals.putChange : null,
        pcr: totals.callChangeCount && totals.putChangeCount && totals.callChange !== 0 ? totals.putChange / totals.callChange : null,
      }
    }
    return { atm: strikes[atmIndex].strike_price, near: summarize(10), wide: summarize(20) }
  }, [chain, quote?.lastPrice])
  const pcr = chainStats.call ? chainStats.put / chainStats.call : null
  const indicators = useMemo(() => calculateIndicators(candles), [candles])
  const selectSymbol = (id: string) => setChartSettings(current => ({ ...current, symbol: id }))
  const updateChartIndicators = (indicators: ChartIndicators) => setChartSettings(current => ({ ...current, indicators }))
  const updateChartTimeframe = (timeframe: ChartTimeframe) => setChartSettings(current => ({ ...current, timeframe }))
  const updateSupertrend = (supertrend: SupertrendSettings) => setChartSettings(current => ({ ...current, supertrend }))
  const unlock = (e: React.FormEvent) => { e.preventDefault(); if (!passwordDraft.trim()) return; sessionStorage.setItem('tradely-password', passwordDraft); setPassword(passwordDraft); setShowAccess(false); setPasswordDraft('') }
  const lock = () => { sessionStorage.removeItem('tradely-password'); setPassword(''); setShowAccess(true); setData(empty()) }
  const recordScanNotification = useCallback((scan: { scanId: string; fileName: string; asOf: string }) => {
    const notice: ScanNotice = { ...scan, expiresAt: Date.now() + scanExportTtlMs, read: false }
    setScanNotices(current => [notice, ...current.filter(item => item.scanId !== scan.scanId)].slice(0, 10))
    setShowNotifications(true)
    setNotificationError('')
  }, [])
  const downloadScanNotice = async (notice: ScanNotice) => {
    setDownloadingNotice(notice.scanId)
    setNotificationError('')
    try {
      const response = await fetch(`${API}/api/swing-trade/export/${encodeURIComponent(notice.scanId)}`, {
        headers: { 'X-Dashboard-Password': password },
      })
      if (response.status === 401) {
        onUnauthorized()
        throw new Error('Sign in again to download this scan.')
      }
      if (!response.ok) {
        let detail = 'This scan file has expired or is no longer available. Run the scan again to create a new download.'
        try {
          const body: unknown = await response.json()
          if (typeof body === 'object' && body !== null && 'detail' in body && typeof body.detail === 'string') detail = body.detail
        } catch { /* Keep the readable fallback message. */ }
        throw new Error(detail)
      }
      const file = await response.blob()
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      link.href = url
      link.download = notice.fileName
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (reason) {
      setNotificationError(reason instanceof Error ? reason.message : 'The scan file could not be downloaded.')
    } finally {
      setDownloadingNotice(null)
    }
  }

  return <div className="app-shell">
    <aside className="rail"><div className="brand-mark">T<span>.</span></div><button className={`rail-item ${screen === 'terminal' ? 'active' : ''}`} onClick={() => setScreen('terminal')} title="Terminal" aria-label="Terminal"><Activity size={18}/></button><button className={`rail-item ${screen === 'swing-trade' ? 'active' : ''}`} onClick={() => setScreen('swing-trade')} title="Swing Trade" aria-label="Swing Trade"><TrendingUp size={18}/></button><button className={`rail-item ${screen === 'paper-trading' ? 'active' : ''}`} onClick={() => setScreen('paper-trading')} title="Paper Trading" aria-label="Paper Trading"><ClipboardList size={18}/></button><button className="rail-item" title="Analytics"><BarChart3 size={18}/></button><button className="rail-item" title="Layouts"><Layers3 size={18}/></button><div className="rail-bottom"><button className="rail-item" title="Security"><ShieldCheck size={18}/></button><button className="rail-item" title="Settings"><Settings2 size={18}/></button><div className="avatar">T</div></div></aside>
    <main className="main-area">
      <header className="topbar"><div className="crumb"><span className="crumb-muted">WORKSPACE</span><span className="slash">/</span><strong>{screen === 'swing-trade' ? 'SWING TRADE' : screen === 'paper-trading' ? 'PAPER TRADING' : 'INDEX TERMINAL'}</strong><span className="private-badge"><LockKeyhole size={11}/> PRIVATE</span></div><div className="top-actions"><MarketClock/><button className="icon-btn" title="Search"><Search size={16}/></button><div className="notification-wrap"><button className="icon-btn" title="Notifications" aria-label="Notifications" aria-expanded={showNotifications} onClick={() => { setShowNotifications(value => !value); setScanNotices(current => current.map(item => ({ ...item, read: true }))); setIndexNotices(current => current.map(item => ({ ...item, read: true }))); setNotificationError('') }}><Bell size={16}/>{(scanNotices.some(item => !item.read) || indexNotices.some(item => !item.read)) && <i/>}</button>{showNotifications && <div className="notification-popover" role="dialog" aria-label="Notifications"><div className="notification-heading"><strong>Notifications</strong><button onClick={() => setShowNotifications(false)} aria-label="Close notifications"><X size={14}/></button></div><button className={`notification-sound ${indexSound ? 'enabled' : ''}`} onClick={() => { const next = !indexSound; setIndexSound(next); localStorage.setItem(indexSoundKey, next ? 'enabled' : 'disabled'); if (next) { try { const context = new AudioContext(); void context.resume().then(() => context.close()) } catch { /* Browser does not support audio. */ } } }}>{indexSound ? '♪ Alert sound enabled' : 'Enable alert sound'}</button>{indexSignalStatus && <p className="notification-status" role="status">{indexSignalStatus}</p>}{notificationError && <p className="notification-error" role="alert">{notificationError}</p>}{indexNotices.length > 0 && <div className="notification-list">{indexNotices.map(notice => <div className="notification-item index-notification" key={notice.id}><div className="notification-item-copy"><strong>{notice.symbol === 'BANKNIFTY' ? 'BANK NIFTY' : notice.symbol} · {notice.signal === 'LONG' ? 'BUY BIAS' : 'SELL BIAS'}</strong><span>Model score {Math.round(notice.modelScore * 100)}% · validation precision {notice.validation.precision == null ? '—' : `${Math.round(notice.validation.precision * 100)}%`} ({notice.validation.signals} signals)</span><small>{new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(notice.asOf))} IST · research signal, not profit probability</small>{notice.candidateSpread && <div className="index-spread"><b>{notice.candidateSpread.strategy}</b>{notice.candidateSpread.legs.map((leg, i) => <span key={i}>{leg.action} {notice.symbol} {leg.strike} {leg.type} @ ₹{fmt(leg.price)}</span>)}<small>Estimated debit ₹{fmt(notice.candidateSpread.estimatedDebitPerUnit)} / unit · max loss ₹{fmt(notice.candidateSpread.estimatedMaxLossPerLot)} · max profit ₹{fmt(notice.candidateSpread.estimatedMaxProfitPerLot)} · {notice.candidateSpread.lotSize || 'lot size unavailable'}</small><small>Quote snapshot from Upstox; verify freshness and liquidity.</small></div>}</div></div>)}</div>}{scanNotices.length > 0 && <div className="notification-list">{scanNotices.map(notice => { const expired = Date.now() >= notice.expiresAt; return <div className="notification-item" key={notice.scanId}><div className="notification-item-copy"><strong>Swing scan complete</strong><span>{notice.fileName}</span><small>{new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(notice.asOf))} IST · {expired ? 'Download expired' : 'Available for 30 minutes'}</small></div><button className="notification-download" disabled={expired || downloadingNotice === notice.scanId} onClick={() => void downloadScanNotice(notice)} title={expired ? 'Run a new scan to get another file' : 'Download scan workbook'}>{downloadingNotice === notice.scanId ? <RefreshCw size={13} className="swing-spinning"/> : <FileDown size={14}/>}<span>{expired ? 'Expired' : 'Excel'}</span></button></div> })}</div>}{!scanNotices.length && !indexNotices.length && <p className="notification-empty">No notifications yet. Index research alerts and completed swing scan downloads appear here.</p>}</div>}</div><button className="theme-toggle" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>{theme === 'dark' ? <Sun size={14}/> : <Moon size={14}/>}<span>{theme === 'dark' ? 'Light' : 'Dark'}</span></button><button className="profile" onClick={lock} title="Lock dashboard">S</button></div></header>
      {screen === 'swing-trade' ? <SwingTrade apiBaseUrl={API} password={password} onUnauthorized={onUnauthorized} onScanComplete={recordScanNotification} /> : screen === 'paper-trading' ? <PaperTrading apiBaseUrl={API} password={password} onUnauthorized={onUnauthorized} /> : <>
      <section className="heading-row"><div><div className="eyebrow"><span className="eyebrow-line"/> MARKET INTELLIGENCE <span className="eyebrow-date">{new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date()).toUpperCase()}</span></div><h1>Index Terminal</h1><p className="subtitle">A focused view of the Indian index derivatives market.</p></div><div className="heading-controls"><label className="data-font-control" htmlFor="data-font-size"><span>DATA SIZE</span><input id="data-font-size" type="range" min="18" max="36" step="2" value={dataFontSize} onChange={event => setDataFontSize(Number(event.target.value))} aria-describedby={dataFontSaveError ? 'data-font-save-error' : undefined}/><output htmlFor="data-font-size">{dataFontSize}px</output>{dataFontSaveError && <span className="data-font-error" id="data-font-save-error" role="status">{dataFontSaveError}</span>}</label><button className="session-pill"><span className="session-dot"/> {status === 'connected' ? 'Market session' : 'Session monitor'} <ChevronDown size={14}/></button><button className="refresh-btn" onClick={() => { void loadDashboard(); setReconnectKey(k => k + 1); setChainRefreshKey(key => key + 1) }}><RefreshCw size={14}/> Refresh</button></div></section>
      <div className={`connection-banner ${status === 'connected' ? 'good' : status === 'stale' ? 'warn' : ''}`}><div className="conn-left"><span className="conn-icon">{status === 'connected' ? <Wifi size={14}/> : status === 'stale' ? <Clock3 size={14}/> : <WifiOff size={14}/>}</span><div><strong>{status === 'connected' ? 'Snapshot link established' : status === 'stale' ? 'Data is stale' : status === 'token_missing' ? 'Waiting for data configuration' : status === 'upstream_error' ? 'Upstream unavailable' : 'Connecting to data gateway'}</strong><span>{data.message || 'Authenticated API snapshots · No streaming feed entitlement assumed'}</span></div></div><div className="conn-right"><span className="conn-status"><i className={socketState === 'connected' ? 'green' : ''}/>{socketState === 'connected' ? 'SOCKET ONLINE' : 'RECONNECTING'}</span><span className="divider"/><span className="freshness">UPDATED {ago(data.asOf)}</span></div></div>
      <section className="index-strip">{symbols.map(s => { const q = data.indices[s.id], up = (q?.change || 0) >= 0; return <button onClick={() => selectSymbol(s.id)} className={`index-card ${selected === s.id ? 'selected' : ''}`} key={s.id}><div className="index-top"><span>{s.label}</span><span className={`mini-change ${q ? (up ? 'positive' : 'negative') : ''}`}>{q ? <>{up ? <ArrowUpRight size={12}/> : <ArrowDownRight size={12}/>} {fmt(Math.abs(q.change || 0), 2)}</> : <span className="awaiting">—</span>}</span></div><div className="index-bottom"><strong>{fmt(q?.lastPrice)}</strong><span className="sparkline">{q ? 'SNAPSHOT' : 'NO DATA'}</span></div></button> })}</section>
      <section className="bank-box panel"><div className="bank-box-head"><div><span className="eyebrow-small">BANK NIFTY CONSTITUENTS</span><h2>Top banking stocks</h2></div><span className="bank-box-note">Live quotes · no index weights implied</span></div><div className="bank-stock-grid">{Object.entries(data.bankStocks || {}).map(([id, stock]) => <div className="bank-stock" key={id}><div><strong>{stock.label}</strong><span>{id}</span></div><b>{fmt(stock.lastPrice)}</b><em className={(stock.change || 0) >= 0 ? 'up' : 'down'}>{stock.change == null ? '—' : `${stock.change >= 0 ? '+' : '−'}${fmt(Math.abs(stock.change))}`}</em></div>)}{!Object.keys(data.bankStocks || {}).length && <div className="bank-empty">Bank constituent quotes will appear when Upstox returns them.</div>}</div></section>
      <section className="overview-lower dashboard-market-metrics" aria-label="Option open interest metrics">
        <div className="panel metric-panel">
          <div className="panel-title-row"><h3>Today's OI change · ±10 strikes</h3><span className="unavailable-pill">{chainLoading ? 'LOADING' : chainError ? 'API ERROR' : chain.length ? 'SNAPSHOT' : 'NO DATA'}</span></div>
          <p className="oi-panel-caption">Calls and puts around ATM {oiBands?.atm == null ? '' : `(${fmt(oiBands.atm, 0)})`} · {symbols.find(symbol => symbol.id === selected)?.label || selected}</p>
          {chainError && <div className="oi-inline-error">{chainError}</div>}
          <div className="oi-summary-grid oi-near-grid"><div><span>CALL OI CHANGE</span><strong className={oiBands?.near.callChange == null ? '' : oiBands.near.callChange >= 0 ? 'up' : 'down'}>{signedOi(oiBands?.near.callChange)}</strong></div><div><span>PUT OI CHANGE</span><strong className={oiBands?.near.putChange == null ? '' : oiBands.near.putChange >= 0 ? 'up' : 'down'}>{signedOi(oiBands?.near.putChange)}</strong></div><div><span>PCR (OI CHANGE)</span><strong>{fmt(oiBands?.near.pcr)}</strong></div></div>
        </div>
        <div className="panel metric-panel">
          <div className="panel-title-row"><h3>Contract OI · ±20 strikes</h3><span className="unavailable-pill">{chainLoading ? 'LOADING' : chainError ? 'API ERROR' : chain.length ? 'SNAPSHOT' : 'NO DATA'}</span></div>
          <p className="oi-panel-caption">Total OI around ATM {oiBands?.atm == null ? '' : `(${fmt(oiBands.atm, 0)})`} · {symbols.find(symbol => symbol.id === selected)?.label || selected}</p>
          {chainError && <div className="oi-inline-error">{chainError}</div>}
          <div className="oi-summary-grid oi-contract-grid"><div><span>TOTAL CALLS</span><strong>{fmt(oiBands?.wide.callOi, 0)}</strong></div><div><span>TOTAL PUTS</span><strong>{fmt(oiBands?.wide.putOi, 0)}</strong></div><div><span>PCR</span><strong>{fmt(oiBands?.wide.pcr)}</strong></div></div>
        </div>
      </section>
      <nav className="module-tabs">{modules.map(m => <button className={module === m ? 'current' : ''} key={m} onClick={() => setModule(m)}>{m}{m === 'Option Chain' && <span className="tab-count">{chain.length || '—'}</span>}</button>)}</nav>
      <section className="content-grid">
        <div className="primary-column">
          {module === 'Option Chain' ? <OptionPanel selected={selected} chain={chain} loading={chainLoading} error={chainError} expiry={expiry} setExpiry={setExpiry} pcr={pcr} spot={quote?.lastPrice} showAll={showAllStrikes} setShowAll={setShowAllStrikes}/> : module === 'Futures' ? <FuturesPanel rows={futures} loading={futuresLoading} error={futuresError} spots={data.indices}/> : module === 'OI Analytics' ? <AnalyticsPanel chain={chain} spot={quote?.lastPrice} loading={chainLoading} error={chainError}/> : module === 'Technicals' ? <TechnicalsPanel quote={quote} data={data} indicators={indicators} candles={candles} loading={candlesLoading} error={candlesError}/> : module === 'Strategy Lab' ? <StrategyPanel apiBaseUrl={API} password={password} onUnauthorized={onUnauthorized} onSelectIndex={selectSymbol} expiry={expiry} setExpiry={setExpiry} quote={quote} candles={candles} indicators={indicators} candlesLoading={candlesLoading} candlesError={candlesError} chain={chain} chainLoading={chainLoading} chainError={chainError} chainLotSize={chainLotSize} selected={selected}/> : <OverviewPanel selected={selected} expiry={expiry} candles={chartCandles} loading={chartLoading} error={chartError} onRefresh={() => setChartRefreshKey(key => key + 1)} indicators={chartSettings.indicators} onIndicatorsChange={updateChartIndicators} timeframe={chartSettings.timeframe} onTimeframeChange={updateChartTimeframe} supertrend={chartSettings.supertrend} onSupertrendChange={updateSupertrend} theme={theme} saveError={chartSaveError} oiMovers={oiMovers} oiLoading={chainLoading} oiError={chainError}/>}
        </div>
        <aside className="side-column"><div className="panel focus-card"><div className="panel-head"><div><span className="eyebrow-small">SELECTED INSTRUMENT</span><h3>{symbols.find(s => s.id === selected)?.label}</h3></div><button className="dots">•••</button></div><div className="focus-price">{fmt(quote?.lastPrice)}<span className={!quote ? 'muted' : (quote.change || 0) >= 0 ? 'up' : 'down'}>{quote ? `${(quote.change || 0) >= 0 ? '+' : '−'}${fmt(Math.abs(quote.change || 0))}` : 'Live quote unavailable'}</span></div><div className="focus-meta"><span><i/> {quote ? 'Snapshot received' : 'No live snapshot'}</span><span>{ago(quote?.timestamp || data.asOf)}</span></div><div className="focus-chart"><div className="chart-empty"><Activity size={18}/><span>{quote ? "Intraday chart needs candle history" : "No verified price history"}</span></div></div><div className="chart-axis"><span>SESSION OPEN</span><span>SNAPSHOT VIEW</span><span>NOW</span></div></div>
          <div className="panel quick-stats"><div className="panel-title-row"><h3>Session snapshot</h3><span className="tiny-live"><i/> DATA</span></div><div className="stat-row"><span>Open</span><strong>{fmt(quote?.ohlc?.open)}</strong></div><div className="stat-row"><span>High</span><strong>{fmt(quote?.ohlc?.high)}</strong></div><div className="stat-row"><span>Low</span><strong>{fmt(quote?.ohlc?.low)}</strong></div><div className="stat-row"><span>Volume</span><strong>{quote?.volume == null ? '—' : quote.volume.toLocaleString('en-IN')}</strong></div><div className="stat-row"><span>Open interest</span><strong>{quote?.oi == null ? '—' : quote.oi.toLocaleString('en-IN')}</strong></div></div>
          <div className="secure-note"><ShieldCheck size={15}/><span><strong>Private by design</strong><br/>Credentials stay server-side; this tab session is protected.</span></div>
        </aside>
      </section>
      </>}
      <footer><span>TRADELY <b>{screen === 'swing-trade' ? 'SWING TRADE' : screen === 'paper-trading' ? 'PAPER TRADING' : 'INDEX TERMINAL'}</b> <span className="footer-version">v0.1.0</span></span><span><Signal size={12}/> SOURCE: UPSTOX API {screen === 'swing-trade' ? '· ON-DEMAND SCAN' : data.mode === 'demo' ? '· EMPTY STATE' : '· SNAPSHOT MODE'} <span className="footer-sep">|</span> <span className="footer-lock"><LockKeyhole size={11}/> PRIVATE SESSION</span></span></footer>
    </main>
    {showAccess && <div className="modal-backdrop"><form className="access-modal" onSubmit={unlock}><button type="button" className="modal-close" onClick={() => password ? setShowAccess(false) : null}><X size={16}/></button><div className="modal-icon"><LockKeyhole size={21}/></div><span className="eyebrow-small">PRIVATE WORKSPACE</span><h2>Unlock your terminal</h2><p>Enter the dashboard password configured on your backend. It stays in this tab session only.</p><label htmlFor="pw">DASHBOARD PASSWORD</label><input id="pw" autoFocus type="password" autoComplete="current-password" value={passwordDraft} onChange={e => setPasswordDraft(e.target.value)} placeholder="••••••••••••"/><button className="unlock-btn" type="submit">Connect securely <ArrowUpRight size={15}/></button><span className="modal-foot"><ShieldCheck size={13}/> Never enter your Upstox token here.</span></form></div>}
  </div>
}

function OverviewPanel({ selected, expiry, candles, loading, error, onRefresh, indicators, onIndicatorsChange, timeframe, onTimeframeChange, supertrend, onSupertrendChange, theme, saveError, oiMovers, oiLoading, oiError }: {
  selected: string
  expiry: string
  candles: Candle[]
  loading: boolean
  error: string
  onRefresh: () => void
  indicators: ChartIndicators
  onIndicatorsChange: (indicators: ChartIndicators) => void
  timeframe: ChartTimeframe
  onTimeframeChange: (timeframe: ChartTimeframe) => void
  supertrend: SupertrendSettings
  onSupertrendChange: (settings: SupertrendSettings) => void
  theme: 'dark' | 'light'
  saveError: string
  oiMovers: OiMover[]
  oiLoading: boolean
  oiError: string
}) {
  const label = symbols.find(symbol => symbol.id === selected)?.label || selected
  return <>
    <section className="panel oi-movers-panel" aria-live="polite">
      <div className="oi-movers-heading">
        <div><span className="eyebrow-small">OPTIONS POSITIONING</span><h2>Top 5 OI change</h2><p>{label} · {expiry.replace(/_/g, ' ')} · ranked by largest absolute change within 10 strikes either side of ATM</p></div>
        <span className={`unavailable-pill ${oiLoading ? 'oi-loading-pill' : ''}`}>{oiLoading ? 'UPDATING' : oiError ? 'UNAVAILABLE' : oiMovers.length ? 'SNAPSHOT' : 'NO CHANGE'}</span>
      </div>
      {oiError
        ? <div className="oi-movers-empty">{oiError}</div>
        : selected === 'INDIA_VIX'
          ? <div className="oi-movers-empty">Option-chain OI changes are available for NIFTY and BANK NIFTY, not India VIX.</div>
          : oiLoading && !oiMovers.length
            ? <div className="oi-movers-empty">Loading option-chain open interest…</div>
            : oiMovers.length
              ? <div className="oi-movers-list">{oiMovers.map((mover, index) => <div className="oi-mover-row" key={`${mover.side}-${mover.strike}`}>
                <span className="oi-mover-rank">{String(index + 1).padStart(2, '0')}</span>
                <span className={`oi-mover-side ${mover.change > 0 ? 'up' : 'down'}`}>{mover.side}</span>
                <strong className="oi-mover-contract">{mover.strike.toLocaleString('en-IN')} {mover.side === 'CALL' ? 'CE' : 'PE'}</strong>
                <span className={`oi-mover-change ${mover.change > 0 ? 'up' : 'down'}`}>{mover.change > 0 ? '+' : '−'}{Math.abs(mover.change).toLocaleString('en-IN')}</span>
              </div>)}</div>
              : <div className="oi-movers-empty">No non-zero OI changes with previous OI are available in this option-chain snapshot.</div>}
      <p className="oi-movers-note">Change = current OI − previous OI. Green indicates OI increased; red indicates OI decreased. Refreshes every minute during NSE market hours.</p>
    </section>
    <div className="panel overview-card">
      <div className="panel-heading">
        <div><span className="eyebrow-small">MARKET OVERVIEW</span><h2>Market chart</h2><p>Upstox historical and current-session candles for {label}; choose the candle interval below. Time labels use IST. Auto-refreshes every minute during regular and scheduled special sessions.</p></div>
        <div className="chart-refresh-actions"><button className="chart-refresh-button" type="button" onClick={onRefresh} disabled={loading} aria-label="Refresh chart candles" title="Fetch the latest chart candles"><RefreshCw size={13}/> Refresh chart</button><span className="period-chip"><Clock3 size={13}/> {chartTimeframes.find(option => option.value === timeframe)?.name.toUpperCase() || '15 MINUTES'}</span></div>
      </div>
      <MarketChart candles={candles} symbol={selected} label={label} indicators={indicators} onIndicatorsChange={onIndicatorsChange} timeframe={timeframe} onTimeframeChange={onTimeframeChange} supertrend={supertrend} onSupertrendChange={onSupertrendChange} loading={loading} error={error} theme={theme} saveError={saveError}/>
      <div className="overview-legend"><span><i className="legend-line"/> VERIFIED UPSTOX CANDLES</span><span>Indicator settings save in this browser</span></div>
    </div>
  </>
}
function FuturesPanel({ rows, loading, error, spots }: { rows: FutureRow[]; loading: boolean; error: string; spots: Record<string, Quote> }) { const visibleRows = [...rows].sort((a,b) => (['NIFTY','BANKNIFTY'].indexOf(a.symbol) - ['NIFTY','BANKNIFTY'].indexOf(b.symbol))); return <div className="panel module-panel"><div className="panel-heading"><div><span className="eyebrow-small">DERIVATIVES</span><h2>Index futures</h2><p>Current month contract snapshots from Upstox instrument search and quotes.</p></div><span className="unavailable-pill">{loading ? 'LOADING' : error ? 'API ERROR' : rows.length ? 'SNAPSHOT' : 'NO DATA'}</span></div>{error && <div className="inline-error">{error}</div>}{loading ? <div className="futures-empty"><Layers3 size={24}/><strong>Finding current month contracts…</strong><span>Resolving live instrument keys and fetching verified quotes from Upstox.</span></div> : visibleRows.length ? <div className="table-scroll"><table className="futures-table"><thead><tr><th>CONTRACT</th><th>EXPIRY</th><th>FUTURES LTP</th><th>BASIS</th><th>OPEN INTEREST</th><th>OI CHANGE</th></tr></thead><tbody>{visibleRows.map(row => { const spot = spots[row.symbol]?.lastPrice; const basis = spot == null || row.lastPrice == null ? null : row.lastPrice - spot; const oiChange = row.oi == null || row.previousOi == null ? null : row.oi - row.previousOi; return <tr key={row.symbol}><td className="futures-contract">{row.tradingSymbol || row.symbol}</td><td>{row.expiry || '—'}</td><td>{fmt(row.lastPrice)}</td><td className={basis == null ? '' : basis >= 0 ? 'up' : 'down'}>{basis == null ? '—' : `${basis >= 0 ? '+' : '−'}${fmt(Math.abs(basis))}`}</td><td>{fmt(row.oi,0)}</td><td className={oiChange == null ? '' : oiChange >= 0 ? 'up' : 'down'}>{oiChange == null ? '—' : `${oiChange >= 0 ? '+' : '−'}${Math.abs(oiChange).toLocaleString('en-IN')}`}</td></tr> })}</tbody></table></div> : <div className="futures-empty"><Layers3 size={24}/><strong>{error ? 'Futures data unavailable' : 'No current month futures returned'}</strong><span>{error || 'Upstox returned no current contracts for these index symbols. Confirm the token entitlement and try again during market hours.'}</span></div>}</div> }
function OptionPanel({ selected, chain, loading, error, expiry, setExpiry, pcr, spot, showAll, setShowAll }: { selected: string; chain: ChainRow[]; loading: boolean; error: string; expiry: string; setExpiry: (v: string) => void; pcr: number | null; spot?: number | null; showAll: boolean; setShowAll: (v: boolean) => void }) { const sorted = [...chain].sort((a,b)=>(a.strike_price||0)-(b.strike_price||0)); const atmIndex = sorted.reduce((best,r,i)=>Math.abs((r.strike_price||0)-(spot||0))<Math.abs((sorted[best]?.strike_price||0)-(spot||0))?i:best,0); const visible = showAll || spot == null ? sorted : sorted.slice(Math.max(0,atmIndex-5),atmIndex+6); return <div className="panel chain-panel"><div className="panel-heading"><div><span className="eyebrow-small">DERIVATIVES</span><h2>Option chain</h2><p>{symbols.find(s => s.id === selected)?.label} calls and puts · official chain response</p></div><label className="expiry-select"><span>EXPIRY</span><button className="strike-toggle" type="button" onClick={()=>setShowAll(!showAll)}>{showAll ? 'ATM � 5' : 'Show all'}</button><select value={expiry} onChange={e => setExpiry(e.target.value)}><option value="current_week">Current week</option><option value="next_week">Next week</option><option value="current_month">Current month</option><option value="next_month">Next month</option></select><ChevronDown size={13}/></label></div><div className="chain-summary"><div><span>PUT / CALL OI</span><strong>{pcr == null ? '—' : fmt(pcr, 2)}</strong></div><div><span>CALL OPEN INTEREST</span><strong>{chain.length ? chain.reduce((n,r)=>n+(r.call_options?.market_data?.oi||0),0).toLocaleString('en-IN') : '—'}</strong></div><div><span>PUT OPEN INTEREST</span><strong>{chain.length ? chain.reduce((n,r)=>n+(r.put_options?.market_data?.oi||0),0).toLocaleString('en-IN') : '—'}</strong></div><div><span>STRIKES</span><strong>{chain.length || '—'}</strong></div></div>{error && <div className="inline-error">{error}</div>}<div className="table-scroll"><table className="chain-table"><thead><tr><th colSpan={4} className="call-head">CALLS</th><th className="strike-head">STRIKE</th><th colSpan={4} className="put-head">PUTS</th></tr><tr><th>OI</th><th>VOLUME</th><th>IV</th><th>LTP</th><th>PRICE</th><th>LTP</th><th>IV</th><th>VOLUME</th><th>OI</th></tr></thead><tbody>{loading ? <tr><td colSpan={9} className="table-empty">Loading verified option chain…</td></tr> : visible.length ? visible.map(r => <tr key={r.strike_price}><td>{fmt(r.call_options?.market_data?.oi,0)}</td><td>{fmt(r.call_options?.market_data?.volume,0)}</td><td>{fmt(r.call_options?.option_greeks?.iv,1)}</td><td>{fmt(r.call_options?.market_data?.ltp)}</td><td className="strike-cell">{fmt(r.strike_price,0)}</td><td>{fmt(r.put_options?.market_data?.ltp)}</td><td>{fmt(r.put_options?.option_greeks?.iv,1)}</td><td>{fmt(r.put_options?.market_data?.volume,0)}</td><td>{fmt(r.put_options?.market_data?.oi,0)}</td></tr>) : <tr><td colSpan={9} className="table-empty">{selected === 'INDIA_VIX' ? 'India VIX has no option chain.' : 'No live chain rows. Configure a valid token and try again.'}</td></tr>}</tbody></table></div><div className="chain-foot"><span><i/> Open interest and IV are shown only when returned by Upstox.</span><span>Snapshot · {visible.length ? `${visible.length} of ${chain.length} strikes` : 'No data'}</span></div></div> }

function AnalyticsPanel({ chain, spot, loading, error }: { chain: ChainRow[]; spot?: number | null; loading: boolean; error: string }) {
  const [range, setRange] = useState<OiStrikeRange>(10)
  const visibleRows = useMemo(() => {
    const strikes = chain
      .filter(row => row.strike_price != null && Number.isFinite(row.strike_price))
      .sort((a, b) => (a.strike_price || 0) - (b.strike_price || 0))
    if (range === 'all' || !strikes.length) return strikes
    const atmIndex = spot == null
      ? Math.floor(strikes.length / 2)
      : strikes.reduce((best, row, index) =>
        Math.abs((row.strike_price || 0) - spot) < Math.abs((strikes[best]?.strike_price || 0) - spot) ? index : best, 0)
    return strikes.slice(Math.max(0, atmIndex - range), atmIndex + range + 1)
  }, [chain, range, spot])
  const stats = useMemo(() => visibleRows.reduce((acc, row) => {
    const call = row.call_options?.market_data
    const put = row.put_options?.market_data
    if (call?.oi != null && Number.isFinite(call.oi)) { acc.callOi += call.oi; acc.callCount += 1 }
    if (put?.oi != null && Number.isFinite(put.oi)) { acc.putOi += put.oi; acc.putCount += 1 }
    if (call?.oi != null && call.prev_oi != null && Number.isFinite(call.oi) && Number.isFinite(call.prev_oi)) { acc.callChange += call.oi - call.prev_oi; acc.callChangeCount += 1 }
    if (put?.oi != null && put.prev_oi != null && Number.isFinite(put.oi) && Number.isFinite(put.prev_oi)) { acc.putChange += put.oi - put.prev_oi; acc.putChangeCount += 1 }
    return acc
  }, { callOi: 0, putOi: 0, callCount: 0, putCount: 0, callChange: 0, putChange: 0, callChangeCount: 0, putChangeCount: 0 }), [visibleRows])
  const pcr = stats.callCount && stats.putCount && stats.callOi > 0 ? stats.putOi / stats.callOi : null
  const signed = (value: number) => `${value >= 0 ? '+' : '-'}${Math.abs(value).toLocaleString('en-IN')}`
  const displayedStrikeCount = visibleRows.length
  const rangeLabel = range === 'all' ? `Across ${displayedStrikeCount} returned strikes` : `Across ±${range} ATM strikes`
  return <div className="panel module-panel"><div className="panel-heading"><div><span className="eyebrow-small">POSITIONING</span><h2>Open interest analytics</h2><p>Computed only from the current option-chain response.</p></div><span className="period-chip"><Radio size={13}/> SNAPSHOT</span></div><div className="analytics-cards oi-analytics-cards"><div><span>PUT / CALL RATIO</span><strong>{pcr == null ? '-' : fmt(pcr,2)}</strong><small>Put OI / Call OI · {displayedStrikeCount} strikes</small></div><div><span>CALL OI</span><strong>{stats.callCount ? stats.callOi.toLocaleString('en-IN') : '-'}</strong><small>{rangeLabel}</small></div><div><span>PUT OI</span><strong>{stats.putCount ? stats.putOi.toLocaleString('en-IN') : '-'}</strong><small>{rangeLabel}</small></div><div><span>CALL OI CHANGE</span><strong className={stats.callChange >= 0 ? 'up' : 'down'}>{stats.callChangeCount ? signed(stats.callChange) : '-'}</strong><small>{stats.callChangeCount ? `Previous OI available for ${stats.callChangeCount} strikes` : 'Previous OI unavailable'}</small></div><div><span>PUT OI CHANGE</span><strong className={stats.putChange >= 0 ? 'up' : 'down'}>{stats.putChangeCount ? signed(stats.putChange) : '-'}</strong><small>{stats.putChangeCount ? `Previous OI available for ${stats.putChangeCount} strikes` : 'Previous OI unavailable'}</small></div></div><OiChangeChart chain={chain} spot={spot} loading={loading} error={error} range={range} onRangeChange={setRange}/></div>
}

function TechnicalsPanel({ quote, data, indicators, candles, loading, error }: { quote?: Quote; data: Dashboard; indicators: Indicators; candles: Candle[]; loading: boolean; error: string }) { const o = quote?.ohlc; return <div className="panel module-panel"><div className="panel-heading"><div><span className="eyebrow-small">PRICE STRUCTURE � DAILY</span><h2>Technical indicators</h2><p>Calculated from verified Upstox daily candles � {candles.length} bars loaded.</p></div><span className="period-chip"><Clock3 size={13}/> DAILY</span></div>{error && <div className="inline-error">{error}</div>}<IndicatorCards indicators={indicators} loading={loading}/><div className="signal-explainer"><strong>How to read this</strong><span>EMA shows trend direction, RSI indicates momentum, MACD histogram shows momentum change, and Supertrend marks a volatility-based trend level. These are historical indicators, not predictions.</span></div><div className="snapshot-metrics technical-snapshot"><div><span>SESSION OPEN</span><strong>{fmt(o?.open)}</strong></div><div><span>SESSION HIGH</span><strong>{fmt(o?.high)}</strong></div><div><span>SESSION LOW</span><strong>{fmt(o?.low)}</strong></div><div><span>LAST SNAPSHOT</span><strong>{fmt(quote?.lastPrice)}</strong></div></div>{!candles.length && !loading && <div className="futures-empty"><Activity size={24}/><strong>{quote ? 'Candle history unavailable' : 'Waiting for verified OHLC data'}</strong><span>{error || data.message || 'This token may not have access to historical candles.'}</span></div>}</div> }

function IndicatorCards({ indicators, loading }: { indicators: Indicators; loading: boolean }) { const v=(n:number|null,d=2)=>n==null?'�':fmt(n,d); return <div className="analytics-cards indicator-cards"><div><span>EMA 20 / EMA 50</span><strong>{loading?'�':v(indicators.ema20)} / {v(indicators.ema50)}</strong><small>{indicators.ema20==null||indicators.ema50==null?'Need candle history':indicators.ema20>indicators.ema50?'Short trend above long trend':'Short trend below long trend'}</small></div><div><span>RSI � 14</span><strong>{loading?'�':v(indicators.rsi,1)}</strong><small>{indicators.rsi==null?'Need 15+ closes':indicators.rsi>=70?'Elevated momentum':indicators.rsi<=30?'Weak momentum':'Between 30 and 70'}</small></div><div><span>MACD HISTOGRAM</span><strong>{loading?'�':v(indicators.macdHist,2)}</strong><small>{indicators.macdHist==null?'Need 35+ closes':indicators.macdHist>=0?'Positive momentum':'Negative momentum'}</small></div><div><span>SUPERTREND � 10, 3</span><strong>{loading?'�':v(indicators.supertrend)}</strong><small>{indicators.supertrend==null?'Need candle history':indicators.supertrendUp?'Uptrend condition':'Downtrend condition'}</small></div></div> }

function StrategyPanel({ apiBaseUrl, password, onUnauthorized, onSelectIndex, quote, candles, indicators, candlesLoading, candlesError, chain, chainLoading, chainError, chainLotSize, selected, expiry, setExpiry }: { apiBaseUrl: string; password: string; onUnauthorized: () => void; onSelectIndex: (symbol: string) => void; quote?: Quote; candles: Candle[]; indicators: Indicators; candlesLoading: boolean; candlesError: string; chain: ChainRow[]; chainLoading: boolean; chainError: string; chainLotSize?: number; selected: string; expiry: string; setExpiry: (value: string) => void }) {
  const [stockInput, setStockInput] = useState('')
  const [stockSymbol, setStockSymbol] = useState('')
  const [stockChain, setStockChain] = useState<ChainRow[]>([])
  const [stockLoading, setStockLoading] = useState(false)
  const [stockError, setStockError] = useState('')
  const [stockSpot, setStockSpot] = useState<number | null>(null)
  const [stockLotSize, setStockLotSize] = useState<number | undefined>()
  const requestBuilderUnderlying = (symbol: string) => {
    if (symbol === 'NIFTY' || symbol === 'BANKNIFTY') {
      setStockSymbol(''); setStockInput(''); onSelectIndex(symbol)
    } else {
      setStockInput(symbol); setStockSymbol(symbol)
    }
  }
  useEffect(() => {
    if (!stockSymbol || !password) { setStockChain([]); setStockSpot(null); setStockLotSize(undefined); setStockLoading(false); setStockError(''); return }
    let live = true
    setStockChain([]); setStockLoading(true); setStockError('')
    fetch(`${apiBaseUrl}/api/option-chain-stock/${encodeURIComponent(stockSymbol)}?expiry=${expiry}`, { headers: { 'X-Dashboard-Password': password } })
      .then(async response => { const body = await response.json(); if (response.status === 401) { onUnauthorized(); throw new Error('Dashboard access expired. Unlock it again to continue.') }; if (!response.ok) throw new Error(body.detail || 'Could not load this stock option chain.'); return body })
      .then(body => { if (live) { setStockChain(body.rows || []); setStockSpot(body.spot ?? body.rows?.[0]?.underlying_spot_price ?? null); setStockLotSize(body.lotSize || undefined) } })
      .catch(error => { if (live) { setStockChain([]); setStockError(error instanceof Error ? error.message : 'Could not load this stock option chain.') } })
      .finally(() => { if (live) setStockLoading(false) })
    return () => { live = false }
  }, [apiBaseUrl, onUnauthorized, password, stockSymbol, expiry])
  const builderSelected = stockSymbol || selected
  const builderChain = stockSymbol ? stockChain : chain
  const builderLoading = stockSymbol ? stockLoading : chainLoading
  const builderError = stockSymbol ? stockError : chainError
  const builderSpot = stockSymbol ? stockSpot : quote?.lastPrice
  const directional = indicators.ema20 == null || indicators.ema50 == null || indicators.supertrendUp == null ? 'Waiting for candle history' : indicators.ema20 > indicators.ema50 && indicators.supertrendUp ? 'Bullish trend confluence' : indicators.ema20 < indicators.ema50 && !indicators.supertrendUp ? 'Bearish trend confluence' : 'Mixed signals'
  const entry = quote?.lastPrice ?? null
  const stop = indicators.supertrend
  const risk = entry != null && stop != null ? Math.abs(entry - stop) : null
  const target = entry != null && risk != null ? (indicators.supertrendUp ? entry + 2 * risk : entry - 2 * risk) : null
  const hasSignal = directional.includes('confluence')
  return <div className="strategy-stack">
    <div className="panel module-panel"><div className="panel-heading"><div><span className="eyebrow-small">SWING CONTEXT · DAILY</span><h2>Technical context</h2><p>{symbols.find(symbol => symbol.id === selected)?.label} · {candles.length} verified candles loaded.</p></div><span className="unavailable-pill">{candlesLoading ? 'LOADING' : candles.length ? 'DAILY SIGNAL' : 'NO DATA'}</span></div>
      {candlesError && <div className="inline-error">{candlesError}</div>}
      <IndicatorCards indicators={indicators} loading={candlesLoading}/>
      <div className="swing-box"><span className="eyebrow-small">DIRECTIONAL FILTER · CONTEXT ONLY</span><strong className={directional.startsWith('Bullish') ? 'up' : directional.startsWith('Bearish') ? 'down' : ''}>{directional}</strong><div className="swing-levels"><span>Reference close <b>{fmt(entry)}</b></span><span>Supertrend <b>{fmt(stop)}</b></span><span>Illustrative 2R level <b>{hasSignal ? fmt(target) : '—'}</b></span></div><small>Indicator alignment is context, not a recommendation or probability. Confirm your own entry, liquidity, gap risk, and risk limits.</small></div>
    </div>
    <div className="builder-underlying-controls"><label htmlFor="builder-stock-symbol">BUILD FOR AN NSE F&amp;O STOCK</label><div><input id="builder-stock-symbol" value={stockInput} onChange={event => setStockInput(event.target.value.toUpperCase())} placeholder="Enter symbol, e.g. RELIANCE, SBIN" onKeyDown={event => { if (event.key === 'Enter' && stockInput.trim()) setStockSymbol(stockInput.trim().toUpperCase()) }}/><button type="button" onClick={() => setStockSymbol(stockInput.trim().toUpperCase())} disabled={!stockInput.trim() || stockLoading}>Load stock chain</button>{stockSymbol && <button type="button" className="builder-use-index" onClick={() => { setStockSymbol(''); setStockInput('') }}>Use terminal index ({selected})</button>}</div><small>Only stocks with current NSE F&amp;O contracts are accepted. Stock option quotes and expiries come from Upstox.</small></div>
    <OptionsStrategyBuilder apiBaseUrl={apiBaseUrl} password={password} onUnauthorized={onUnauthorized} onRequestUnderlying={requestBuilderUnderlying} selected={builderSelected} expiry={expiry} setExpiry={setExpiry} spot={builderSpot} chain={builderChain} chainLoading={builderLoading} chainError={builderError} suggestedLotSize={stockSymbol ? stockLotSize : chainLotSize}/>
  </div>
}
function calculateIndicators(input: Candle[]): Indicators { const bars=[...input].sort((a,b)=>Date.parse(a[0])-Date.parse(b[0])); const closes=bars.map(c=>c[4]).filter(Number.isFinite); if(closes.length<2)return {ema20:null,ema50:null,rsi:null,macdHist:null,supertrend:null,supertrendUp:null}; const ema=(period:number)=>{if(closes.length<period)return null; const alpha=2/(period+1); let v=closes.slice(0,period).reduce((a,b)=>a+b,0)/period; for(const n of closes.slice(period))v=n*alpha+v*(1-alpha);return v}; const gains:number[]=[],losses:number[]=[]; for(let i=1;i<closes.length;i++){const d=closes[i]-closes[i-1];gains.push(Math.max(d,0));losses.push(Math.max(-d,0))} let rsi:number|null=null;if(gains.length>=14){let ag=gains.slice(0,14).reduce((a,b)=>a+b,0)/14,al=losses.slice(0,14).reduce((a,b)=>a+b,0)/14;for(let i=14;i<gains.length;i++){ag=(ag*13+gains[i])/14;al=(al*13+losses[i])/14}rsi=al===0?100:100-100/(1+ag/al)} const emaSeries=(period:number)=>{if(closes.length<period)return [] as number[];const alpha=2/(period+1);const out=Array(closes.length).fill(null) as (number|null)[];let v=closes.slice(0,period).reduce((a,b)=>a+b,0)/period;out[period-1]=v;for(let i=period;i<closes.length;i++){v=closes[i]*alpha+v*(1-alpha);out[i]=v}return out};const e12=emaSeries(12),e26=emaSeries(26);const macd=closes.map((_,i)=>e12[i]!=null&&e26[i]!=null?e12[i]!-e26[i]!:null);const m=macd.filter((x):x is number=>x!=null);let macdHist:number|null=null;if(m.length>=9){const a=2/10;let sig=m.slice(0,9).reduce((x,y)=>x+y,0)/9;for(const n of m.slice(9))sig=n*a+sig*(1-a);macdHist=m[m.length-1]-sig} let supertrend:number|null=null,supertrendUp:boolean|null=null;if(bars.length>=11){let trs:number[]=[];for(let i=1;i<bars.length;i++){const c=bars[i],prev=bars[i-1];trs.push(Math.max(c[2]-c[3],Math.abs(c[2]-prev[4]),Math.abs(c[3]-prev[4])))}let upper=0,lower=0,trend=true;for(let i=9;i<trs.length;i++){const atr=trs.slice(i-9,i+1).reduce((a,b)=>a+b,0)/10;const bar=bars[i+1],mid=(bar[2]+bar[3])/2;const basicU=mid+3*atr,basicL=mid-3*atr;upper=i===9?basicU:(basicU<upper||bars[i][4]>upper?basicU:upper);lower=i===9?basicL:(basicL>lower||bars[i][4]<lower?basicL:lower);if(trend&&bar[4]<lower)trend=false;else if(!trend&&bar[4]>upper)trend=true;supertrend=trend?lower:upper;supertrendUp=trend}} return {ema20:ema(20),ema50:ema(50),rsi,macdHist,supertrend,supertrendUp}; }
type Indicators = {ema20:number|null;ema50:number|null;rsi:number|null;macdHist:number|null;supertrend:number|null;supertrendUp:boolean|null}


export default App
