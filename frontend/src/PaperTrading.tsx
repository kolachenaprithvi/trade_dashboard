import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Activity, Plus, RefreshCw, X } from 'lucide-react'

type PaperTrade = {
  id: string
  strategy: string
  instrument: string
  direction: 'LONG' | 'SHORT'
  quantity: number
  multiplier: number
  entry_price: number
  exit_price: number | null
  fees: number
  stop_loss: number | null
  target_price: number | null
  notes: string
  legs?: Array<{ action: 'BUY' | 'SELL'; type: 'CALL' | 'PUT'; strike: number; premium: number; ratio: number; exit_premium?: number }> | null
  status: 'OPEN' | 'CLOSED'
  pnl: number | null
  opened_at: string
  closed_at: string | null
}

type PaperStrategy = {
  id: string
  name: string
  description: string
  entry_rules: string
  exit_rules: string
  created_at: string
  structure?: { kind?: string; underlying?: string; expiry?: string; lots?: number; lotSize?: number; legs?: Array<{ action: 'BUY' | 'SELL'; type: 'CALL' | 'PUT'; strike: number; premium: number; ratio: number }> } | null
}

type StrategyStats = {
  strategy: string
  closed_trades: number
  wins: number
  win_rate: number
  net_pnl: number
  average_win: number | null
  average_loss: number | null
  expectancy: number
}

type Performance = {
  open_trades: number
  closed_trades: number
  wins: number
  losses: number
  breakeven: number
  win_rate: number | null
  net_realized_pnl: number
  average_win: number | null
  average_loss: number | null
  profit_factor: number | null
  max_drawdown: number
  strategies: StrategyStats[]
}
type OpenMark = { pnl: number | null; asOf: string | null; stale: boolean; error?: string }

