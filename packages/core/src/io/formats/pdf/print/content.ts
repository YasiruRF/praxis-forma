/** Inks from 0 to 1 for a colour of the same range. */
export type InkOf = (r: number, g: number, b: number) => readonly number[]

const DELIMITER = new Set([...'()<>[]{}/% \t\r\n\f\0'].map((char) => char.charCodeAt(0)))
const code = (char: string) => char.charCodeAt(0)
const number = (value: number) => String(Math.round(value * 10000) / 10000)

/** Where the string or dictionary that opens at `at` ends. */
function skipString(bytes: Uint8Array, at: number): number {
  let depth = 0
  for (let index = at; index < bytes.length; index++) {
    if (bytes[index] === code('\\')) index++
    else if (bytes[index] === code('(')) depth++
    else if (bytes[index] === code(')') && --depth === 0) return index + 1
  }
  return bytes.length
}

/**
 * A drawing program with its RGB colours set in inks instead. Only the operators that set an RGB
 * colour (`rg` and `RG`) change; text, paths and everything else stay byte for byte.
 */
export function contentInInks(bytes: Uint8Array, inkOf: InkOf): Uint8Array {
  const out: Uint8Array[] = []
  const encoder = new TextEncoder()
  const decoder = new TextDecoder('latin1')
  /** The numbers just before the operator, and where the first of them starts. */
  let numbers: { value: number; start: number }[] = []
  let copied = 0
  let at = 0
  while (at < bytes.length) {
    const byte = bytes[at]
    if (byte === code('(')) {
      at = skipString(bytes, at)
      numbers = []
      continue
    }
    if (byte === code('%')) {
      while (at < bytes.length && bytes[at] !== 10 && bytes[at] !== 13) at++
      continue
    }
    if (DELIMITER.has(byte)) {
      if (byte > 32) numbers = []
      at++
      // A name or a hexadecimal string is one token with what opens it.
      if (byte === code('/')) while (at < bytes.length && !DELIMITER.has(bytes[at])) at++
      if (byte === code('<')) {
        if (bytes[at] === code('<')) at++
        else while (at < bytes.length && bytes[at] !== code('>')) at++
      }
      continue
    }
    const start = at
    while (at < bytes.length && !DELIMITER.has(bytes[at])) at++
    const token = decoder.decode(bytes.subarray(start, Math.min(at, start + 32)))
    const value = Number(token)
    if (!Number.isNaN(value)) {
      numbers.push({ value, start })
      continue
    }
    if ((token === 'rg' || token === 'RG') && numbers.length >= 3) {
      const [r, g, b] = numbers.slice(-3)
      out.push(bytes.subarray(copied, r.start))
      const inks = inkOf(r.value, g.value, b.value).map(number).join(' ')
      out.push(encoder.encode(`${inks} ${token === 'rg' ? 'k' : 'K'}`))
      copied = at
    }
    numbers = []
  }
  out.push(bytes.subarray(copied))
  const whole = new Uint8Array(out.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of out) {
    whole.set(part, offset)
    offset += part.length
  }
  return whole
}
