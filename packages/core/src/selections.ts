import type { Pin } from './types.ts'

type Selected = Pick<Pin, 'selection' | 'earlierSelections'>

/** Two texts are the same when only their spaces and line breaks differ. */
export const collapse = (text: string) => text.replace(/\s+/g, ' ').trim()

/**
 * Every text the user selected on the page, newest first and each one once. This is the only place
 * that reads both fields. With several pins, those of the first pin come first.
 */
export function selections(...pins: Selected[]): string[] {
  const texts = new Map<string, string>()
  for (const { selection, earlierSelections = [] } of pins) {
    for (const text of [selection, ...earlierSelections]) {
      const key = text && collapse(text)
      if (key && !texts.has(key)) texts.set(key, text)
    }
  }
  return [...texts.values()]
}

/** The fields for these texts, newest first. */
export function toSelected([newest, ...earlier]: string[]): Selected {
  return {
    selection: newest ?? null,
    // Absent when there are none, so that a pin of the first version stays as it is.
    earlierSelections: earlier.length > 0 ? earlier : undefined,
  }
}