type Props = { apiBaseUrl: string; password: string; onUnauthorized: () => void }
const emptyPerformance: Performance = { open_trades: 0, closed_trades: 0, wins: 0, losses: 0, breakeven: 0, win_rate: null, net_realized_pnl: 0, average_win: null, average_loss: null, profit_factor: null, max_drawdown: 0, strategies: [] }
const money = (value: number | null | undefined) => value == null ? '—' : `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const number = (value: number | null | undefined) => value == null ? '—' : value.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const localTime = (value: string | null | undefined) => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'

export default function PaperTrading({ apiBaseUrl, password, onUnauthorized }: Props) {
  const [trades, setTrades] = useState<PaperTrade[]>([])
  const [strategies, setStrategies] = useState<PaperStrategy[]>([])
  const [performance, setPerformance] = useState<Performance>(emptyPerformance)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savingStrategy, setSavingStrategy] = useState(false)
  const [showSavedStrategies, setShowSavedStrategies] = useState(false)
  const [marks, setMarks] = useState<Record<string, OpenMark>>({})
  const [marksLoading, setMarksLoading] = useState(false)
  const [marksError, setMarksError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [closingId, setClosingId] = useState<string | null>(null)
  const [exitPrice, setExitPrice] = useState('')
  const [strategyForm, setStrategyForm] = useState({ name: '', description: '', entry_rules: '', exit_rules: '' })
  const [form, setForm] = useState({ strategy: '', instrument: 'BANKNIFTY', direction: 'LONG', quantity: '1', multiplier: '1', entry_price: '', fees: '0', stop_loss: '', target_price: '', notes: '' })

  const request = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 20_000)
    try {
      const response = await fetch(`${apiBaseUrl}${path}`, {
        ...init,
        signal: init?.signal ?? controller.signal,
        headers: { 'X-Dashboard-Password': password, 'Content-Type': 'application/json', ...(init?.headers || {}) },
      })
      const body = await response.json().catch(() => ({})) as { detail?: unknown }
      if (response.status === 401) { onUnauthorized(); throw new Error('Dashboard access expired. Unlock it again to continue.') }
      if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : `Paper-trading API returned HTTP ${response.status}.`)
      return body as T
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === 'AbortError') {
        throw new Error('The paper-trading API did not respond within 20 seconds. Check the API service, then refresh.')
      }
      throw caught
    } finally { window.clearTimeout(timeout) }
  }, [apiBaseUrl, onUnauthorized, password])

  const load = useCallback(async () => {
    if (!password) { setLoading(false); return }
    setLoading(true)
    setError('')
    try {
      const [tradeData, performanceData, strategyData] = await Promise.all([
        request<{ trades: PaperTrade[] }>('/api/paper-trading'),
        request<Performance>('/api/paper-trading/performance'),
        request<{ strategies: PaperStrategy[] }>('/api/paper-trading/strategies'),
      ])
      setTrades(tradeData.trades)
      setPerformance(performanceData)
      setStrategies(strategyData.strategies)
      setForm(current => ({
        ...current,
        strategy: strategyData.strategies.some(item => item.name === current.strategy)
          ? current.strategy
          : strategyData.strategies[0]?.name || '',
      }))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load paper-trading data.')
    } finally { setLoading(false) }
  }, [password, request])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (!password || !trades.some(trade => trade.status === 'OPEN' && trade.legs?.length)) {
      setMarks({}); setMarksError(''); setMarksLoading(false)
      return
    }
    let live = true
    const refreshMarks = async () => {
      setMarksLoading(true); setMarksError('')
      try {
        const response = await request<{ marks: Record<string, OpenMark> }>('/api/paper-trading/marks')
        if (live) setMarks(response.marks || {})
      } catch (caught) {
        if (live) setMarksError(caught instanceof Error ? caught.message : 'Could not refresh open-position P&L.')
      } finally { if (live) setMarksLoading(false) }
    }
    void refreshMarks()
    const timer = window.setInterval(() => void refreshMarks(), 30_000)
    return () => { live = false; window.clearInterval(timer) }
  }, [password, request, trades])

  const submitTrade = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true); setError(''); setNotice('')
    try {
      await request<PaperTrade>('/api/paper-trading', { method: 'POST', body: JSON.stringify({
        ...form,
        quantity: Number(form.quantity), multiplier: Number(form.multiplier),
        entry_price: Number(form.entry_price), fees: Number(form.fees || 0),
        stop_loss: form.stop_loss ? Number(form.stop_loss) : null,
        target_price: form.target_price ? Number(form.target_price) : null,
      }) })
      setNotice('Paper trade saved. No broker order was placed.')
      setForm(current => ({ ...current, entry_price: '', stop_loss: '', target_price: '', notes: '' }))
      await load()
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save paper trade.') }
    finally { setSaving(false) }
  }

  const submitStrategy = async (event: FormEvent) => {
    event.preventDefault()
    setSavingStrategy(true); setError(''); setNotice('')
    try {
      const created = await request<PaperStrategy>('/api/paper-trading/strategies', {
        method: 'POST', body: JSON.stringify(strategyForm),
      })
      setStrategies(current => [...current, created].sort((a, b) => a.name.localeCompare(b.name)))
      setForm(current => ({ ...current, strategy: created.name }))
      setStrategyForm({ name: '', description: '', entry_rules: '', exit_rules: '' })
      setNotice(`Strategy “${created.name}” saved and selected for the next paper trade.`)
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save strategy.') }
    finally { setSavingStrategy(false) }
  }

  const submitClose = async (trade: PaperTrade) => {
    setSaving(true); setError(''); setNotice('')
    try {
      const body = trade.legs?.length ? {} : { exit_price: Number(exitPrice) }
      await request<PaperTrade>(`/api/paper-trading/${trade.id}/close`, { method: 'PATCH', body: JSON.stringify(body) })
      setNotice('Paper trade closed and realized P&L recorded.')
      setClosingId(null); setExitPrice('')
      await load()
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not close paper trade.') }
    finally { setSaving(false) }
  }

  const openTrades = trades.filter(trade => trade.status === 'OPEN')
  const closedTrades = trades.filter(trade => trade.status === 'CLOSED')
  const usableOpenMarks = openTrades.map(trade => marks[trade.id]).filter((mark): mark is OpenMark => mark?.pnl != null)
  const unrealizedPnl = usableOpenMarks.reduce((total, mark) => total + (mark.pnl || 0), 0)

  return <div className="paper-page">
    <section className="heading-row paper-heading"><div><div className="eyebrow"><span className="eyebrow-line"/> SIMULATED EXECUTION · PRIVATE LEDGER</div><h1>Paper Trading</h1><p className="subtitle">Record hypothetical entries and exits, then compare realized results by strategy.</p></div><div className="heading-controls"><span className="paper-sim-badge"><Activity size={13}/> SIMULATION ONLY</span><button className="refresh-btn" onClick={() => void load()} disabled={loading}><RefreshCw size={14}/> Refresh</button></div></section>

    {(error || notice) && <div className={`paper-message ${error ? 'error' : 'success'}`} role="status">{error || notice}{error && <button onClick={() => setError('')} aria-label="Dismiss error"><X size={14}/></button>}</div>}

    <section className="panel paper-section"><div className="panel-heading"><div><span className="eyebrow-small">STRATEGY LIBRARY</span><h2>Save your strategies</h2><p>Define each strategy once, then select it when logging paper trades. Existing trade labels are kept here as selectable names.</p></div><span className="unavailable-pill">{loading ? 'LOADING' : `${strategies.length} SAVED`}</span></div>
      <form className="paper-strategy-form" onSubmit={submitStrategy}>
        <label>STRATEGY NAME<input required maxLength={80} value={strategyForm.name} onChange={event => setStrategyForm({ ...strategyForm, name: event.target.value })} placeholder="e.g. BANKNIFTY opening-range breakout"/></label>
        <label>SUMMARY<input maxLength={1000} value={strategyForm.description} onChange={event => setStrategyForm({ ...strategyForm, description: event.target.value })} placeholder="What market setup is this for?"/></label>
        <label>ENTRY RULES<textarea maxLength={2000} rows={3} value={strategyForm.entry_rules} onChange={event => setStrategyForm({ ...strategyForm, entry_rules: event.target.value })} placeholder="Conditions required before entry"/></label>
        <label>EXIT RULES<textarea maxLength={2000} rows={3} value={strategyForm.exit_rules} onChange={event => setStrategyForm({ ...strategyForm, exit_rules: event.target.value })} placeholder="Stop, target, or invalidation rules"/></label>
        <div className="paper-strategy-foot"><small>Saved strategies are shared with this dashboard’s private paper ledger.</small><button className="refresh-btn paper-submit" type="submit" disabled={savingStrategy || loading}><Plus size={14}/>{savingStrategy ? 'Saving…' : 'Save strategy'}</button></div>
      </form>
      {strategies.length ? <><button type="button" className="paper-strategy-toggle" aria-expanded={showSavedStrategies} onClick={() => setShowSavedStrategies(open => !open)}>{showSavedStrategies ? 'Hide saved strategies' : `Show saved strategies (${strategies.length})`}</button>{showSavedStrategies && <div className="paper-strategy-list">{strategies.map(item => <article className="paper-strategy-card" key={item.id}><div><strong>{item.name}</strong>{item.description && <p>{item.description}</p>}{item.structure && <><p>Saved template · {item.structure.underlying || 'Options'} · {item.structure.expiry?.replace(/_/g, ' ') || 'expiry not saved'} · {item.structure.lots || 1} lot(s) × {item.structure.lotSize || 1}</p><div className="paper-template-legs">{item.structure.legs?.map((leg, index) => <span key={index}>{leg.action} {leg.ratio}× {number(leg.strike)} {leg.type === 'CALL' ? 'CE' : 'PE'} @ {money(leg.premium)}</span>)}</div><small>Template only. To log it as an open position, load it in Strategy Lab and choose “Save &amp; record paper trade.”</small></>}</div><div className="paper-strategy-rules">{item.entry_rules && <span><b>ENTRY</b>{item.entry_rules}</span>}{item.exit_rules && <span><b>EXIT</b>{item.exit_rules}</span>}</div></article>)}</div>}</> : <div className="paper-empty"><span>No saved strategies yet.</span><small>Save a strategy above before recording a paper trade.</small></div>}
    </section>

    <div className="paper-metrics">
      <div className="panel"><span>OPEN TRADES</span><strong>{loading ? '—' : performance.open_trades}</strong><small>Not counted in realized performance</small></div>
      <div className="panel"><span>OPEN UNREALIZED P&amp;L</span><strong className={usableOpenMarks.length ? unrealizedPnl >= 0 ? 'up' : 'down' : ''}>{marksLoading && !usableOpenMarks.length ? 'Getting quote…' : usableOpenMarks.length ? money(unrealizedPnl) : '—'}</strong><small>{usableOpenMarks.length ? `${usableOpenMarks.length} position(s) priced${usableOpenMarks.some(mark => mark.stale) ? ' · stale snapshot' : ' · latest Upstox quote'}${marksLoading ? ' · refreshing' : ''}` : marksError || 'Needs saved option legs and an Upstox quote snapshot.'}</small></div>
      <div className="panel"><span>CLOSED TRADES</span><strong>{loading ? '—' : performance.closed_trades}</strong><small>{performance.wins} wins · {performance.losses} losses · {performance.breakeven} flat</small></div>
      <div className="panel"><span>WIN RATE</span><strong>{loading || performance.win_rate == null ? '—' : `${performance.win_rate}%`}</strong><small>Closed trades with positive net P&amp;L</small></div>
      <div className="panel"><span>REALIZED NET P&amp;L</span><strong className={performance.net_realized_pnl >= 0 ? 'up' : 'down'}>{loading ? '—' : money(performance.net_realized_pnl)}</strong><small>After recorded estimated fees</small></div>
      <div className="panel"><span>EXPECTANCY / TRADE</span><strong>{loading || !performance.closed_trades ? '—' : money(performance.net_realized_pnl / performance.closed_trades)}</strong><small>Mean realized P&amp;L per closed trade</small></div>
      <div className="panel"><span>MAX REALIZED DRAWDOWN</span><strong className={performance.max_drawdown > 0 ? 'down' : ''}>{loading ? '—' : money(performance.max_drawdown)}</strong><small>Peak-to-trough closed-trade sequence</small></div>
    </div>

    <section className="panel paper-section"><div className="panel-heading"><div><span className="eyebrow-small">NEW SIMULATED POSITION</span><h2>Log paper trade</h2><p>Use “Save &amp; record paper trade” in Strategy Lab for options spreads so each leg and its entry premium are stored. This form remains available for single-instrument paper trades.</p></div></div>
      <form className="paper-form" onSubmit={submitTrade}>
        <label>STRATEGY<select required value={form.strategy} disabled={!strategies.length} onChange={event => setForm({ ...form, strategy: event.target.value })}><option value="" disabled>{strategies.length ? 'Select a saved strategy' : 'Save a strategy above first'}</option>{strategies.map(item => <option key={item.id} value={item.name}>{item.name}</option>)}</select></label>
        <label>INSTRUMENT<input required maxLength={120} value={form.instrument} onChange={event => setForm({ ...form, instrument: event.target.value })} placeholder="e.g. BANKNIFTY 31 DEC 56000 CE"/></label>
        <label>DIRECTION<select value={form.direction} onChange={event => setForm({ ...form, direction: event.target.value })}><option value="LONG">Long</option><option value="SHORT">Short</option></select></label>
        <label>ENTRY PRICE<input type="number" min="0.01" step="any" required value={form.entry_price} onChange={event => setForm({ ...form, entry_price: event.target.value })}/></label>
        <label>QUANTITY<input type="number" min="1" step="1" required value={form.quantity} onChange={event => setForm({ ...form, quantity: event.target.value })}/></label>
        <label>CONTRACT MULTIPLIER<input type="number" min="0.01" step="any" required value={form.multiplier} onChange={event => setForm({ ...form, multiplier: event.target.value })}/></label>
        <label>EST. TOTAL FEES<input type="number" min="0" step="any" value={form.fees} onChange={event => setForm({ ...form, fees: event.target.value })}/></label>
        <label>STOP LEVEL <span>(optional)</span><input type="number" min="0.01" step="any" value={form.stop_loss} onChange={event => setForm({ ...form, stop_loss: event.target.value })}/></label>
        <label>TARGET LEVEL <span>(optional)</span><input type="number" min="0.01" step="any" value={form.target_price} onChange={event => setForm({ ...form, target_price: event.target.value })}/></label>
        <label className="paper-notes">SETUP NOTES <textarea maxLength={2000} rows={2} value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} placeholder="Why did this setup qualify? What rule are you testing?"/></label>
        <div className="paper-form-foot"><small>P&amp;L = direction × price change × quantity × multiplier − fees. For options, use the contract lot size as multiplier. Use Strategy Lab to log multi-leg spreads and entry and exit premiums are fetched from Upstox.</small><button className="refresh-btn paper-submit" type="submit" disabled={saving || !strategies.length}><Plus size={14}/>{saving ? 'Saving…' : 'Save paper trade'}</button></div>
      </form>
    </section>

    <section className="panel paper-section"><div className="panel-heading"><div><span className="eyebrow-small">CURRENT EXPOSURE</span><h2>Open paper trades</h2><p>Open spread P&amp;L uses the latest Upstox option quotes and refreshes every 30 seconds. Closing captures fresh quotes for each leg; no broker order is placed.</p></div><span className="unavailable-pill">{loading ? 'LOADING' : `${openTrades.length} OPEN`}</span></div>
      {openTrades.length ? <div className="table-scroll"><table className="paper-table"><thead><tr><th>STRATEGY / INSTRUMENT</th><th>SIDE</th><th>ENTRY</th><th>SIZE × MULTIPLIER</th><th>OPEN P&amp;L</th><th>OPENED</th><th>EXIT / ACTION</th></tr></thead><tbody>{openTrades.map(trade => { const mark = marks[trade.id]; return <tr key={trade.id}><td><strong>{trade.strategy}</strong><small>{trade.instrument}</small>{trade.legs?.map((leg, index) => <small key={index}>{leg.action} {leg.ratio}× {number(leg.strike)} {leg.type === 'CALL' ? 'CE' : 'PE'} · entry {money(leg.premium)}</small>)}{!trade.legs?.length && trade.notes && <small>{trade.notes}</small>}</td><td className={trade.direction === 'LONG' ? 'up' : 'down'}>{trade.direction}</td><td>{money(trade.entry_price)}</td><td>{number(trade.quantity)} lots × {number(trade.multiplier)}</td><td className={mark?.pnl == null ? '' : mark.pnl >= 0 ? 'up' : 'down'}>{mark?.pnl != null ? <><strong>{money(mark.pnl)}</strong><small>{mark.stale ? 'Stale quote' : mark.asOf ? localTime(mark.asOf) : 'Quote time unavailable'}</small></> : <small>{mark?.error || marksError || (trade.legs?.length ? marksLoading ? 'Loading quotes…' : 'Quote unavailable' : '—')}</small>}</td><td>{localTime(trade.opened_at)}</td><td>{closingId === trade.id ? trade.legs?.length ? <div className="paper-close-multileg"><span>Fetch fresh exit quotes for all legs?</span><button onClick={() => void submitClose(trade)} disabled={saving}>{saving ? 'Closing…' : 'Close at latest quote'}</button><button aria-label="Cancel close" onClick={() => setClosingId(null)}><X size={13}/></button></div> : <div className="paper-close-control"><input aria-label="Exit price" type="number" min="0" step="any" autoFocus value={exitPrice} onChange={event => setExitPrice(event.target.value)} placeholder="Exit price"/><button onClick={() => void submitClose(trade)} disabled={saving || exitPrice === ''}>Save exit</button><button aria-label="Cancel close" onClick={() => { setClosingId(null); setExitPrice('') }}><X size={13}/></button></div> : <button className="paper-close-button" onClick={() => { setClosingId(trade.id); setExitPrice('') }}>{trade.legs?.length ? 'Close spread' : 'Close at price'}</button>}</td></tr> })}</tbody></table></div> : <div className="paper-empty"><span>No open positions recorded.</span><small>Log a simulated entry above to begin tracking.</small></div>}
    </section>

    <section className="panel paper-section"><div className="panel-heading"><div><span className="eyebrow-small">STRATEGY REVIEW</span><h2>Results by strategy</h2><p>Only closed trades count. Track the same rule under a consistent strategy name to compare it fairly.</p></div></div>
      {performance.strategies.length ? <div className="table-scroll"><table className="paper-table"><thead><tr><th>STRATEGY</th><th>CLOSED</th><th>WIN RATE</th><th>NET P&amp;L</th><th>AVG WIN</th><th>AVG LOSS</th><th>EXPECTANCY</th></tr></thead><tbody>{performance.strategies.map(item => <tr key={item.strategy}><td><strong>{item.strategy}</strong></td><td>{item.closed_trades}</td><td>{item.win_rate}%</td><td className={item.net_pnl >= 0 ? 'up' : 'down'}>{money(item.net_pnl)}</td><td>{money(item.average_win)}</td><td>{money(item.average_loss)}</td><td className={item.expectancy >= 0 ? 'up' : 'down'}>{money(item.expectancy)}</td></tr>)}</tbody></table></div> : <div className="paper-empty"><span>No closed-trade results yet.</span><small>Strategy metrics appear after you log and close paper trades.</small></div>}
    </section>

    <section className="panel paper-section paper-history"><div className="panel-heading"><div><span className="eyebrow-small">LEDGER</span><h2>Closed paper trades</h2></div><span className="unavailable-pill">{closedTrades.length} CLOSED</span></div>
      {closedTrades.length ? <div className="table-scroll"><table className="paper-table"><thead><tr><th>CLOSED</th><th>STRATEGY / INSTRUMENT</th><th>SIDE</th><th>ENTRY → EXIT</th><th>SIZE</th><th>NET P&amp;L</th></tr></thead><tbody>{closedTrades.map(trade => <tr key={trade.id}><td>{localTime(trade.closed_at)}</td><td><strong>{trade.strategy}</strong><small>{trade.instrument}</small>{trade.legs?.map((leg, index) => <small key={index}>{leg.action} {leg.ratio}× {number(leg.strike)} {leg.type === 'CALL' ? 'CE' : 'PE'} · {money(leg.premium)} → {money(leg.exit_premium ?? null)}</small>)}{!trade.legs?.length && trade.notes && <small>{trade.notes}</small>}</td><td className={trade.direction === 'LONG' ? 'up' : 'down'}>{trade.direction}</td><td>{money(trade.entry_price)} → {money(trade.exit_price)}</td><td>{number(trade.quantity)} lots × {number(trade.multiplier)}</td><td className={(trade.pnl || 0) >= 0 ? 'up' : 'down'}><strong>{money(trade.pnl)}</strong></td></tr>)}</tbody></table></div> : <div className="paper-empty"><span>Closed positions will be saved here.</span></div>}
    </section>
    <div className="paper-disclaimer">Paper ledger only · Multi-leg entry, open marks, and close prices use Upstox quote snapshots (not streaming) · No broker orders are sent · Historical results do not predict future performance.</div>
  </div>
}
