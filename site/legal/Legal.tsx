import { onMount } from 'solid-js';
import { Footer, Nav } from '../landing/Landing';
import { legalHtml, PAGES } from './content';

/** The Terms and Privacy pages: plain Markdown in the site's reading column. */
export function Legal(props: { page: keyof typeof PAGES }) {
  const md = () => PAGES[props.page];
  onMount(() => {
    document.title = `${/^# (.*)$/m.exec(md())![1]} · draftably`;
    // The browser looked for the section before the app drew it.
    document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'instant' });
  });
  return (
    <div class="page">
      <Nav />
      <main id="main" class="legal">
        <article
          class="doc"
          // Our own Markdown, from files in this folder. Site links get the site's base path.
          // eslint-disable-next-line solid/no-innerhtml
          innerHTML={legalHtml(props.page)}
        />
      </main>
      <Footer />
    </div>
  );
}
