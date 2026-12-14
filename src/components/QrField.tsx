import { createEffect, createSignal, Match, on, Show, Switch } from 'solid-js';
import { findNode } from '../model/graph';
import { QR_SIZE, QR_TARGET, readQr, type QrSpec, type QrWord } from '../model/qr';
import { Disclosure, NumberField, SelectField, TextField } from './controls';
import { useDiagramSession } from './session-context';

type Kind = 'none' | 'text' | 'href' | 'wifi' | 'contact';
const KINDS: ReadonlyArray<readonly [Kind, string]> = [
  ['none', 'None'],
  ['text', 'Link or text'],
  ['href', 'This shape’s link'],
  ['wifi', 'Wi-Fi network'],
  ['contact', 'Contact card'],
];

const kindOf = (q?: QrSpec): Kind =>
  !q ? 'none' : q.href ? 'href' : q.wifi ? 'wifi' : q.contact !== undefined ? 'contact' : 'text';

/** What the closed section says: what the code opens. */
export function qrSummary(q?: QrSpec) {
  if (!q) return 'None';
  if (q.wifi) return `Wi-Fi: ${q.wifi.ssid}`;
  if (q.contact !== undefined) return `Contact: ${q.contact.split(';')[0].trim()}`;
  return q.href ? 'This shape’s link' : q.text;
}

/**
 * A node's QR code in the Inspector: what it encodes, then how it draws. Every change goes through
 * `readQr`, the parser's own reader, so the Inspector refuses what the file would refuse and says
 * why under the fields.
 */
export function QrField(props: { id: string }) {
  const s = useDiagramSession();
  const node = () => findNode(s.doc, props.id)!;
  const qr = () => node().qr;
  const [open, setOpen] = createSignal(false);
  // The kind picked: it can run ahead of the file while its fields are still empty.
  const [kind, setKind] = createSignal<Kind>(kindOf(qr()));
  const [problem, setProblem] = createSignal<string>();
  createEffect(on(qr, q => setKind(kindOf(q)), { defer: true }));

  /** Write the code that `fields` describe, or say why it cannot be one. */
  const commit = (fields: Partial<Record<string, QrWord>>) => {
    const was = qr(),
      words: Record<string, QrWord | undefined> = {
        ecc: was?.ecc ? { value: was.ecc } : undefined,
        size: was?.size ? { value: String(was.size) } : undefined,
        style: was?.style ? { value: was.style } : undefined,
        icon: was?.icon ? { value: was.icon } : undefined,
        ...fields,
      };
    // With nothing left to encode, the code goes, and how it drew with it.
    if (!words[''] && !words.wifi && !words.contact)
      for (const k of ['ecc', 'size', 'style', 'icon', 'password']) delete words[k];
    try {
      const next = readQr(
        k => words[k],
        f => f,
        message => {
          throw new Error(message);
        },
        { href: node().href ?? '', sized: true },
      );
      setProblem(undefined);
      s.transact('Edit QR code', d => {
        const n = findNode(d, props.id);
        if (!n) return;
        if (next) n.qr = next;
        else delete n.qr;
      });
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  const source = (): Record<string, QrWord> => {
    const q = qr();
    if (!q) return {};
    if (q.href) return { '': { value: 'href' } };
    if (q.wifi)
      return {
        wifi: { value: q.wifi.ssid, quoted: true },
        ...(q.wifi.password ? { password: { value: q.wifi.password, quoted: true } } : {}),
      };
    if (q.contact !== undefined) return { contact: { value: q.contact, quoted: true } };
    return { '': { value: q.text, quoted: true } };
  };
  const pick = (k: Kind) => {
    setKind(k);
    setProblem(undefined);
    if (k === 'none')
      commit({ ecc: undefined, size: undefined, style: undefined, icon: undefined });
    // A link needs nothing more; the others wait for their text.
    else if (k === 'href') commit({ '': { value: 'href' } });
  };
  const quoted = (value: string) =>
    value.trim() ? { value: value.trim(), quoted: true } : undefined;

  return (
    <Disclosure title="QR code" summary={qrSummary(qr())} open={open()} onToggle={setOpen}>
      <Show
        when={!node().icon}
        fallback={<p class="hint">A shape takes an icon or a QR code. Remove the icon first.</p>}
      >
        <SelectField<Kind> label="Encodes" value={kind()} options={KINDS} onChange={pick} />
        <Switch>
          <Match when={kind() === 'text'}>
            <TextField
              label="Link or text"
              value={qr() && kindOf(qr()) === 'text' ? qr()!.text : ''}
              onCommit={v => commit({ '': quoted(v) })}
            />
          </Match>
          <Match when={kind() === 'href'}>
            <p class="hint">
              {node().href ? node().href : 'Add a link under Link, count and change first.'}
            </p>
          </Match>
          <Match when={kind() === 'wifi'}>
            <div class="fields-2">
              <TextField
                label="Network"
                value={qr()?.wifi?.ssid ?? ''}
                onCommit={v =>
                  commit({ ...source(), '': undefined, contact: undefined, wifi: quoted(v) })
                }
              />
              <TextField
                label="Password"
                value={qr()?.wifi?.password ?? ''}
                onCommit={v =>
                  commit({
                    wifi: quoted(qr()?.wifi?.ssid ?? ''),
                    password: quoted(v),
                  })
                }
              />
            </div>
          </Match>
          <Match when={kind() === 'contact'}>
            <TextField
              label="Name; email; phone; web"
              value={qr()?.contact ?? ''}
              onCommit={v => commit({ contact: quoted(v) })}
            />
          </Match>
        </Switch>
        <Show when={qr()}>
          <div class="fields-2">
            <SelectField<'square' | 'dots'>
              label="Modules"
              value={qr()?.style ?? 'square'}
              options={[
                ['square', 'Square'],
                ['dots', 'Dots'],
              ]}
              onChange={v => commit({ ...source(), style: { value: v } })}
            />
            <NumberField
              label="Size"
              value={qr()?.size ?? QR_TARGET}
              min={QR_SIZE.min}
              max={QR_SIZE.max}
              onChange={v =>
                commit({
                  ...source(),
                  size:
                    v === QR_TARGET
                      ? undefined
                      : { value: String(Math.min(QR_SIZE.max, Math.max(QR_SIZE.min, v))) },
                })
              }
            />
          </div>
          <TextField
            label="Center icon"
            value={qr()?.icon ?? ''}
            onCommit={v =>
              commit({ ...source(), icon: v.trim() ? { value: v.trim() } : undefined })
            }
          />
        </Show>
        <Show when={problem()}>
          <p class="hint error" role="alert">
            {problem()}
          </p>
        </Show>
      </Show>
    </Disclosure>
  );
}
