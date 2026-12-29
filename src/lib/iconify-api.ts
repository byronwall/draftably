/**
 * Icons beyond Lucide on the draftably.dev pages, from Iconify's public API. Draftably may not
 * ship vendor logos, so the page asks for the ones a file names. Iconify sees those names and the
 * visitor's address, and nothing else of the diagram. The CLI, `draftably open` and the packages
 * for other sites never load this.
 */
import { iconFromSvg } from '../model/icon-svg';
import { dropIconSource, setIconSource, type IconSet, type IconSource } from '../model/iconify';

const API = 'https://api.iconify.design';
/** A slow answer holds the drawing back, so the icon counts as missing after this long. */
const TIMEOUT_MS = 5000;
/** Iconify asks for URLs under 500 characters. */
const MAX_NAMES = 400;

/** Names in lists whose joined length keeps the URL short. */
function lists(names: string[]) {
  const out: string[][] = [];
  let room = 0;
  for (const n of names) {
    if (n.length + 1 > room) {
      out.push([]);
      room = MAX_NAMES;
    }
    out.at(-1)!.push(n);
    room -= n.length + 1;
  }
  return out;
}

async function fetchIcons(prefix: string, names: string[]): Promise<IconSet | undefined> {
  const res = await fetch(`${API}/${prefix}.json?icons=${names.join(',')}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
  });
  if (res.status === 404) return undefined;
  if (!res.ok) throw Error(`Iconify answered ${res.status}.`);
  const set = (await res.json()) as IconSet | number;
  // An unknown set is the number 404.
  if (typeof set !== 'object' || !set.icons) return undefined;
  const icons: IconSet['icons'] = {};
  for (const [name, raw] of Object.entries(set.icons)) {
    const i = typeof raw === 'string' ? { body: raw } : raw,
      box = [i.left ?? 0, i.top ?? 0, i.width ?? set.width ?? 16, i.height ?? set.height ?? 16];
    const icon = iconFromSvg(`<svg viewBox="${box.map(Number).join(' ')}">${i.body}</svg>`);
    if (!('error' in icon)) icons[name] = icon;
  }
  return { prefix, icons, aliases: set.aliases };
}

/**
 * Whether a local `draftably open` serves this page: it answers with its installed sets. Unknown
 * (`undefined`) when nothing answers, since a local server that stopped must not look like the site.
 */
const servedLocally = async () => {
  const res = await fetch('./api/icons').catch(() => undefined);
  return res && res.ok && !!res.headers.get('content-type')?.includes('json');
};

/** Draw `prefix:name` icons from Iconify; `unlessLocal` keeps a local viewer off the network. */
export function useIconifyIcons({ unlessLocal = false } = {}) {
  let local: Promise<boolean | undefined> | undefined;
  const source: IconSource = {
    pick: async (prefix, names) => {
      if (unlessLocal) {
        const here = await (local ??= servedLocally());
        if (here) dropIconSource(source);
        else if (here === undefined) local = undefined;
        if (here !== false) return undefined;
      }
      const parts = await Promise.all(lists(names).map(n => fetchIcons(prefix, n)));
      return parts.reduce(
        (a, b) =>
          a && b
            ? { ...a, icons: { ...a.icons, ...b.icons }, aliases: { ...a.aliases, ...b.aliases } }
            : (a ?? b),
        undefined as IconSet | undefined,
      );
    },
  };
  setIconSource(source);
}
