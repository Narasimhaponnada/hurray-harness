import type { Decision } from './types.js'

// The option a decision recommends, when the recommendation names one of its options. Harnesses write
// the recommendation freely ("B", "B: fewer moving parts", "B (Recommended)"), so match
// on the option's exact text first and then on the recommendation starting with it.
export function recommendedOption(d: Pick<Decision, 'options' | 'recommendation'>): string | undefined {
  const opts = d.options ?? []
  const rec = d.recommendation?.trim().toLowerCase()
  if (!rec || !opts.length) return undefined
  const exact = opts.find((o) => o.trim().toLowerCase() === rec)
  if (exact) return exact
  // The longest option that starts the recommendation, so a longer option wins over its own prefix.
  return [...opts].sort((a, b) => b.length - a.length).find((o) => {
    const l = o.trim().toLowerCase()
    return rec.startsWith(l) && !/[a-z0-9]/.test(rec.charAt(l.length))
  })
}

// A question that repeats a decision already open on the hub: the decision watcher (or any relay)
// asking the person about it. Mirroring it back would open the same decision twice, in a loop.
export function isRelay(text: string, openTitles: string[]): boolean {
  const t = text.trim().toLowerCase()
  return openTitles.some((title) => {
    const o = title.trim().toLowerCase()
    return o.length >= 12 ? t.includes(o) : t === o
  })
}

// Can a person answer this here (dashboard, terminal, phone), or only on the tracker?
export const answerable = (d: Decision) => !d.tracker && !d.answer && !d.answerIn
