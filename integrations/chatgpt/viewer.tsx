import { App } from '@modelcontextprotocol/ext-apps';
import { createSignal, onCleanup, Show } from 'solid-js';
import { render } from 'solid-js/web';
import { encodeSource } from '../../src/lib/source-hash';
import { readPngSource } from '../../src/model/embed';

const app = new App({ name: 'Draftably', version: '1.1.0' });
type Drawing = { png: string; page?: string; dark: boolean };
const [fullscreen, setFullscreen] = createSignal(false);
const [expandable, setExpandable] = createSignal(false);
function syncHost() {
  const ctx = app.getHostContext();
  setFullscreen(ctx?.displayMode === 'fullscreen');
  setExpandable(!!ctx?.availableDisplayModes?.includes('fullscreen'));
  document.documentElement.style.colorScheme = ctx?.theme ?? 'light dark';
}

function Card(props: { drawing: Drawing; failed: () => void }) {
  const { png, page, dark } = props.drawing;
  const [zoom, setZoom] = createSignal(1);
  const [ratio, setRatio] = createSignal(0);
  const [width, setWidth] = createSignal(0);
  const [notice, setNotice] = createSignal('');
  const [source, setSource] = createSignal('');
  const [details, setDetails] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const host = app.getHostCapabilities();
  const [confirm, setConfirm] = createSignal(false);
  const [fragment, setFragment] = createSignal('');
  const editor = 'https://draftably.dev/app/';
  async function edit() {
    setNotice('');
    const url = editor + '#' + fragment() + '&copy=' + crypto.randomUUID();
    try {
      const { isError } = await app.openLink({ url });
      if (isError) throw Error();
      setConfirm(false);
      setNotice(
        'If the editor opens without the diagram, select Source and copy it into a new draft.',
      );
    } catch {
      setNotice('Could not open the editor. Copy the source into a new draft instead.');
      setDetails(true);
    }
  }
  let viewport!: HTMLDivElement;
  const fitWidth = () =>
    Math.min(width(), ratio() * (fullscreen() ? Math.max(160, window.innerHeight - 130) : 420));
  function scale(next: number) {
    const x = (viewport.scrollLeft + viewport.clientWidth / 2) / zoom();
    const y = (viewport.scrollTop + viewport.clientHeight / 2) / zoom();
    const z = Math.max(1, Math.min(6, next));
    setZoom(z);
    viewport.scrollTo(
      z === 1 ? 0 : x * z - viewport.clientWidth / 2,
      z === 1 ? 0 : y * z - viewport.clientHeight / 2,
    );
  }
  function keys(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === '+' || e.key === '=') scale(zoom() + 0.5);
    else if (e.key === '-') scale(zoom() - 0.5);
    else if (e.key === '0' || e.key === 'Escape') scale(1);
    else return;
    e.preventDefault();
  }
  const observer = new ResizeObserver(() => setWidth(viewport.clientWidth));
  onCleanup(() => observer.disconnect());
  async function save() {
    setNotice('');
    setSaving(true);
    try {
      const response = await app.downloadFile({
        contents: [
          {
            type: 'resource',
            resource: { uri: 'file:///diagram.png', mimeType: 'image/png', blob: png },
          },
        ],
      });
      if (response.isError) throw Error();
    } catch {
      setNotice('Save unavailable or cancelled. You can still select the source.');
      setDetails(true);
    } finally {
      setSaving(false);
    }
  }
  async function expand() {
    try {
      const { mode } = await app.requestDisplayMode({
        mode: fullscreen() ? 'inline' : 'fullscreen',
      });
      setFullscreen(mode === 'fullscreen');
    } catch {
      setNotice('This host could not change the view. Use the zoom controls.');
    }
  }
  // The PNG carries the exact editable draft, including converted Mermaid.
  void readPngSource(Uint8Array.from(atob(png), c => c.charCodeAt(0))).then(
    async text => {
      if (!text) return;
      setSource(text);
      if (!host?.openLinks) return;
      try {
        const hash =
          (await encodeSource(text)) + (page ? '&slide=' + encodeURIComponent(page) : '');
        if (editor.length + hash.length + 43 <= 8192) setFragment(hash);
        else setNotice('Too long for an editor link. Select Source and copy it into a new draft.');
      } catch {
        setNotice('Select Source and copy it into a new draft.');
      }
    },
    () => setNotice('Could not read the embedded draft.'),
  );
  return (
    <>
      <div
        class="viewport"
        tabindex="0"
        role="region"
        aria-label="Diagram. Use plus and minus to zoom, arrows to pan and zero to fit."
        ref={el => {
          viewport = el;
          observer.observe(el);
        }}
        onKeyDown={keys}
        style={{
          height: ratio() && width() ? Math.ceil(fitWidth() / ratio()) + 'px' : 'auto',
          overflow: zoom() > 1 ? 'auto' : 'hidden',
        }}
      >
        <img
          alt="Draftably diagram"
          src={'data:image/png;base64,' + png}
          draggable={false}
          style={{ width: ratio() && width() ? fitWidth() * zoom() + 'px' : '100%' }}
          onLoad={e => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
          onError={props.failed}
        />
      </div>
      <div class="bar">
        <div class="zoom" role="group" aria-label="Zoom" onKeyDown={keys}>
          <button aria-label="Zoom out" disabled={zoom() === 1} onClick={() => scale(zoom() - 0.5)}>
            −
          </button>
          <button title="Reset zoom" onClick={() => scale(1)}>
            {zoom() === 1 ? 'Fit' : Math.round(zoom() * 100) + '%'}
          </button>
          <button aria-label="Zoom in" disabled={zoom() === 6} onClick={() => scale(zoom() + 0.5)}>
            +
          </button>
        </div>
        <Show when={expandable()}>
          <button onClick={expand}>{fullscreen() ? 'Exit fullscreen' : 'Expand'}</button>
        </Show>
        <span class="space" />
        <Show when={source()}>
          <button aria-expanded={details()} onClick={() => setDetails(!details())}>
            Source
          </button>
        </Show>
        <Show when={fragment()}>
          <button aria-expanded={confirm()} onClick={() => setConfirm(!confirm())}>
            Edit a copy
          </button>
        </Show>
        <Show when={host?.downloadFile}>
          <button class="primary" disabled={saving()} onClick={save}>
            Save PNG
          </button>
        </Show>
      </div>
      <p class="note">
        {page ? 'Page ' + page + ' · ' : ''}
        {dark ? 'Dark' : 'Light'} · The PNG includes editable source for all pages.
      </p>
      <Show when={confirm()}>
        <div class="confirm">
          <p>
            Open a new local draft on draftably.dev? ChatGPT will open an address containing all
            pages. Anyone with the full address can recover the source. No public share is created.
          </p>
          <div class="bar">
            <button onClick={() => setConfirm(false)}>Cancel</button>
            <button class="primary" onClick={edit}>
              Open editor
            </button>
          </div>
        </div>
      </Show>
      <Show when={details()}>
        <textarea
          aria-label="Draftably source"
          readonly
          value={source()}
          onFocus={e => e.currentTarget.select()}
        />
      </Show>
      <Show when={notice()}>
        <p role="status">{notice()}</p>
      </Show>
    </>
  );
}
function Viewer() {
  const [drawing, setDrawing] = createSignal<Drawing>();
  const [status, setStatus] = createSignal('Waiting for the diagram…');
  const [svg, setSvg] = createSignal('');
  const [warning, setWarning] = createSignal('');
  const timer = setTimeout(() => {
    if (!drawing()) setStatus('No preview received. Use the tool result.');
  }, 15000);
  function reset(message: string) {
    clearTimeout(timer);
    setDrawing(undefined);
    setSvg('');
    setWarning('');
    setStatus(message);
  }
  app.ontoolresult = ({ content, isError, _meta }) => {
    reset(
      isError ? 'Draftably could not draw this diagram.' : 'No PNG preview. Use the tool result.',
    );
    if (isError) return;
    syncHost();
    if (typeof _meta?.warning === 'string') setWarning(_meta.warning);
    const image = content.find(i => i.type === 'image' && i.mimeType === 'image/png');
    if (image?.type === 'image') {
      const data = image.data;
      if (
        !data.startsWith('iVBORw0KGgo') ||
        data.length % 4 ||
        !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)
      )
        return reset('Unable to read the PNG. Use the tool result.');
      setDrawing({
        png: data,
        page: typeof _meta?.page === 'string' ? _meta.page : undefined,
        dark: _meta?.scheme === 'dark',
      });
    } else if (content[0]?.type === 'text' && content[0].text.trimStart().startsWith('<svg')) {
      setStatus('SVG source');
      setSvg(content[0].text);
    }
  };
  app.ontoolcancelled = () => reset('Drawing cancelled.');
  app.onteardown = async () => {
    reset('');
    return {};
  };
  app.onhostcontextchanged = syncHost;
  void app.connect().then(syncHost, () => reset('Preview unavailable. Use the tool result.'));
  return (
    <main>
      <style>{`
 *{box-sizing:border-box}
 body{font:14px/1.4 system-ui;color:CanvasText;background:Canvas}
 main{padding:10px;--line:color-mix(in srgb,CanvasText 17%,transparent)}
 .viewport{border-radius:10px;background:color-mix(in srgb,CanvasText 4%,Canvas)}
 img{display:block;margin:auto;height:auto}
 .bar,.zoom{display:flex;align-items:center}
 .bar{flex-wrap:wrap;gap:6px;margin-top:10px}
 .space{flex:auto}
 .confirm{padding:4px 12px 12px;background:color-mix(in srgb,CanvasText 5%,Canvas);border-radius:10px;margin-bottom:6px}
 @media(max-width:535px){.space{flex-basis:100%;height:0}.bar>button{flex:auto}}
 button,textarea,.zoom{border:1px solid var(--line);border-radius:9px}
 button{font:inherit;font-weight:500;color:inherit;background:Canvas;padding:7px 11px;min-height:36px;cursor:pointer}
 button:hover:not(:disabled){background:color-mix(in srgb,CanvasText 9%,Canvas)}
 button:disabled{opacity:.4;cursor:default}
 .zoom button{border:none;min-width:36px;padding:4px}
 .zoom button[aria-label]{font-size:20px}
 button.primary,button.primary:hover:not(:disabled){background:CanvasText;color:Canvas}
 :focus-visible{outline:2px solid #8377f4;outline-offset:2px}
 textarea{width:100%;height:136px;padding:8px;font:13px/1.4 monospace;resize:vertical}
 p{margin:8px 0 0;overflow-wrap:anywhere}
 .note{font-size:12px;opacity:.78;margin-bottom:5px}
 @media(pointer:coarse){button,.zoom button{min-height:44px;min-width:44px}}
 `}</style>
      <Show
        when={drawing()}
        keyed
        fallback={
          <>
            <p role="status">{status()}</p>
            <Show when={svg()}>
              <textarea aria-label="SVG source" readonly value={svg()} />
            </Show>
          </>
        }
      >
        {d => (
          <Card
            drawing={d}
            failed={() => {
              if (drawing() === d) reset('Unable to read the PNG. Use the tool result.');
            }}
          />
        )}
      </Show>
      <Show when={warning()}>
        <p role="alert">{warning()}</p>
      </Show>
    </main>
  );
}
render(() => <Viewer />, document.body);
