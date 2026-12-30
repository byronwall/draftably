import { App } from '@modelcontextprotocol/ext-apps';
import { createSignal, Show } from 'solid-js';
import { render } from 'solid-js/web';

const app = new App({ name: 'Draftably', version: '1.0.0' });
function Viewer() {
  const [image, setImage] = createSignal<string>();
  const [status, setStatus] = createSignal('Waiting for the diagram…');
  const timeout = setTimeout(() => {
    if (!image()) setStatus('No preview received. Use the tool result.');
  }, 15000);
  function reset(message: string) {
    clearTimeout(timeout);
    const previous = image();
    setImage(undefined);
    if (previous) URL.revokeObjectURL(previous);
    setStatus(message);
  }
  app.ontoolresult = ({ content, isError }) => {
    reset(
      isError ? 'Draftably could not draw this diagram.' : 'No PNG preview. Use the tool result.',
    );
    if (isError) return;
    for (const item of content) {
      if (item.type !== 'image' || item.mimeType !== 'image/png') continue;
      try {
        const bytes = Uint8Array.from(atob(item.data), c => c.charCodeAt(0));
        setImage(URL.createObjectURL(new Blob([bytes], { type: 'image/png' })));
        setStatus('');
      } catch {
        reset('Unable to read the PNG. Use the tool result.');
      }
      break;
    }
  };
  app.ontoolcancelled = () => reset('Drawing cancelled.');
  app.onteardown = async () => {
    reset('');
    return {};
  };
  void app.connect().catch(() => reset('Preview unavailable. Use the tool result.'));
  return (
    <main style="font:14px system-ui;color-scheme:light dark;color:CanvasText;background:Canvas;padding:12px">
      <Show when={image()} keyed fallback={<p role="status">{status()}</p>}>
        {src => (
          <img
            alt="Draftably diagram"
            src={src}
            style="display:block;width:100%;height:auto;max-height:480px;object-fit:contain"
            onError={() => {
              if (image() === src) reset('Unable to read the PNG. Use the tool result.');
            }}
          />
        )}
      </Show>
    </main>
  );
}
render(() => <Viewer />, document.body);
