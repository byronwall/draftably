import type { Scene } from './compile';

/**
 * The source lines of refinements that no longer hold: ones that gave way past the warning, and
 * stays the arrangement outgrew. `format --drop-stale` and the Editor's layout notes remove them.
 */
export function staleLines(scene: Scene): Set<number> {
  const stays = scene.model.hints.filter(h => h.type === 'stay');
  return new Set(
    scene.diagnostics.flatMap(d =>
      d.code === 'relaxed' && d.level === 'warning' && d.line
        ? [d.line]
        : d.code === 'stale-stay'
          ? stays.filter(h => d.ids.includes(h.id)).map(h => h.line)
          : [],
    ),
  );
}
