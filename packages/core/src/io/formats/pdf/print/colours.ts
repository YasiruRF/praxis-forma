import type { LcmsInstance } from 'lcms-wasm'

/** Press inks for screen colours, by an ICC profile a printer names or supplies. */
export interface PressProfile {
  name: string
  /** The profile itself, which the PDF carries so the printer knows what the inks were made for. */
  bytes: Uint8Array
  /** RGB bytes, three for each colour, to CMYK bytes, four for each. */
  convert(rgb: Uint8Array): Uint8Array
  close(): void
}

interface LcmsModule {
  instantiate(options?: { wasmBinary?: Uint8Array }): Promise<LcmsInstance>
  TYPE_RGB_8: number
  TYPE_CMYK_8: number
  INTENT_RELATIVE_COLORIMETRIC: number
  cmsFLAGS_BLACKPOINTCOMPENSATION: number
}

export class PressProfileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PressProfileError'
  }
}

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  new TextDecoder('latin1').decode(bytes.subarray(at, at + length))

/**
 * Opens a CMYK output profile. `wasm` is the colour engine's module, for a host that bundles it;
 * elsewhere it is found beside its package.
 */
export async function openPressProfile(
  bytes: Uint8Array,
  name: string,
  wasm?: Uint8Array
): Promise<PressProfile> {
  if (bytes.length < 132 || ascii(bytes, 36, 4) !== 'acsp') {
    throw new PressProfileError(`${name} is not an ICC profile`)
  }
  if (ascii(bytes, 16, 4) !== 'CMYK') {
    throw new PressProfileError(`${name} is not a CMYK profile, so it cannot describe a press`)
  }
  const module: LcmsModule = await import('lcms-wasm')
  const lcms = await module.instantiate(wasm ? { wasmBinary: wasm } : undefined)
  const press = lcms.cmsOpenProfileFromMem(bytes, bytes.length)
  if (!press) throw new PressProfileError(`${name} cannot be used to convert colours to inks`)
  const screen = lcms.cmsCreate_sRGBProfile()
  if (!screen) {
    lcms.cmsCloseProfile(press)
    throw new PressProfileError(`${name} cannot be used to convert colours to inks`)
  }
  const transform = lcms.cmsCreateTransform(
    screen,
    module.TYPE_RGB_8,
    press,
    module.TYPE_CMYK_8,
    module.INTENT_RELATIVE_COLORIMETRIC,
    module.cmsFLAGS_BLACKPOINTCOMPENSATION
  )
  if (!transform) {
    lcms.cmsCloseProfile(press)
    lcms.cmsCloseProfile(screen)
    throw new PressProfileError(`${name} cannot be used to convert colours to inks`)
  }
  // Large pictures go through in parts, as the engine copies each into its own memory.
  const PART = 1 << 20
  let closed = false
  return {
    name,
    bytes,
    convert(rgb) {
      if (closed) throw new PressProfileError(`${name} has been closed`)
      const count = Math.floor(rgb.length / 3)
      const inks = new Uint8Array(count * 4)
      for (let at = 0; at < count; at += PART) {
        const size = Math.min(PART, count - at)
        const part = rgb.slice(at * 3, (at + size) * 3)
        inks.set(lcms.cmsDoTransform(transform, part, size), at * 4)
      }
      return inks
    },
    close() {
      if (closed) return
      closed = true
      lcms.cmsDeleteTransform(transform)
      lcms.cmsCloseProfile(press)
      lcms.cmsCloseProfile(screen)
    }
  }
}
