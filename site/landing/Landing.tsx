import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from 'solid-js';
import { Logo } from '../Logo';
import { SiteNav } from '../SiteNav';
import { savedTitle } from '../../src/lib/saved-diagram';
import { EXAMPLES, findExample, type ExampleInfo } from '../../src/model/examples';
import { appUrl, paperOf } from '../draw';
import { A, useLocation, useNavigate } from '@solidjs/router';
import { demoEditorUrl, LiveEditor } from '../live/LiveEditor';
import { deliver, ImportCancelled, readDiagramFile, unreadableFile } from '../reopen';
import { CopyCommand } from './CopyCommand';
import { API, Hosted } from './Hosted';
import { Mermaid } from './Mermaid';
import { Points } from './Points';
import { drawSvg, enqueue, whenSeen } from './render';

const GITHUB = 'https://github.com/byronwall/draftably';
const NPM = 'https://www.npmjs.com/package/draftably';

const HERO_EXAMPLES = [
  'checkout',
  'login-sequence',
  'order-lifecycle',
  'support-triage',
  'billing-schema',
];
/** The box each hero example labels "Drag me". */
const HERO_HINTS: Record<string, string> = {
  checkout: 'db',
  'login-sequence': 'auth',
  'order-lifecycle': 'cancelled',
  'support-triage': 'link',
  'billing-schema': 'invoices',
};
/** None of these repeat a hero tab, so every example on the page is a new one. */
const CARD_EXAMPLES = [
  'multi-region-failover',
  'incident-response',
  'data-lakehouse',
  'observability-stack',
  'rag-assistant',
  'order-saga',
  'tcp-header',
  'kubernetes-cluster',
];

const COMMANDS: [string, string][] = [
  ['draftably check plan.draft', 'Reports errors by line. Exits 1, so CI can fail on them.'],
  ['draftably compare old.draft new.draft', 'Marks what changed between two versions.'],
  ['draftably vary plan.draft', 'Ranks layout variants on one contact sheet.'],
];

const TITLE = 'draftably: diagrams from plain text';

/** The demo's URL once it is edited (it then carries a `#s=` hash); the blank Editor before that. */
const heroEditorUrl = () => (demoEditorUrl().includes('#') ? demoEditorUrl() : appUrl());

export function Landing() {
  // Back from the editor, the button names the diagram it reopens. An edited demo takes priority.
  const resume = () => (demoEditorUrl().includes('#') ? '' : savedTitle());
  // Arriving from another page keeps that page's title; name this one.
  onMount(() => (document.title = TITLE));
  // The router changes the hash without scrolling, so a link to a section of this page (or to
  // it from another page) scrolls there once the section exists.
  const location = useLocation();
  // /pricing is this page, opened at its pricing table.
  onMount(() => {
    if (/\/pricing\/?$/.test(location.pathname))
      setTimeout(() => document.getElementById('pricing')?.scrollIntoView({ behavior: 'instant' }));
  });
  createEffect(
    on(
      () => location.hash,
      hash => {
        if (!hash) return;
        setTimeout(() =>
          document
            .getElementById(decodeURIComponent(hash.slice(1)))
            ?.scrollIntoView({ behavior: 'instant' }),
        );
      },
    ),
  );
  return (
    <div class="page">
      <SkipLink />
      <Nav />
      <main id="main" tabIndex={-1} style={{ outline: 'none' }}>
        <section class="hero">
          <h1>Diagrams used to be a drag.</h1>
          <div class="hero-head">
            <div>
              <p class="hero-kicker">Now you write them. Drag only if you want to.</p>
              <p class="hero-sub">
                Architecture, flows, sequences, state machines and schemas, laid out from text. Move
                a box and the file gets readable lines.
              </p>
            </div>
            <div class="hero-actions">
              <a
                class="button primary hero-open"
                href={heroEditorUrl()}
                rel="external"
                title={resume() || undefined}
              >
                <Show when={resume()} fallback="Open the editor">
                  <span>Continue “{resume()}”</span>
                </Show>
              </a>
              <CopyCommand text="npx draftably open" class="button" />
            </div>
          </div>
          <LiveEditor examples={HERO_EXAMPLES} hints={HERO_HINTS} />
          <ReopenLine />
        </section>
        <Install />
        <Hosted />
        <Mermaid />
        <Points />
        <Examples />
      </main>
      <Footer />
    </div>
  );
}

/** Hidden until it has focus: the first Tab stop on the page. */
function SkipLink() {
  const [shown, setShown] = createSignal(false);
  return (
    <a
      href="#main"
      class={shown() ? 'button primary' : 'sr-only'}
      style={shown() ? { position: 'fixed', top: '8px', left: '8px', 'z-index': 10 } : undefined}
      onFocus={() => setShown(true)}
      onBlur={() => setShown(false)}
      onClick={e => {
        e.preventDefault();
        document.getElementById('main')?.focus();
      }}
    >
      Skip to content
    </a>
  );
}

/** A link inside muted text: accent color and no underline, unlike a bare link there. */
function DocLink(props: { href: string; children: string }) {
  return (
    <A
      href={props.href}
      style={{ color: 'var(--accent)', 'text-decoration': 'none', 'white-space': 'nowrap' }}
    >
      {props.children}
    </A>
  );
}

export function Nav() {
  return (
    <header class="nav">
      <a class="wordmark" href={import.meta.env.BASE_URL}>
        <Logo />
        draftably
      </a>
      <SiteNav current="home" class="nav-links" />
    </header>
  );
}

