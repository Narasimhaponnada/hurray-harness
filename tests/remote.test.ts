import { describe, expect, it } from 'vitest'
import { DecisionFeed } from '../src/feed.js'
import { decisionCard } from '../src/hub/teams.js'
import { LiveBuilder } from '../src/shared/reduce.js'
import { isRelay } from '../src/shared/recommend.js'
import type { Decision, Snapshot } from '../src/shared/types.js'

const d = (x: Partial<Decision>): Decision => ({ id: 'd1', title: 'Pick the storage engine', openedAt: '2026-12-21T09:00:00Z', source: 'cli', ...x })
const body = (card: any) => card.attachments[0].content

describe('remote decisions', () => {
  it('Teams: recommended option first and marked, even when the recommendation explains itself', () => {
    const c = body(decisionCard(d({ options: ['Row store', 'Parquet'], recommendation: 'Parquet: matches ADR-0231' }), [
      { option: 'Row store', url: 'u1' }, { option: 'Parquet', url: 'u2' },
    ]))
    expect(c.actions[0]).toMatchObject({ title: 'Accept: Parquet (recommended)', url: 'u2', style: 'positive' })
    expect(c.actions[1]).toMatchObject({ title: 'Row store', url: 'u1' })
  })

  it('Teams: a chat question says where to answer and keeps line breaks', () => {
    const c = body(decisionCard(d({ answerIn: 'Dev 1 · feat-1-x-dev1', why: 'line one\nline two' }), []))
    expect(c.body[1 + 1].text).toBe('line one\n\nline two')
    expect(c.body.find((b: any) => b.type === 'FactSet').facts).toContainEqual({ title: 'Answer in', value: 'Dev 1 · feat-1-x-dev1' })
  })

  it('a relayed question is recognised', () => {
    expect(isRelay('Pick the storage engine', ['Pick the storage engine'])).toBe(true)
    expect(isRelay('Decision 1/3: Pick the storage engine\n1. A 2. B. Which?', ['Pick the storage engine'])).toBe(true)
    expect(isRelay('Ship it?', ['Ship it now?'])).toBe(false)
  })

  it('asking the same question again keeps its time; a new question gets a new one', () => {
    const b = new LiveBuilder()
    const open = (ts: string, title: string) => b.apply({ v: 1, ts, kind: 'decision.open', source: 'claude-code', decision: { id: 'chat-s', title } })
    open('2026-12-21T09:00:00Z', 'Merge it?')
    open('2026-12-21T09:05:00Z', 'Merge it?')
    expect(b.decision('chat-s')!.openedAt).toBe('2026-12-21T09:00:00Z')
    open('2026-12-21T09:06:00Z', 'Tag it?')
    expect(b.decision('chat-s')!.openedAt).toBe('2026-12-21T09:06:00Z')
  })

  it('the phone feed carries the exact recommended option and where to answer', () => {
    const snap = { live: { decisions: [d({ options: ['Row store', 'Parquet'], recommendation: 'parquet' }), d({ id: 'c', answerIn: 'QA' })] } } as unknown as Snapshot
    const [a, c] = new DecisionFeed().next(snap)
    expect(a).toMatchObject({ recommendedOption: 'Parquet', answerable: true })
    expect(c).toMatchObject({ answerIn: 'QA', answerable: false })
  })
})
