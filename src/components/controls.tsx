/** Small form and button primitives shared by panels, menus and dialogs. */
import { For, Show, splitProps, type JSX } from 'solid-js';
import type { Command } from '../state/canvas-commands';
import { Icon } from './Icon';

/** Attributes that give an element the shared tooltip. See `Tips`. */
export const tip = (label: string, keys?: string, hint?: string) => ({
  'data-tip': label,
  'data-tip-keys': keys,
  'data-tip-hint': hint,
});

/** Attributes for text that may be cut off: the tooltip shows all of it, only when it is cut. */
export const cutTip = { 'data-tip': '', 'data-tip-cut': '' };

export function IconButton(
  props: {
    icon: string;
    label: string;
    keys?: string;
    hint?: string;
    pressed?: boolean;
    variant?: 'ghost' | 'primary';
  } & Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, 'children'>,
) {
  const [own, rest] = splitProps(props, [
    'icon',
    'label',
    'keys',
    'hint',
    'pressed',
    'class',
    'variant',
  ]);
  return (
    <button
      type="button"
      class={`button icon-only ${own.variant ?? 'ghost'} ${own.class ?? ''}`}
      aria-label={own.label}
      aria-pressed={own.pressed}
      {...tip(own.label, own.keys, own.hint)}
      {...rest}
    >
      <Icon name={own.icon} />
    </button>
  );
}

/**
 * An icon button for one table of commands: it runs a command and explains itself from the
 * command's own words.
 */
export const commandButton =
  <Id extends string>(
    table: Record<Id, Command>,
    run: (id: Id) => void,
    enabled: (id: Id) => boolean,
  ) =>
  (props: { command: Id; label?: string; pressed?: boolean }) => {
    const command = () => table[props.command];
    return (
      <IconButton
        icon={command().icon ?? 'cube'}
        label={props.label ?? command().label}
        keys={command().keys}
        hint={command().hint}
        pressed={props.pressed}
        disabled={!enabled(props.command)}
        onClick={() => run(props.command)}
      />
    );
  };

/** Text with each word of a query marked where it matches. */
export function Highlight(props: { text: string; query: string }) {
  const parts = () => {
    const words = props.query.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [props.text];
    const escaped = words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return props.text.split(new RegExp(`(${escaped.join('|')})`, 'gi'));
  };
  return (
    <For each={parts()}>
      {(part, i) => (
        <Show when={i() % 2} fallback={part}>
          <mark>{part}</mark>
        </Show>
      )}
    </For>
  );
}

export function Field(props: {
  label: string;
  hint?: JSX.Element;
  children: JSX.Element;
  class?: string;
}) {
  return (
    <label class={`field ${props.class ?? ''}`}>
      <span class="field-label">
        {props.label}
        <Show when={props.hint}>
          <small>{props.hint}</small>
        </Show>
      </span>
      {props.children}
    </label>
  );
}

/**
 * Key handling every text-like field shares: Enter saves (the input's own change event), Escape
 * puts the saved value back and leaves the field. Escape that undoes something stays in the field.
 */
export const fieldKeys = (saved: () => string | number | undefined) => (e: KeyboardEvent) => {
  const input = e.currentTarget as HTMLInputElement;
  if (e.key !== 'Escape') return;
  const was = String(saved() ?? '');
  if (input.value !== was) {
    e.stopPropagation();
    input.value = was;
  }
  input.blur();
};

/** A section that shows a summary line and opens to its fields. */
export function Disclosure(props: {
  title: string;
  summary?: JSX.Element;
  open?: boolean;
  onToggle?: (open: boolean) => void;
  children: JSX.Element;
}) {
  return (
    <details
      class="disclosure"
      open={props.open}
      onToggle={e => props.onToggle?.(e.currentTarget.open)}
    >
      <summary>
        <span>{props.title}</span>
        <small>{props.summary}</small>
      </summary>
      <div class="disclosure-body">{props.children}</div>
    </details>
  );
}

