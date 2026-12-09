/**
 * The `page` line of a deck, and what each kind of page is for. A page is a screen slide, a social
 * card, a poster or a document; the kind sets the type scale (`KINDS`), whether a slide may
 * continue, and for print pages the physical size. A print page's geometry is in CSS pixels at
 * 96 per inch, so a PDF page drawn at 0.75 pt per pixel has the page's true size.
 */
import { DslError, type Statement } from './syntax';
import type { Rect } from '../model/types';
import { STAT_TOP } from './slide-blocks';

export type PageKind = 'screen' | 'card' | 'poster' | 'document';

export interface Page {
  w: number;
  h: number;
  line: number;
  /** `footer="{title} · {n}/{total}"`: a line under each slide but the title slide. */
  footer?: string;
  /** Set for a print page and a card; a page with none is a screen (or, wider than 1.85:1, a card). */
  kind?: PageKind;
  /** A print page's size in millimetres and as written (`a1 portrait`, `594x841mm`). */
  print?: { w: number; h: number; name: string };
  /** A poster's columns. */
  columns?: number;
  /**
   * The part of the page one panel of a poster or document lays out in: its column's width and the
   * height the page leaves. Set only on the copy of the page a panel is laid out on.
   */
  frame?: Rect;
}

/** Pixels per millimetre at 96 per inch: the unit of a print page's geometry. */
export const PX_PER_MM = 96 / 25.4;

/**
 * Each kind's type scale, in steps of the 1080-high ladder (`STEPS` in slides.ts) times the page's
 * `unit`. `floor` is the index of the least step any text takes, `body` the steps the body may
 * take, and `title`, `cover`, `coverSub` and `display` the fixed roles' sizes in ladder pixels.
 *
 * - screen: the ladder at 1080 px high. Floor 20 px, body 30 to 40, titles 56 and 72.
 * - card: the ladder at 630 px high (a 1200×630 card is unit 1), so the text fills the card and
 *   reads at about half size in a feed. Floor 24 px, about 10 px in a 500 px wide preview.
 * - poster: one ladder pixel per CSS pixel: body 40 px is 30 pt, the floor 24 px is 18 pt. Text
 *   reads in comfort when its cap height is at least 1/180 of the distance (a legibility index
 *   of 15 ft per inch, half the 30 ft/in sign makers take as the limit); Inter's caps are 0.73 em,
 *   so that is 21.7 pt a metre. Body 22.5 to 30 pt reads from 1 to 1.4 m, panel headings at 45 pt
 *   from 2 m, the title at 96 pt from 4.4 m, and the 18 pt floor from 0.8 m.
 * - document: 0.375 pixels per ladder pixel: body 40 is 15 px (11.25 pt), headings 15.75 pt, the
 *   title 20.25 pt, the floor 12 px (9 pt) for captions and diagram labels.
 */
export const KINDS: Record<
  PageKind,
  {
    floor: number;
    body: { least: number; most: number };
    title: number;
    cover: number;
    coverSub: number;
    display: number;
    /** Whether a slide that does not fit goes on to the next page. */
    continues: boolean;
  }
> = {
  screen: {
    floor: 0,
    body: { least: 4, most: 7 },
    title: 56,
    cover: 72,
    coverSub: 36,
    display: STAT_TOP,
    continues: true,
  },
  card: {
    floor: 2,
    body: { least: 2, most: 7 },
    title: 56,
    cover: 72,
    coverSub: 36,
    display: STAT_TOP,
    continues: false,
  },
  poster: {
    floor: 2,
    body: { least: 2, most: 7 },
    title: 60,
    cover: 128,
    coverSub: 48,
    display: 120,
    continues: false,
  },
  document: {
    floor: 5,
    body: { least: 7, most: 7 },
    title: 56,
    cover: 72,
    coverSub: 40,
    display: 96,
    continues: true,
  },
};

/** A page's kind: as read, or for a page built in code, a card when wider than 1.85:1. */
export const kindOf = (page: Pick<Page, 'w' | 'h' | 'kind'>): PageKind =>
  page.kind ?? (page.w / page.h > 1.85 ? 'card' : 'screen');

/** Whether panels flow down the page in columns (a poster) or over pages (a document). */
export const flows = (page: Pick<Page, 'w' | 'h' | 'kind'>) => {
  const k = kindOf(page);
  return k === 'poster' || k === 'document';
};

/** Ladder pixels per page pixel: a 16:9 slide is 1, a 1200×630 card 1, a poster 1, a document 0.375. */
export function pageUnit(page: Pick<Page, 'w' | 'h' | 'kind'>) {
  const k = kindOf(page);
  if (k === 'poster') return 1;
  if (k === 'document') return 0.375;
  return Math.min(page.w, page.h) / (k === 'card' ? 630 : 1080);
}

const RATIOS: Record<string, [number, number]> = {
  '16:9': [1920, 1080],
  '4:3': [1440, 1080],
  '1:1': [1080, 1080],
  '9:16': [1080, 1920],
};

