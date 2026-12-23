// Conversation with one agent. Used for the electronic devices, the machines and the fault autopsy.
import { FormEvent, useEffect, useRef, useState } from 'react'
import { act, api } from '../lib/store'
import { Icon, Note } from './ui'

type Source = { ref: string; title: string; text: string; source: string }
type Proposal = { title: string; priority: string; reason: string; created?: number }
type Reply = { mode: string; model: string | null; answer: string; notice: string | null; citations: Source[]; trace: { tool: string; input: Record<string, any> }[]; proposals: Proposal[]; data_source: string }
type Part = { id: string; name: string }
/** `about` is the part a question was asked about; one conversation can cover several parts. */
export type Turn = { role: 'user' | 'assistant'; text: string; about?: Part | null; failed?: boolean; reply?: Reply }
export type SetTurns = (fn: (t: Turn[]) => Turn[]) => void

const TOOL: Record<string, string> = {
  search_knowledge: 'Searched its documents', inspect_device: 'Checked a device', inspect_machine: 'Checked the machine', check_sensors: 'Checked the sensors', signal_statistics: 'Computed statistics',
  maintenance_history: 'Read the maintenance history', motor_diagnosis: 'Read the motor assessment', propose_work_order: 'Suggested a work order',
}

/** Replace [document/section] references with numbered marks that open the source below. */
function Answer({ reply }: { reply: Reply }) {
  const [source, setSource] = useState<string | null>(null)
  const number = (ref: string) => reply.citations.findIndex((c) => c.ref === ref) + 1
  const shown = reply.citations.find((c) => c.ref === source)
  return <>
    <div className="agent-text">{reply.answer.split(/(\[[a-z0-9_]+\/[a-z0-9-]+\])/).map((s, i) => {
      const ref = i % 2 ? s.slice(1, -1) : ''
      const n = ref ? number(ref) : 0
      return n ? <button key={i} className="cite" aria-expanded={source === ref} aria-label={`Source ${n}: ${reply.citations[n - 1].title}`} onClick={() => setSource(source === ref ? null : ref)}>{n}</button> : <span key={i}>{s}</span>
    })}</div>
    {shown && <div className="cite-box"><b>{shown.title}</b><p>{shown.text}</p><small>Source: {shown.source}</small></div>}
  </>
}

function Message({ turn, title, assetId, onChange, onRetry }: { turn: Turn; title: string; assetId: string; onChange: (r: Reply) => void; onRetry: () => void }) {
  const r = turn.reply
  const [busy, setBusy] = useState(false)
  if (!r) return <div className="msg user">{turn.about && <small>{turn.about.name}</small>}{turn.text}{turn.failed && <div className="small" style={{ marginTop: 6 }}>Not answered. <button className="btn sm" onClick={onRetry}>Ask again</button></div>}</div>
  const create = async (p: Proposal) => {
    setBusy(true)
    const wo: any = await act(() => api('/workorders', { method: 'POST', body: { asset_id: assetId, title: p.title, priority: p.priority } }), 'Work order created')
    if (wo) {
      onChange({ ...r, proposals: r.proposals.map((x) => (x === p ? { ...x, created: wo.id } : x)) })
      await act(() => api(`/workorders/${wo.id}`, { method: 'POST', body: { note: `Suggested by the ${title} (${r.model ?? 'rules'}), values: ${r.data_source.toLowerCase()}. ${p.reason}` } }))
    }
    setBusy(false)
  }
  return (
    <div className="msg agent">
      <Answer reply={r} />
      {r.notice && <Note kind="warn"><span className="small">{r.notice}</span></Note>}
      {r.proposals.map((p) => (
        <div key={p.title} className="proposal">
          <div><b>{p.title}</b><small>{p.priority.toLowerCase()} priority · {p.reason}</small></div>
          {p.created ? <span className="pill ok">WO-{p.created} created</span> : <button className="btn sm" disabled={busy} onClick={() => create(p)}><Icon name="wrench" />Create work order</button>}
        </div>
      ))}
      <details className="trace"><summary>{r.model ? `Answered by ${r.model}` : 'Answered by rules'} · {r.trace.length} steps</summary>
        <ol>{r.trace.map((t, i) => <li key={i}>{TOOL[t.tool] || t.tool}<span className="mono"> {Object.values(t.input).filter(Boolean).join(', ')}</span></li>)}</ol>
      </details>
    </div>
  )
}

