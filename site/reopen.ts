/**
 * Getting back to a diagram: a `.draft` file or its text, or a picture that draftably exported
 * (it carries its source, also after a site saved it as JPEG or WebP), dropped or pasted anywhere on the site opens in the playground, or on
 * the page that registered itself as the intake (/report).
 */
import { createSignal } from 'solid-js';
import { readImageSource } from '../src/model/embed';
import { detectSource } from '../src/import/detect';
import { readStripSource } from '../src/state/strip-source';

export const REOPEN_HINT = 'Drop a draftably, DOT, Mermaid or D2 file to open it';

export class ImportCancelled extends Error {}

/**
 * Pasted `.draft` text with no `diagram` line first, or null. The format needs no header, so text
 * is a draft when it reads cleanly and holds something. Ordinary text does neither.
 */
async function draftText(text: string): Promise<string | null> {
  if (!text.trim()) return null;
  const [{ readSource }, { hasSlides, parseDeck }, { compile }] = await Promise.all([
    import('../src/dsl/syntax'),
    import('../src/dsl/slides'),
    import('../src/dsl/compile'),
  ]);
  try {
    const doc = readSource(text);
    if (hasSlides(doc)) return parseDeck(doc) && text;
    const { model, diagnostics } = await compile(text);
    return model.objects.length && !diagnostics.some(d => d.level === 'error') ? text : null;
  } catch {
    return null;
  }
}

async function convert(text: string, name = ''): Promise<string | null> {
  const detected = detectSource(text, { filename: name });
  if (detected.status === 'choose-fence') throw Error('Open one diagram at a time.');
  // A file's name sets its format, so only pasted text is ever left unnamed.
  if (detected.status !== 'detected') return draftText(text);
  if (detected.format === 'native') return detected.source;
  if (!['dot', 'mermaid', 'd2'].includes(detected.format))
    throw Error(`${detected.format} import is not supported yet.`);
  const { importBrowser } = await import('../src/import/browser');
  const result = await importBrowser(text, name);
  const errors = result.diagnostics.filter(item => item.severity === 'error');
  if (!result.nativeSource || errors.length)
    throw Error(errors.map(item => item.message).join('\n') || 'Could not import this diagram.');
  const warnings = result.diagnostics.filter(item => item.severity === 'warning');
  if (
    warnings.length &&
    !window.confirm(
      `Review import changes:\n\n${warnings.map(item => item.message).join('\n')}\n\nOpen the imported diagram?`,
    )
  )
    throw new ImportCancelled();
  return result.nativeSource;
}

/** The source in a file, or null when it holds none. */
export async function readDiagramFile(file: File): Promise<string | null> {
  if (/\.(dot|gv|mmd|mermaid|d2)$/i.test(file.name)) {
    if (file.size > 256 * 1024) throw Error('Use a diagram smaller than 256 KB.');
    return convert(await file.text(), file.name);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  // A picture whose host dropped the metadata may still hold the source as a strip of pixels.
  const image = (await readImageSource(bytes)) ?? (await readStripSource(file));
  if (image != null) return image;
  // Only `.draft` text is source. A NUL byte means a binary file with that name.
  if (!/\.draft$/i.test(file.name) || bytes.includes(0)) return null;
  return new TextDecoder().decode(bytes);
}

/**
 * Why a file did not open. A draftably PDF holds source, but only the CLI reads it. Other text is
 * not read, so the message says nothing about what it holds.
 */
export function unreadableFile(name: string) {
  if (/\.pdf$/i.test(name))
    return `The site cannot read a PDF. Run draftably open ${name} to keep editing.`;
  if (/\.(png|jpe?g|webp)$/i.test(name))
    return `${name} has no draftably source in it, or the site it came from made it too small to read. Try its full-size copy.`;
  if (/\.(svg|draft)$/i.test(name)) return `${name} has no draftably source in it. ${REOPEN_HINT}.`;
  return `${name} did not open. ${REOPEN_HINT}.`;
}

/** The source in pasted SVG markup or diagram text, or null. */
export async function readPastedText(text: string): Promise<string | null> {
  if (/^\s*(<\?xml[^>]*>\s*)?<svg\b/.test(text))
    return readImageSource(new TextEncoder().encode(text));
  return convert(text);
}

/** Source the playground should open now; the site shell sets it, the playground takes it. */
const [incoming, setIncoming] = createSignal<{ source: string; at: number } | null>(null);
export { incoming };
export const deliver = (source: string) => setIncoming({ source, at: Date.now() });

/** A page that takes dropped and pasted diagrams itself, in place of the playground. */
export interface Intake {
  /** What the drop veil says. */
  hint: string;
  file: (file: File) => void;
  source: (source: string) => void;
}
const [intake, setIntake] = createSignal<Intake | null>(null);
export { intake, setIntake };
