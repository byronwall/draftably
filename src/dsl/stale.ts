import type { Scene } from './compile';

/**
 * Whether the layout ignored a soft position line: a `stay` the arrangement outgrew, or a line
 * whose `when=` names the other direction.
 */
export function ignoredPositions(scene: Scene) {
  const of = (code: string) =>
      new Set(scene.diagnostics.flatMap(d => (d.code === code ? d.ids : []))),
    outgrown = of('stale-stay'),
    turned = of('turned-stay');
  return (command: string, id: string, tagged: boolean) =>
    (tagged && turned.has(id)) || (command === 'stay' && outgrown.has(id));
}

/**
 * The source lines of refinements that no longer hold: ones that gave way past the warning, and
 * ones the layout ignored. `format --drop-stale` and the Editor's layout notes remove them.
 */
export function staleLines(scene: Scene): Set<number> {
  const ignored = ignoredPositions(scene);
  return new Set([
    ...scene.diagnostics.flatMap(d =>
      d.code === 'relaxed' && d.level === 'warning' && d.line ? [d.line] : [],
    ),
    ...scene.model.hints
      .filter(h => 'id' in h && ignored(h.type, h.id, 'when' in h && !!h.when))
      .map(h => h.line),
  ]);
}
