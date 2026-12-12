/**
 * What the CLI, the editor and the /report page share about reports from a browser: the handoff
 * link and whether reports are on.
 *
 * The CLI and the editor hide the words first, then open
 * `<site>/report#s=…&d=…&layout=…`. `d` holds the sender's drawing, any marks and the app that
 * made the link; it sits before
 * `layout` so a page that reads only `s` and the ending `layout` still opens the copy. A fragment
 * never reaches a server.
 */
import { checkReport, LAYOUTS } from '../model/report';
import type { Copy } from './report-words';
import { decodeSource, encodeSource } from './source-hash';

/** This editor build's name for a report. The CLI has no build define and names itself. */
const editorApp = () =>
  typeof __DRAFTABLY_BUILD__ === 'undefined'
    ? undefined
    : `editor ${releaseOf(__DRAFTABLY_BUILD__)}`;

/** A build's release, with its commit when it is not a release build. */
export const releaseOf = (build: { version: string; commit: string }) =>
  build.commit ? `${build.version}+${build.commit.slice(0, 7)}` : build.version;

/** The /report page at `page`, holding `copy`. */
export async function reportLink(page: string, copy: Copy) {
  const app = copy.app ?? editorApp(),
    extra =
      copy.drawn || copy.marks?.length || app || copy.slide
        ? `&d=${(await encodeSource(JSON.stringify({ drawn: copy.drawn, marks: copy.marks, app, slide: copy.slide }))).slice(2)}`
        : '';
  return `${page}#${await encodeSource(copy.source)}${extra}&layout=${copy.layout}`;
}

/**
 * The copy in a fragment, or null when it holds none. `layout` is null for a bare `#s=` link,
 * whose words no one has hidden yet. A drawing or marks that would not pass the service's checks
 * are dropped.
 */
export async function readReportLink(
  hash: string,
): Promise<(Omit<Copy, 'layout'> & { layout: Copy['layout'] | null }) | null> {
  const source = await decodeSource(hash);
  if (source == null) return null;
  const layout = LAYOUTS.find(l => hash.endsWith(`&layout=${l}`)) ?? null,
    data = /&d=([\w-]+)/.exec(hash)?.[1];
  if (!layout || !data) return { source, layout };
  let extra: unknown;
  try {
    extra = JSON.parse((await decodeSource(`s=${data}`)) ?? 'null');
  } catch {
    return { source, layout };
  }
  const { drawn, marks, app, slide } = (extra ?? {}) as {
    drawn?: unknown;
    marks?: unknown;
    app?: unknown;
    slide?: unknown;
  };
  const checked = checkReport({
    source,
    note: '',
    version: '',
    app,
    layout,
    marks: marks ?? [],
    drawn,
    slide,
  });
  if (typeof checked === 'string') return { source, layout };
  return {
    source,
    layout,
    ...(checked.drawn ? { drawn: checked.drawn } : {}),
    ...(checked.marks.length ? { marks: checked.marks } : {}),
    ...(checked.app ? { app: checked.app } : {}),
    ...(checked.slide ? { slide: checked.slide } : {}),
  };
}

/** Whether `origin`'s service takes reports. Off, down and unreachable are all "no". */
export async function reportsEnabled(origin: string, io: typeof fetch = fetch) {
  try {
    const res = await io(new URL('/api/v1/reports/status', origin).href);
    return res.ok && ((await res.json()) as { enabled?: unknown }).enabled === true;
  } catch {
    return false;
  }
}
