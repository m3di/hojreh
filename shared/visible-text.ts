/** Joiners inside Persian words and emoji, line breaks and tabs are ordinary text. */
const HARMLESS = new Set(['\u200C', '\u200D', '\uFE0E', '\uFE0F', '\n', '\t'])

/**
 * Text from somebody who may want to mislead the reader. Characters that show nothing, or that turn the direction of
 * what follows, become their code, such as `[U+202E]`, so that a text reads as it is stored.
 */
export function visibleText(text: string): string {
  return text.replaceAll('\r\n', '\n').replace(/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, character =>
    HARMLESS.has(character) ? character : `[U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`)
}
