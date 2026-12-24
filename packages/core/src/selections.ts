import type { Pin } from './types.ts'

type Selected = Pick<Pin, 'selection' | 'selectedTexts'>

/** Two texts are the same when only their spaces and line breaks differ. */
export const collapse = (text: string) => text.replace(/\s+/g, ' ').trim()

/**
 * Every text the user selected on the page, newest first and each one once. This is the only place
 * that reads both fields. They differ after the first version replaced `selection`, which it does
 * without knowing the other field. With several pins, those of the first pin come first.
 */
export function selections(...pins: Selected[]): string[] {
  const texts = new Map<string, string>()
  for (const { selection, selectedTexts = [] } of pins) {
    for (const text of [selection, ...selectedTexts]) {
      const key = text && collapse(text)
      if (key && !texts.has(key)) texts.set(key, text)
    }
  }
  return [...texts.values()]
}

/** The fields for these texts, newest first. */
export function toSelected(texts: string[]): Selected {
  return {
    selection: texts[0] ?? null,
    // The newest is in here too, or it would be lost when the first version replaces `selection`.
    selectedTexts: texts.length > 0 ? texts : undefined,
  }
}
