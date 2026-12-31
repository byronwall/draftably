import { Marked } from 'marked';
import { slugify } from '../docs/content';
import privacy from './privacy.md?raw';
import terms from './terms.md?raw';

export const PAGES = { terms, privacy };

/** Headings get ids, so the pages can link to their own sections. */
const marked = new Marked({
  renderer: {
    heading(t) {
      return `<h${t.depth} id="${slugify(t.text)}">${this.parser.parseInline(t.tokens)}</h${t.depth}>\n`;
    },
  },
});

export function legalHtml(page: keyof typeof PAGES) {
  return marked
    .parse(PAGES[page], { async: false })
    .replaceAll('href="/', `href="${import.meta.env.BASE_URL}`);
}
