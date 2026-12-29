/**
 * Normalizes full-width ASCII punctuation, digits, letters, and ideographic/NBSP spaces
 * commonly found in Chinese ERP exports, WeChat quotes, and PDF debit notes into standard ASCII,
 * while preserving CJK text and currency symbols (e.g. ￥) intact.
 */
export function normalizeFullWidthText(raw: string): string {
  if (!raw) return ''
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (code === 0x3000 || code === 0x00a0) {
      out += ' '
    } else if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCharCode(code - 0xfee0)
    } else if (code === 0x2212) {
      out += '-'
    } else {
      out += raw[i]!
    }
  }
  return out
}
