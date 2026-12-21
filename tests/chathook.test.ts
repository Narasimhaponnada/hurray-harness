import { describe, expect, it } from 'vitest'
import { chatDecisionId, chatQuestion, promptEvents, sessionPlace, stopEvents } from '../src/chathook.js'

const reply = `The gate is written.

**My recommendation:** run it on one branch first. It warms the cache.

Once it's loaded, I'll do a first run. Should I then tell relata-lead to make "gate PASS before merge" the rule for every PR?`

describe('chat questions', () => {
  it('finds the closing question and the recommendation', () => {
    const q = chatQuestion(reply)!
    expect(q.question).toBe('Should I then tell relata-lead to make "gate PASS before merge" the rule for every PR?')
    expect(q.recommendation).toBe('My recommendation: run it on one branch first.')
  })

  it('ignores replies that do not end by asking', () => {
    expect(chatQuestion('Done. All tests pass.')).toBeUndefined()
    expect(chatQuestion('Why?')).toBeUndefined()
    expect(chatQuestion('Is it ok?\n\n```\nfoo?\n```\n\nPushed.')).toBeUndefined()
  })

  it('names the team member from the worktree', () => {
    expect(sessionPlace('/r/.claude/worktrees/feat-42-x-dev1c', 'abcdef123456')).toBe('Dev 1 (helper c) · feat-42-x-dev1c · session abcdef12')
    expect(sessionPlace('/w/RelataDB', undefined)).toBe('RelataDB')
  })

  it('opens on a question, closes otherwise and on the next prompt', () => {
    const h = { session_id: 's-1', cwd: '/w/RelataDB' }
    const open = stopEvents(h, reply)[0]!
    expect(open.kind).toBe('decision.open')
    expect(open.decision.id).toBe(chatDecisionId('s-1'))
    expect(open.decision.answerIn).toBe('RelataDB · session s-1')
    expect(stopEvents(h, 'All done.')[0]!.kind).toBe('decision.close')
    expect(promptEvents(h)[0]!.kind).toBe('decision.close')
  })
})
