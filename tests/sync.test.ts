// The sync machine's transitions, one row each: from a state, an event and the local text, the
// next state and what the file session must do.
import { expect, it } from 'vitest';
import { step, syncAt, type Effect, type Sync, type SyncEvent } from '../src/state/session/sync';

// `seq` is the server's order: Old, then A, then B, then a save's answer at 4, then C.
const Old = { source: 'O', revision: 'o1', seq: 1 },
  A = { source: 'A', revision: 'a1', seq: 2 },
  B = { source: 'B', revision: 'b1', seq: 3 },
  C = { source: 'C', revision: 'c1', seq: 5 };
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
    { type: 'saved', sent: 'A2', revision: 'a2', seq: 4 },
    'A2',
    {
      save: 'idle',
      disk: { source: 'A2', revision: 'a2', seq: 4 },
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
      seq: 4,
    },
    'A3',
    { save: 'saving', again: false, disk: { source: 'A2', revision: 'a2', seq: 4 } },
    [{ do: 'put', source: 'A3', base: 'a2' }],
  ],
  [
    'a report heard during a save applies after it lands',
    at({ save: 'saving', waiting: C }),
    {
      type: 'saved',
      sent: 'A2',
      revision: 'a2',
      seq: 4,
    },
    'A2',
    { save: 'idle', disk: C, waiting: null },
    [{ do: 'done' }, { do: 'take', disk: C, announce: true }],
  ],
  [
    "a report older than the save's answer is dropped (#1022)",
    at({ save: 'saving', waiting: B }),
    { type: 'saved', sent: 'A2', revision: 'a2', seq: 4 },
    'A2',
    { save: 'idle', disk: { source: 'A2', revision: 'a2', seq: 4 }, waiting: null },
    [{ do: 'done' }],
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
    'a 409 older than a report heard meanwhile holds against the report',
    at({ save: 'saving', waiting: C }),
    {
      type: 'refused',
      disk: B,
    },
    'A2',
    { held: 'A2', disk: C, waiting: null },
    [{ do: 'hold', disk: C }],
  ],
  [
    'a 409 newer than a report heard meanwhile holds against the 409',
    at({ save: 'saving', waiting: B }),
    { type: 'refused', disk: C },
    'A2',
    { held: 'A2', disk: C, waiting: null },
    [{ do: 'hold', disk: C }],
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
    'a file changed back to the revision the save started from is kept for later (#1022)',
    at({ save: 'saving', waiting: B }),
    { type: 'report', disk: { ...A, seq: 6 } },
    'A2',
    { waiting: { ...A, seq: 6 } },
    [],
  ],
  [
    'a report older than one kept during the save is dropped',
    at({ save: 'saving', waiting: C }),
    { type: 'report', disk: B },
    'A2',
    { waiting: C },
    [],
  ],
  [
    'a report older than the version shown is dropped (#1037)',
    at(),
    { type: 'report', disk: Old },
    'A',
    { disk: A },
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
  [
    'a later report of the same revision shows nothing',
    at(),
    { type: 'report', disk: { ...A, seq: 7 } },
    'A',
    { disk: { ...A, seq: 7 } },
    [],
  ],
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
    { disk: { source: 'A2', revision: 'a1', seq: 2 } },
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
    'a restarted server is heard even when its clock count is lower',
    at({ disk: { ...A, boot: 'run1' } }),
    { type: 'report', disk: { ...B, seq: 1, boot: 'run2' } },
    'A',
    { disk: { ...B, seq: 1, boot: 'run2' } },
    [{ do: 'take', disk: { ...B, seq: 1, boot: 'run2' }, announce: true }],
  ],
  [
    'an older report of the same server run is still dropped',
    at({ disk: { ...B, boot: 'run1' } }),
    { type: 'report', disk: { ...A, boot: 'run1' } },
    'B',
    {},
    [],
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
