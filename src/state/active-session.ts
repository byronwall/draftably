/**
 * The diagram session the app shell acts on: the one the user last focused or pointed at. Menus,
 * shortcuts, commands, files and Compare address it rather than any one session.
 */
import { createSignal } from 'solid-js';
import type { DiagramSession } from './session';

const [active, setActive] = createSignal<DiagramSession | null>(null);

export function activeSession(): DiagramSession {
  const session = active();
  if (!session) throw Error('No diagram session is active.');
  return session;
}

export const hasActiveSession = () => active() !== null;

/**
 * Make `session` the target. Space is held on the keyboard, not in one diagram: the session that
 * stops being the target lets go of it, or its pan mode would outlast the key's release.
 */
export function setActiveSession(session: DiagramSession) {
  const last = active();
  if (last && last !== session) last.setSpaceHeld(false);
  setActive(() => session);
}

/** A destroyed session stops being the target of shortcuts and commands. */
export const releaseActiveSession = (session: DiagramSession) => {
  if (active() === session) setActive(null);
};
