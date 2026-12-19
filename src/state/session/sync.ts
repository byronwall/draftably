/**
 * What the editor holds against what the disk holds, for the open file: one value and one step
 * function, so the save loop, the 409, the event stream and the reads all agree on it.
 *
 * `step` is pure. It returns the next state and the effects the file session must run: send a
 * save, show a disk version, hold the unsaved edit against one, or say the save is done.
 *
 * The file server stamps every report of the file (an event, a read, a save's answer, a 409) with
 * a `seq` that rises with each change it makes or sees. Revision ids carry no order, a file can
 * return to an old one, and replies arrive in any order, so the rule is: **a report applies only
 * when its `seq` is newer than the disk version already applied.**
 */

/** A version of the file on disk, and the server's `seq` when it reported it. */
export interface Disk {
  source: string;
  revision: string;
  seq: number;
  /** The server run that counted `seq`. */
  boot?: string;
}

/** A server's `seq` and the run that counted it. */
type Stamp = { seq: number; boot?: string };

/**
 * True when `a` was reported after `b`. A `seq` only orders reports of one server run: a restarted
 * server starts its count at the clock, which can be behind the last run's, so a new run is newer.
 */
export function newer(a: Stamp, b: Stamp) {
  // Written as not-older, as the checks before it were: a report with no `seq` applies.
  return a.boot !== b.boot || !(a.seq <= b.seq);
}

export type SaveState = 'idle' | 'saving' | 'failed';

export interface Sync {
  /** Where the last save of the open file stands. */
  save: SaveState;
  /** An edit was kept while a save was in flight: send the text again when it answers. */
  again: boolean;
  /** The last version confirmed on disk. */
  disk: Disk;
  /** The newest disk report heard while a save was in flight, applied once it answers. */
  waiting: Disk | null;
  /** An edit that could not be saved because the file changed first: the conflict's proposal. */
  held: string | null;
}

export type SyncEvent =
  /** A file or example opened with this version. */
  | { type: 'open'; disk: Disk }
  /** The open file is left: nothing of it carries on. */
  | { type: 'leave' }
  /** An edit was kept: send the local text. */
  | { type: 'edit' }
  /** A host stored the local text: it is what the "disk" holds now. */
  | { type: 'kept' }
  /** The save of `sent` landed as `revision`. */
  | { type: 'saved'; sent: string; revision: string; seq: number; boot?: string }
  /** The save met a newer file: a 409 with the file as the server read it. */
  | { type: 'refused'; disk: Disk }
  /** The save failed for another reason. */
  | { type: 'failed' }
  /** A save of the file that was left answered: it says nothing about the open one. */
  | { type: 'orphaned' }
  /** The disk holds this version: an event or a read. */
  | { type: 'report'; disk: Disk }
  /** A Source draft typed against an older version is held, against the version shown. */
  | { type: 'hold'; text: string }
  /** Keep file: drop the held edit. */
  | { type: 'keep' }
  /** Save my edit: the held edit is the local text now; send it. */
  | { type: 'mine' };

export type Effect =
  /** Send `source`, based on `base`. */
  | { do: 'put'; source: string; base: string }
  /** Show this disk version as the local text. `announce` says it changed on disk. */
  | { do: 'take'; disk: Disk; announce: boolean }
  /** Show this disk version; the local text is held as the proposal. */
  | { do: 'hold'; disk: Disk }
  /** The save landed with nothing more to send. */
  | { do: 'done' };

export const syncAt = (disk: Disk): Sync => ({
  save: 'idle',
  again: false,
  disk,
  waiting: null,
  held: null,
});

type Step = { next: Sync; effects: Effect[] };

/** A report while no save is in flight. */
function settle(s: Sync, r: Disk, local: string): Step {
  if (!newer(r, s.disk)) return { next: s, effects: [] };
  // The same file, reported later: nothing to show.
  if (r.revision === s.disk.revision) return { next: { ...s, disk: r }, effects: [] };
  const save = s.save === 'saving' ? s.save : 'idle';
  // An unsaved edit (a failed save) is kept aside; the newer file is shown.
  if (local !== s.disk.source)
    return { next: { ...s, save, disk: r, held: local }, effects: [{ do: 'hold', disk: r }] };
  return { next: { ...s, save, disk: r }, effects: [{ do: 'take', disk: r, announce: true }] };
}

/** Apply the report kept during the save, now that it answered. */
function flush(s: Sync, local: string, effects: Effect[] = []): Step {
  const waiting = s.waiting;
  if (!waiting) return { next: s, effects };
  const after = settle({ ...s, waiting: null }, waiting, local);
  return { next: after.next, effects: [...effects, ...after.effects] };
}

function send(s: Sync, local: string): Step {
  if (s.save === 'saving') return { next: { ...s, again: true }, effects: [] };
  return {
    next: { ...s, save: 'saving', again: false },
    effects: [{ do: 'put', source: local, base: s.disk.revision }],
  };
}

/** The next state after `event`, with what to do. `local` is the text the editor shows now. */
export function step(s: Sync, event: SyncEvent, local: string): Step {
  switch (event.type) {
    case 'open':
      // A save of the last file may still be in flight; its answer is `orphaned`.
      return {
        next: { ...syncAt(event.disk), save: s.save === 'saving' ? 'saving' : 'idle' },
        effects: [{ do: 'take', disk: event.disk, announce: false }],
      };
    case 'leave':
      return {
        next: {
          ...s,
          save: s.save === 'saving' ? 'saving' : 'idle',
          again: false,
          waiting: null,
          held: null,
        },
        effects: [],
      };
    case 'edit':
      return send(s, local);
    case 'kept':
      return { next: { ...s, save: 'idle', disk: { ...s.disk, source: local } }, effects: [] };
    case 'saved': {
      const disk = {
        source: event.sent,
        revision: event.revision,
        seq: event.seq,
        boot: event.boot,
      };
      if (s.again)
        return {
          next: { ...s, disk, again: false },
          effects: [{ do: 'put', source: local, base: disk.revision }],
        };
      return flush({ ...s, disk, save: 'idle' }, local, [{ do: 'done' }]);
    }
    case 'refused': {
      // The edit is held against the newest version the server reported: the 409's, or one
      // heard during the save.
      const disk = s.waiting && newer(s.waiting, event.disk) ? s.waiting : event.disk;
      return {
        next: { ...s, save: 'idle', again: false, disk, waiting: null, held: local },
        effects: [{ do: 'hold', disk }],
      };
    }
    case 'failed':
      return flush({ ...s, save: 'failed', again: false }, local);
    case 'orphaned':
      if (s.again) return send({ ...s, save: 'idle' }, local);
      return flush({ ...s, save: 'idle' }, local);
    case 'report':
      if (s.save !== 'saving') return settle(s, event.disk, local);
      // Kept for when the save answers, even when it names the revision the save started from:
      // the file can change and change back while the save is in flight.
      if (!newer(event.disk, s.waiting ?? s.disk)) return { next: s, effects: [] };
      return { next: { ...s, waiting: event.disk }, effects: [] };
    case 'hold':
      return { next: { ...s, held: event.text }, effects: [] };
    case 'keep':
      return { next: { ...s, held: null }, effects: [] };
    case 'mine':
      return send({ ...s, held: null }, local);
  }
}
