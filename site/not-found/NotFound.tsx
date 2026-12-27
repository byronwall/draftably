import { A } from '@solidjs/router';
import { onMount } from 'solid-js';
import { Footer, Nav } from '../landing/Landing';

/** Any address the site has no page for. `data-not-found` is what `pnpm prove:links` looks for. */
export function NotFound() {
  onMount(() => (document.title = 'Page not found · draftably'));
  return (
    <div class="page">
      <Nav />
      <main id="main" class="legal" data-not-found="">
        <h1>Page not found</h1>
        <p>
          There is no page at this address. Try the <A href="/">home page</A>, the{' '}
          <A href="/docs">docs</A> or the <A href="/play">playground</A>.
        </p>
      </main>
      <Footer />
    </div>
  );
}