type Props = {
  title: string; subtitle: string; intro: string; topic: string
  url: string; assetId: string; questions: string[]
  part?: Part | null; onClearPart?: () => void; focusOnOpen?: boolean
  turns: Turn[]; setTurns: SetTurns
}

export default function Agent({ title, subtitle, intro, topic, url, assetId, questions, part, onClearPart, focusOnOpen, turns, setTurns }: Props) {
  const [text, setText] = useState('')
  const last = turns[turns.length - 1]
  const busy = last?.role === 'user' && !last.failed        // also true in a second view of the same conversation
  const log = useRef<HTMLDivElement>(null)
  const focusLog = () => log.current?.focus({ preventScroll: true })      // the pressed button goes away; keep the keyboard here
  useEffect(() => { if (focusOnOpen) focusLog() }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {                                    // keep the last question and the start of its answer in view
    const asked = log.current?.querySelectorAll<HTMLElement>('.msg.user')
    if (asked?.length) log.current!.scrollTo({ top: asked[asked.length - 1].offsetTop - 14 })
  }, [turns.length])
  const ask = async (question: string, about = part) => {
    if (busy || question.trim().length < 2) return
    const history = turns.filter((t) => !t.failed).slice(-8).map((t) => ({ role: t.role, text: `${t.about ? `[About: ${t.about.name}] ` : ''}${t.text}`.slice(0, 8000) }))
    setTurns((t) => [...t.filter((x) => !x.failed), { role: 'user', text: question, about }])
    focusLog()
    const reply = await act<Reply>(() => api(url, { method: 'POST', body: { question, history, ...(about ? { part: about.id } : {}) } }))
    setTurns((t) => (reply ? [...t, { role: 'assistant', text: reply.answer, reply }] : t.map((x, i) => (i === t.length - 1 ? { ...x, failed: true } : x))))
  }
  return (
    <div className="pnl agent-pnl">
      <header className="pnl-h"><h2>{title}</h2><span className="small faint">{subtitle}</span></header>
      <div className="agent-log" ref={log} role="log" aria-label={`Conversation with the ${title}`} tabIndex={0}>
        {turns.length === 0 && <p className="muted small">{intro}</p>}
        {turns.map((t, i) => <Message key={i} turn={t} title={title} assetId={assetId} onRetry={() => ask(t.text, t.about)} onChange={(reply) => setTurns((all) => all.map((x, j) => (j === i ? { ...x, reply } : x)))} />)}
        {busy && <p className="muted small">Checking the readings and the documents…</p>}
      </div>
      <div className="agent-ask">
        {part && <div className="agent-part" aria-live="polite">About: <b>{part.name}</b>{onClearPart && <button className="btn ghost icon sm" aria-label="Ask about the whole machine" title="Ask about the whole machine" onClick={() => { onClearPart(); focusLog() }}><Icon name="x" /></button>}</div>}
        <div className="dev-parts">{questions.map((q) => <button key={q} disabled={busy} onClick={() => ask(q)}>{q}</button>)}</div>
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); if (busy) return; ask(text); setText('') }}>
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder={`Ask about ${part ? `the ${part.name.toLowerCase()}` : topic}`} aria-label="Question" />
          <button className="btn primary" disabled={busy || text.trim().length < 2}>Ask</button>
        </form>
        <p className="small faint">Suggestions only. A technician checks and decides.</p>
      </div>
    </div>
  )
}
