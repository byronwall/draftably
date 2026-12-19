// The sync machine's transitions, one row each: from a state, an event and the local text, the
// next state and what the file session must do.
import { expect, it } from 'vitest';
import { step, syncAt, type Effect, type Sync, type SyncEvent } from '../src/state/session/sync';

const A = { source: 'A', revision: 'a1' },
  B = { source: 'B', revision: 'b1' },
  C = { source: 'C', revision: 'c1' };
const at = (over: Partial<Sync> = {}): Sync => ({ ...syncAt(A), ...over });

const rows: [string, Sync, SyncEvent, string, Partial<Sync>, Effect[]][] = [
  [
    'an edit sends the local text',
    at(),
    { type: 'edit' },
    'A2',
    { save: 'saving' },
    [{ do: 'put', source: 'A2', base: 'a1' }],
  ],
  [
    'an edit during a save waits for it',
    at({ save: 'saving' }),
    { type: 'edit' },
    'A3',
    {
      save: 'saving',
      again: true,
    },
    [],
  ],
  [
    'a retry after a failed save sends again',
    at({ save: 'failed' }),
    { type: 'edit' },
    'A2',
    {
      save: 'saving',
    },
    [{ do: 'put', source: 'A2', base: 'a1' }],
  ],
  [
    'a landed save is done',
    at({ save: 'saving' }),
    { type: 'saved', sent: 'A2', revision: 'a2' },
    'A2',
    {
      save: 'idle',
      disk: { source: 'A2', revision: 'a2' },
    },
    [{ do: 'done' }],
  ],
  [
    'a landed save sends the edit made meanwhile',
    at({ save: 'saving', again: true }),
    {
      type: 'saved',
      sent: 'A2',
      revision: 'a2',
    },
    'A3',
    { save: 'saving', again: false, disk: { source: 'A2', revision: 'a2' } },
    [{ do: 'put', source: 'A3', base: 'a2' }],
  ],
  [
    'a report heard during a save applies after it lands',
    at({ save: 'saving', waiting: B }),
    {
      type: 'saved',
      sent: 'A2',
      revision: 'a2',
    },
    'A2',
    { save: 'idle', disk: B, waiting: null },
    [{ do: 'done' }, { do: 'take', disk: B, announce: true }],
  ],
  [
    'a 409 holds the local text against the file it read',
    at({ save: 'saving', again: true }),
    {
      type: 'refused',
      disk: B,
    },
    'A2',
    { save: 'idle', again: false, held: 'A2', disk: B },
    [{ do: 'hold', disk: B }],
  ],
  [
    'a 409 that disagrees with a report heard meanwhile reads again',
    at({ save: 'saving', waiting: C }),
    {
      type: 'refused',
      disk: B,
    },
    'A2',
    { held: 'A2', disk: B, waiting: null },
    [{ do: 'hold', disk: B }, { do: 'doubt' }],
  ],
  [
    'a failed save is pending',
    at({ save: 'saving' }),
    { type: 'failed' },
    'A2',
    { save: 'failed' },
    [],
  ],
  [
    'a report heard during a failed save holds the edit',
    at({ save: 'saving', waiting: B }),
    {
      type: 'failed',
    },
    'A2',
    { save: 'idle', held: 'A2', disk: B },
    [{ do: 'hold', disk: B }],
  ],
  [
    'a change on disk with nothing unsaved is shown',
    at(),
    { type: 'report', disk: B },
    'A',
    {
      disk: B,
    },
    [{ do: 'take', disk: B, announce: true }],
  ],
  [
    'a report of the revision the save started from is not kept for later',
    at({ save: 'saving' }),
    { type: 'report', disk: A },
    'A2',
    { waiting: null },
    [],
  ],
  [
    'opening a file during a save keeps that save in flight',
    at({ save: 'saving' }),
    { type: 'open', disk: B },
    'A',
    { save: 'saving', disk: B },
    [{ do: 'take', disk: B, announce: false }],
  ],
  ['a report of the same revision does nothing', at(), { type: 'report', disk: A }, 'A', {}, []],
  [
    'a change on disk over a failed save holds the edit',
    at({ save: 'failed' }),
    {
      type: 'report',
      disk: B,
    },
    'A2',
    { save: 'idle', held: 'A2', disk: B },
    [{ do: 'hold', disk: B }],
  ],
  [
    'a change on disk during a save waits',
    at({ save: 'saving' }),
    { type: 'report', disk: B },
    'A2',
    {
      waiting: B,
    },
    [],
  ],
  [
    'a second change on disk keeps a conflict a conflict',
    at({ held: 'A2' }),
    {
      type: 'report',
      disk: B,
    },
    'A',
    { held: 'A2', disk: B },
    [{ do: 'take', disk: B, announce: true }],
  ],
  ['Keep file drops the held edit', at({ held: 'A2' }), { type: 'keep' }, 'A', { held: null }, []],
  [
    'Save my edit sends the held text',
    at({ held: 'A2' }),
    { type: 'mine' },
    'A2',
    {
      held: null,
      save: 'saving',
    },
    [{ do: 'put', source: 'A2', base: 'a1' }],
  ],
  ['a Source draft is held', at(), { type: 'hold', text: 'A9' }, 'A', { held: 'A9' }, []],
  [
    'a host stores the text',
    at(),
    { type: 'kept' },
    'A2',
    { disk: { source: 'A2', revision: 'a1' } },
    [],
  ],
  [
    'leaving drops what belongs to the file',
    at({ held: 'A2', save: 'failed', waiting: B }),
    {
      type: 'leave',
    },
    'A',
    { held: null, save: 'idle', waiting: null },
    [],
  ],
  [
    'leaving during a save keeps it in flight',
    at({ save: 'saving', again: true }),
    { type: 'leave' },
    'A',
    {
      save: 'saving',
      again: false,
    },
    [],
  ],
  [
    'opening a file shows it',
    at({ held: 'A2' }),
    { type: 'open', disk: B },
    'A',
    {
      held: null,
      disk: B,
      save: 'idle',
    },
    [{ do: 'take', disk: B, announce: false }],
  ],
  [
    "the last file's save answers after another opened",
    at({ save: 'saving' }),
    {
      type: 'orphaned',
    },
    'B',
    { save: 'idle' },
    [],
  ],
  [
    'an edit in the new file waited for that answer',
    at({ save: 'saving', again: true }),
    {
      type: 'orphaned',
    },
    'B2',
    { save: 'saving', again: false },
    [{ do: 'put', source: 'B2', base: 'a1' }],
  ],
];

it.each(rows)('%s', (_name, from, event, local, next, effects) => {
  const out = step(from, event, local);
  expect(out.next).toMatchObject(next);
  expect(out.effects).toEqual(effects);
});