/** Named print sizes in millimetres, portrait. */
const PAPER: Record<string, [number, number]> = {
  a0: [841, 1189],
  a1: [594, 841],
  a2: [420, 594],
  a3: [297, 420],
  a4: [210, 297],
  a5: [148, 210],
  letter: [215.9, 279.4],
  legal: [215.9, 355.6],
  tabloid: [279.4, 431.8],
};
const UNITS: Record<string, number> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72 };
/** A2's short side: a print page this wide or wider is a poster unless it says `document`. */
const POSTER_SIDE = 420;

const USAGE =
  'page takes a size: 16:9, 4:3, 1:1, 9:16, pixels (1200x630), paper (a4, a1, letter, tabloid) or WxH with mm, cm, in or pt (594x841mm).';

export function readPage(s: Statement): Page {
  const fail = (message: string): never => {
    throw new DslError(message, s.line);
  };
  if (!s.args.length || s.args.some(a => a.quoted)) fail(USAGE);
  let footer: string | undefined, columns: number | undefined;
  for (const [key, w] of s.attrs) {
    if (key === 'footer') {
      if (!w.quoted || w.value.length > 120)
        fail('footer takes quoted text of at most 120 characters: footer="{title} · {n}/{total}".');
      footer = w.value;
    } else if (key === 'columns') {
      if (!/^[1-6]$/.test(w.value)) fail(`columns= takes 1 to 6; got ${w.value}.`);
      columns = Number(w.value);
    } else
      fail(
        `Unknown page attribute: ${key}. page takes a size, footer="{title} · {n}/{total}" and, on a print page, columns=N.`,
      );
  }
  const [size, ...words] = s.args.map(a => a.value),
    v = size.toLowerCase(),
    sized = (w: number, h: number, extra: Partial<Page> = {}): Page => ({
      w,
      h,
      line: s.line,
      ...(footer !== undefined ? { footer } : {}),
      ...extra,
    });
  const paper = PAPER[v],
    unit = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(mm|cm|in|pt)$/.exec(v);
  if (!paper && !unit) {
    if (words.length)
      fail(`${words[0]}: portrait, landscape, poster and document take a print size. ${USAGE}`);
    if (columns !== undefined)
      fail('columns= flows panels on a print page: page a1 portrait columns=3.');
    if (RATIOS[v]) return sized(RATIOS[v][0], RATIOS[v][1]);
    const px = /^(\d{2,5})x(\d{2,5})$/.exec(v);
    if (px) {
      const w = Number(px[1]),
        h = Number(px[2]);
      if (w < 320 || h < 320 || w > 8000 || h > 8000)
        fail(`Expected a page from 320 to 8000 pixels on each side; got ${v}.`);
      // A small pixel page or one wider than 1.85:1 is a card: one picture with its own scale.
      return sized(w, h, Math.min(w, h) < 720 || w / h > 1.85 ? { kind: 'card' } : {});
    }
    return fail(`Unknown page size ${size}. ${USAGE}`);
  }
  let [wMm, hMm] = paper ?? [
    Number(unit![1]) * UNITS[unit![3]],
    Number(unit![2]) * UNITS[unit![3]],
  ];
  if (wMm < 50 || hMm < 50 || wMm > 2500 || hMm > 2500)
    fail(`Expected a print page from 50 to 2500 mm on each side; got ${size}.`);
  let orient: string | undefined, kind: PageKind | undefined;
  for (const w of words) {
    const word = w.toLowerCase();
    if (word === 'portrait' || word === 'landscape') {
      if (orient) fail('A page has one orientation: portrait or landscape.');
      orient = word;
    } else if (word === 'poster' || word === 'document') {
      if (kind) fail('A page is a poster or a document, not both.');
      kind = word;
    } else fail(`Unknown page word ${w}. Write portrait or landscape, and poster or document.`);
  }
  // A named paper is portrait unless it says landscape; an explicit size is as written.
  if ((paper && orient !== 'landscape') || orient === 'portrait')
    [wMm, hMm] = [Math.min(wMm, hMm), Math.max(wMm, hMm)];
  else if (orient === 'landscape') [wMm, hMm] = [Math.max(wMm, hMm), Math.min(wMm, hMm)];
  if (kind === 'document' && columns !== undefined)
    fail('A document flows in one column over pages. Drop columns=, or make it a poster.');
  kind ??= columns !== undefined || Math.min(wMm, hMm) >= POSTER_SIDE - 0.5 ? 'poster' : 'document';
  const px = (mm: number) => Math.round(mm * PX_PER_MM * 100) / 100;
  return sized(px(wMm), px(hMm), {
    kind,
    print: { w: wMm, h: hMm, name: [size, ...words].join(' ') },
    // A poster's columns: about one per 200 mm of width, so an A1 portrait has three.
    ...(kind === 'poster'
      ? { columns: columns ?? Math.max(1, Math.min(6, Math.round(wMm / 200))) }
      : {}),
  });
}
