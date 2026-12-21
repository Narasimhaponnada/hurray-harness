import { useState } from 'react'
import type { Decision } from '../../src/shared/types.js'
import { recommendedOption } from '../../src/shared/recommend.js'
import { ago } from '../lib.js'

async function answer(id: string, choice: string): Promise<string | undefined> {
  try {
    const r = await fetch(`/api/decisions/${encodeURIComponent(id)}/answer`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ choice, via: 'dashboard' }),
    })
    return r.ok ? undefined : ((await r.json()) as { error?: string }).error ?? 'Not recorded'
  } catch {
    return 'The hub is not reachable'
  }
}

// The Decisions tab: everything that waits on a person. Decisions a harness or an agent opened are
// answered here, with the recommended option first; tracker items (labels, blocked issues, approval
// PRs) are answered on GitHub and only link there.
export function Decisions({ items, answered = [] }: { items: Decision[]; answered?: Decision[] }) {
  const [perm, setPerm] = useState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
  const [error, setError] = useState<Record<string, string>>({})
  const [sending, setSending] = useState<Set<string>>(new Set())

  const here = items.filter((d) => !d.tracker && !d.answerIn)
  const inChat = items.filter((d) => d.answerIn)
  const onTracker = items.filter((d) => d.tracker)
  const withRec = here.filter((d) => recommendedOption(d))

  const pick = async (d: Decision, choice: string) => {
    setSending((s) => new Set(s).add(d.id))
    const err = await answer(d.id, choice)
    setSending((s) => { const n = new Set(s); n.delete(d.id); return n })
    setError((e) => ({ ...e, [d.id]: err ?? '' }))
  }

  const acceptAll = () => {
    const list = withRec.map((d) => `• ${d.title} → ${recommendedOption(d)}`).join('\n')
    if (!window.confirm(`Accept the recommendation for ${withRec.length} decisions?\n\n${list}`)) return
    for (const d of withRec) void pick(d, recommendedOption(d)!)
  }

  return (
    <div>
      <section className="section">
        <header>
          <h2>Answer here ({here.length})</h2>
          <span className="hint">from your harness and from agents asking in Claude Code · the first answer wins, from here, the terminal, Teams or your phone</span>
          <div className="right">
            {perm === 'default' && <button onClick={() => void Notification.requestPermission().then(setPerm)}>Notify me on this computer</button>}
            {withRec.length > 1 && <button className="primary" onClick={acceptAll}>Accept all {withRec.length} recommendations</button>}
          </div>
        </header>
        {!here.length && <p className="empty-note">Nothing waits on you. Decisions appear here as soon as a harness runs <code>hh ask</code> or an agent asks you a question in Claude Code.</p>}
        <div className="dcards">
          {here.map((d) => <DecisionCard key={d.id} d={d} busy={sending.has(d.id)} error={error[d.id]} onPick={(c) => void pick(d, c)} />)}
        </div>
      </section>

      {inChat.length > 0 && (
        <section className="section">
          <header><h2>Asked in chat ({inChat.length})</h2><span className="hint">an agent ended its reply with a question · answer it in that session; your reply there clears it from here</span></header>
          <div className="dcards">
            {inChat.map((d) => (
              <article className="dcard chat" key={d.id}>
                <div className="dhead"><b>{d.title}</b><span className="muted">{ago(d.openedAt)} ago</span></div>
                {d.why && <p className="dwhy">{d.why}</p>}
                {d.recommendation && <div className="drec"><span className="drec-k">Recommended</span><span>{d.recommendation}</span></div>}
                <div className="dwhere">Answer in <b>{d.answerIn}</b>{d.ticket ? <> · ticket #{d.ticket}</> : null}</div>
              </article>
            ))}
          </div>
        </section>
      )}

      {onTracker.length > 0 && (
        <section className="section">
          <header><h2>On GitHub ({onTracker.length})</h2><span className="hint">labelled, blocked or ready to merge · answer on the issue or PR</span></header>
          <table className="issues">
            <colgroup><col /><col style={{ width: '38%' }} /><col style={{ width: 90 }} /></colgroup>
            <tbody>
              {onTracker.map((d) => (
                <tr key={d.id}>
                  <td title={d.title}>{d.url ? <a href={d.url} target="_blank" rel="noreferrer">{d.title}</a> : d.title}</td>
                  <td className="muted" title={d.why}>{d.why}</td>
                  <td className="muted">{ago(d.openedAt)} ago</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {answered.length > 0 && (
        <section className="section">
          <header><h2>Decided</h2><span className="hint">the latest answers, newest first</span></header>
          <table className="issues">
            <colgroup><col /><col style={{ width: '30%' }} /><col style={{ width: 170 }} /></colgroup>
            <tbody>
              {answered.slice(0, 20).map((d) => {
                const rec = recommendedOption(d)
                return (
                  <tr key={d.id}>
                    <td title={d.title}>{d.title}</td>
                    <td><b>{d.answer?.choice}</b>{rec && d.answer && rec !== d.answer.choice && <span className="muted"> · not the recommended {rec}</span>}</td>
                    <td className="muted">via {d.answer?.via}, {d.answer ? ago(d.answer.at) : ''} ago</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}

function DecisionCard({ d, busy, error, onPick }: { d: Decision; busy: boolean; error?: string; onPick: (choice: string) => void }) {
  const [text, setText] = useState('')
  const rec = recommendedOption(d)
  const others = (d.options ?? []).filter((o) => o !== rec)
  const where = [d.repo, d.ticket ? '#' + d.ticket : undefined, d.source].filter(Boolean).join(' · ')
  return (
    <article className="dcard" aria-busy={busy}>
      <div className="dhead">
        <b>{d.url ? <a href={d.url} target="_blank" rel="noreferrer">{d.title}</a> : d.title}</b>
        <span className="muted">{where} · {ago(d.openedAt)} ago</span>
      </div>
      {d.why && <p className="dwhy">{d.why}</p>}
      {d.recommendation && (
        <div className="drec"><span className="drec-k">Recommended</span><span>{d.recommendation}</span></div>
      )}
      <div className="dactions">
        {rec && <button className="primary" disabled={busy} onClick={() => onPick(rec)}>Accept: {rec}</button>}
        {others.map((o) => <button key={o} disabled={busy} onClick={() => onPick(o)}>{o}</button>)}
        {!d.options?.length && (
          <form className="dfree" onSubmit={(e) => { e.preventDefault(); if (text.trim()) onPick(text.trim()) }}>
            <input value={text} maxLength={80} placeholder="Your answer" aria-label={'Answer to ' + d.title} onChange={(e) => setText(e.target.value)} />
            <button type="submit" disabled={busy || !text.trim()}>Send</button>
          </form>
        )}
        {error && <span className="err">{error}</span>}
      </div>
    </article>
  )
}

// A one-line strip on the other tabs, so an open decision is never out of sight.
export function DecisionStrip({ count, onOpen }: { count: number; onOpen: () => void }) {
  if (!count) return null
  return (
    <button className="dstrip" onClick={onOpen}>
      {count} {count === 1 ? 'decision needs' : 'decisions need'} you · open the Decisions tab
    </button>
  )
}
