/**
 * The one place text becomes XML text or an attribute value. Every SVG, page and PPTX writer
 * escapes through `esc`: it drops the characters XML 1.0 forbids (control characters, lone
 * surrogates, U+FFFE and U+FFFF), which no reader accepts even escaped, then escapes `& < > "`.
 */
/* eslint-disable no-control-regex */
const ILLEGAL =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
/* eslint-enable no-control-regex */

export const esc = (s: string) =>
  s
    .replace(ILLEGAL, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
