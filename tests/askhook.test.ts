import { describe, expect, it } from 'vitest'
import { askWaitSeconds, hookAnswer, mirrorQuestions } from '../src/askhook.js'
import { recommendedOption } from '../src/shared/recommend.js'

const hook = {
  hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_use_id: 'toolu_01ABC', session_id: 's1', cwd: '/repo',
  tool_input: {
    questions: [
      { question: 'Which approach?', header: 'Approach', multiSelect: false, options: [
        { label: 'Option A (Recommended)', description: 'ADR-004' }, { label: 'Option B', description: 'simpler' } ] },
      { question: 'Ship today?', header: 'Ship', options: [{ label: 'Yes' }, { label: 'No' }] },
    ],
  },
}

describe('hh hook ask', () => {
  it('mirrors each question as a decision with the recommended option', () => {
    const m = mirrorQuestions(hook)
    expect(m).toHaveLength(2)
    expect(m[0]!.event.decision).toMatchObject({ id: 'cc-toolu_01ABC-1', title: 'Which approach?', recommendation: 'Option A', options: ['Option A', 'Option B'] })
    expect(m[0]!.event.decision.why).toContain('Option A: ADR-004')
    expect(m[1]!.event.decision.recommendation).toBeUndefined()
  })

  it('ignores other tools and bad payloads', () => {
    expect(mirrorQuestions({ ...hook, tool_name: 'Bash' })).toEqual([])
    expect(mirrorQuestions('nope')).toEqual([])
  })

  it('answers Claude Code with the original labels, keyed by question text', () => {
    const m = mirrorQuestions(hook)
    const out = hookAnswer(hook.tool_input, m, { 'cc-toolu_01ABC-1': 'Option A', 'cc-toolu_01ABC-2': 'No' })
    expect(out.hookSpecificOutput.permissionDecision).toBe('allow')
    expect(out.hookSpecificOutput.updatedInput.questions).toBe(hook.tool_input.questions)
    expect(out.hookSpecificOutput.updatedInput.answers).toEqual({ 'Which approach?': 'Option A (Recommended)', 'Ship today?': 'No' })
  })

  it('reads HH_ASK_WAIT', () => {
    expect(askWaitSeconds({})).toBe(300)
    expect(askWaitSeconds({ HH_ASK_WAIT: '0' })).toBe(0)
    expect(askWaitSeconds({ HH_ASK_WAIT: 'x' })).toBe(300)
  })
})

describe('recommendedOption', () => {
  it('matches exactly, by prefix, and not on a partial word', () => {
    expect(recommendedOption({ options: ['Option A', 'Option B'], recommendation: 'option a' })).toBe('Option A')
    expect(recommendedOption({ options: ['Option', 'Option B'], recommendation: 'Option B: fewer moving parts' })).toBe('Option B')
    expect(recommendedOption({ options: ['Opt'], recommendation: 'Option A' })).toBeUndefined()
    expect(recommendedOption({ options: ['A'], recommendation: undefined })).toBeUndefined()
  })
})