function Examples() {
  const cards = CARD_EXAMPLES.map(findExample).filter((e): e is ExampleInfo => !!e);
  return (
    <section class="examples" id="examples">
      <div class="section-head">
        <h2>Examples</h2>
        <a href={appUrl()} rel="external">
          Open all {EXAMPLES.length} in the editor
        </a>
      </div>
      <div class="cards">
        <For each={cards}>{ex => <ExampleCard example={ex} />}</For>
      </div>
    </section>
  );
}

function ExampleCard(props: { example: ExampleInfo }) {
  const [src, setSrc] = createSignal('');
  const [paper, setPaper] = createSignal<string>();
  let card!: HTMLAnchorElement;
  onMount(() => {
    const stop = whenSeen(card, () =>
      enqueue(async () => {
        const svg = await drawSvg(props.example.source);
        if (!svg) return;
        setPaper(paperOf(svg));
        setSrc(URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })));
      }),
    );
    onCleanup(() => {
      stop();
      if (src()) URL.revokeObjectURL(src());
    });
  });
  const ex = () => props.example;
  return (
    <a class="card" href={appUrl(ex().id)} rel="external" ref={card}>
      <div class="card-thumb" style={{ background: paper() }}>
        <Show when={src()}>
          <img src={src()} alt="" onLoad={e => e.currentTarget.classList.add('is-loaded')} />
        </Show>
      </div>
      <h3>{ex().title}</h3>
    </a>
  );
}

function Install() {
  return (
    <section class="install" id="install">
      <div class="section-head">
        <h2>Ways to use it</h2>
        <A href="/docs/cli">See every command</A>
      </div>
      <div class="install-cols">
        <div>
          <h3>Edit on a canvas</h3>
          <p>
            Drag a box and the move is saved to your file as readable lines. Edit the text and the
            drawing follows.
          </p>
          <CopyCommand text="npx draftably open plan.draft" />
        </div>
        <div>
          <h3>Export an image</h3>
          <p>
            An SVG or PNG for READMEs, docs and pull requests. Drop it back on this page to edit it.
          </p>
          <CopyCommand text="npx draftably inspect plan.draft --svg > plan.svg" />
        </div>
        <div>
          <h3>Embed in your app</h3>
          <p>
            Works with React, Solid, Vue, Svelte and plain HTML.{' '}
            <DocLink href="/docs/embed">Choose a package</DocLink>, or{' '}
            <DocLink href="/docs/layout-drop-in">replace elkjs or dagre</DocLink>.
          </p>
          <CopyCommand text="pnpm add @draftably/react" />
        </div>
        <div>
          <h3>Teach your agent</h3>
          <p>
            The skill lets an agent write, check and render <code>.draft</code> files.{' '}
            <DocLink href="/docs/agent-skill">Read the guide</DocLink>.
          </p>
          <CopyCommand text="npx draftably skill install" />
        </div>
      </div>
      <dl class="commands">
        <For each={COMMANDS}>
          {([cmd, what]) => (
            <>
              <dt>
                <code>{cmd}</code>
              </dt>
              <dd>{what}</dd>
            </>
          )}
        </For>
      </dl>
      <p class="install-note">
        Needs Node 22.21 or later. Run <code>npm i -g draftably</code> to drop the <code>npx</code>.
      </p>
    </section>
  );
}

/** Someone with an exported diagram goes straight back to editing it. */
function ReopenLine() {
  const navigate = useNavigate();
  const [error, setError] = createSignal('');
  const choose = async (file: File) => {
    setError('');
    try {
      const source = await readDiagramFile(file);
      if (source == null) throw Error(unreadableFile(file.name));
      deliver(source);
      navigate('/play');
    } catch (error) {
      if (!(error instanceof ImportCancelled))
        setError(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <p class="hero-reopen" classList={{ 'is-error': !!error() }}>
      <span role="alert">{error()}</span>{' '}
      <Show when={!error()}>Drop or paste a diagram file anywhere, or </Show>
      <label class="hero-reopen-pick">
        {error() ? 'Choose another file' : 'choose a file'}
        <input
          type="file"
          accept=".draft,.png,.svg,.dot,.gv,.mmd,.mermaid,.d2,image/png,image/svg+xml"
          class="sr-only"
          onChange={e => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void choose(file);
          }}
        />
      </label>
      <Show when={!error()}>. Nothing is uploaded.</Show>
    </p>
  );
}

/** Every page's footer: the site's links, then the license and the service's status. */
export function Footer() {
  return (
    <footer class="footer" style={{ 'flex-wrap': 'wrap' }}>
      <span class="wordmark">
        <Logo size={18} />
        draftably
      </span>
      <span class="footer-links">
        <A href="/play">Playground</A>
        <a href={appUrl()} rel="external">
          Editor
        </a>
        <A href="/docs">Docs</A>
        <A href="/#api">API</A>
        <a href={NPM}>npm</a>
        <a href={GITHUB}>GitHub</a>
        <A href="/terms">Terms</A>
        <A href="/privacy">Privacy</A>
      </span>
      <p class="footer-legal">
        Source under <a href={`${GITHUB}/blob/main/LICENSE`}>FSL-1.1-MIT</a>: use it freely; only
        Draftably sells it as a service. <a href={`${API}/health`}>Service status</a>
      </p>
    </footer>
  );
}