export type Option<T extends string | number> = readonly [T, string] | T;

export function Select<T extends string | number>(props: {
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  'aria-label'?: string;
  id?: string;
}) {
  const entries = () =>
    props.options.map(o => (Array.isArray(o) ? o : [o, String(o)]) as [T, string]);
  return (
    <select
      id={props.id}
      aria-label={props['aria-label']}
      disabled={props.disabled}
      onChange={e => {
        const raw = e.currentTarget.value;
        const match = entries().find(([v]) => String(v) === raw);
        props.onChange((match ? match[0] : raw) as T);
      }}
    >
      <For each={entries()}>
        {([value, text]) => (
          <option value={String(value)} selected={String(value) === String(props.value)}>
            {text}
          </option>
        )}
      </For>
    </select>
  );
}

export function SelectField<T extends string | number>(props: {
  label: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  hint?: JSX.Element;
}) {
  return (
    <Field label={props.label} hint={props.hint}>
      <Select
        value={props.value}
        options={props.options}
        onChange={props.onChange}
        disabled={props.disabled}
      />
    </Field>
  );
}

export function Checkbox(props: {
  label: JSX.Element;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label class="checkbox">
      <input
        type="checkbox"
        aria-label={typeof props.label === 'string' ? props.label : undefined}
        checked={props.checked}
        disabled={props.disabled}
        onChange={e => props.onChange(e.currentTarget.checked)}
      />
      <span>{props.label}</span>
    </label>
  );
}

/** A range slider that shows its value and reports the final value on release. */
export function RangeField(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  hint?: string;
  disabled?: boolean;
  /** Called while dragging; defaults to nothing so only `onChange` commits. */
  onInput?: (value: number) => void;
  onChange: (value: number) => void;
}) {
  let output!: HTMLOutputElement;
  return (
    <label class="field range-field">
      <span class="field-label">
        {props.label}
        <output ref={output}>
          {props.value}
          {props.unit ?? ''}
        </output>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        disabled={props.disabled}
        aria-label={props.label}
        onInput={e => {
          output.textContent = e.currentTarget.value + (props.unit ?? '');
          props.onInput?.(Number(e.currentTarget.value));
        }}
        onChange={e => props.onChange(Number(e.currentTarget.value))}
      />
      <Show when={props.hint}>
        <small class="hint">{props.hint}</small>
      </Show>
    </label>
  );
}

/** A number input that commits on change and rejects non-finite values. */
export function NumberField(props: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <Field label={props.label}>
      <input
        type="number"
        value={props.value}
        min={props.min}
        max={props.max}
        disabled={props.disabled}
        onKeyDown={fieldKeys(() => props.value)}
        onChange={e => {
          const raw = e.currentTarget.value,
            n = Number(raw);
          if (raw === '' || !Number.isFinite(n)) {
            e.currentTarget.value = String(props.value);
            return;
          }
          props.onChange(n);
        }}
      />
    </Field>
  );
}

export function Kbd(props: { children: JSX.Element }) {
  return <kbd>{props.children}</kbd>;
}

/** A one-line text input that commits on change, as the Inspector's fields do. */
export function TextField(props: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  ref?: (el: HTMLInputElement) => void;
  /** Runs after Enter saves the field, to hand the keys on. */
  onEnter?: () => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  return (
    <Field label={props.label}>
      <input
        ref={props.ref}
        value={props.value}
        onChange={e => props.onCommit(e.currentTarget.value)}
        onKeyDown={e => {
          fieldKeys(() => props.value)(e);
          if (e.key !== 'Enter' || !props.onEnter) return;
          // Leaving the field saves it, as Enter does; then the keys go on.
          e.currentTarget.blur();
          props.onEnter();
        }}
        disabled={props.disabled}
        placeholder={props.placeholder}
      />
    </Field>
  );
}
