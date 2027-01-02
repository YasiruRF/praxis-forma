interface FontData {
  family: string
  fullName: string
  postscriptName: string
  style: string
  blob(): Promise<Blob>
}

interface Window {
  queryLocalFonts?(): Promise<FontData[]>
}

declare module '*?raw' {
  const content: string
  export default content
}

/** A file a Vite build serves and emits, as its URL (`runtime-assets/install.ts`). */
declare module '*?url' {
  const url: string
  export default url
}

/** opencc-js types its converters only; a dictionary module is `key value…` entries joined by `|`. */
declare module 'opencc-js/dict/TSCharacters' {
  const entries: string
  export default entries
}

declare module 'lcms-wasm' {
  export interface LcmsInstance {
    cmsOpenProfileFromMem(bytes: Uint8Array, size: number): number
    cmsCreate_sRGBProfile(): number
    cmsCreateTransform(
      from: number,
      fromType: number,
      to: number,
      toType: number,
      intent: number,
      flags: number
    ): number
    cmsDoTransform(transform: number, input: Uint8Array, count: number): Uint8Array
    cmsDeleteTransform(transform: number): void
    cmsCloseProfile(profile: number): void
  }
  export function instantiate(options?: { wasmBinary?: Uint8Array }): Promise<LcmsInstance>
  export const TYPE_RGB_8: number
  export const TYPE_CMYK_8: number
  export const INTENT_RELATIVE_COLORIMETRIC: number
  export const cmsFLAGS_BLACKPOINTCOMPENSATION: number
}
