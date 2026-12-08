# Audit: origin/main (d6cc9a1c12) → working tree

| Set | Renders | Mean DI base | Mean DI head | Δ | Weighted base | Weighted head | Δw | Errors base/head |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| corpus | 45 | 7.6 | 7.6 | 0 | 5.8 | 5.8 | 0 | 0/0 |
| heldout | 31 | 6.8 | 6.8 | 0 | 5.0 | 5.0 | 0 | 0/0 |
| examples | 40 | 8.4 | 8.4 | 0 | 6.0 | 6.0 | 0 | 0/0 |
| issues | 26 | 7.2 | 6.5 | -0.7 | 7.1 | 6.8 | -0.3 | 0/0 |
| population | 118 | 4.3 | 4.3 | 0 | 4.3 | 4.3 | 0 | 0/0 |
| options | 171 | 8.3 | 8.3 | 0 | 7.7 | 7.7 | 0 | 0/0 |

## corpus

No change.

## heldout

No change.

## examples

| Issue | Base | Head | Δ |
| --- | --- | --- | --- |
| off-axis-port | 11 | 10 | -1 |

| Render | DI base | DI head | Δ |
| --- | --- | --- | --- |
| support-lanes v0.draft | 31.7 | 30.8 | -0.9 |

## issues

| Issue | Base | Head | Δ |
| --- | --- | --- | --- |
| back-edge | 2 | 6 | +4 |
| sparse-group | 4 | 2 | -2 |
| edge-hugs-node | 18 | 17 | -1 |
| off-center-gap | 2 | 3 | +1 |
| uneven-padding | 6 | 5 | -1 |
| long-edge | 10 | 9 | -1 |
| edge-in-slot | 2 | 3 | +1 |
| padding-varies | 5 | 4 | -1 |
| jog | 2 | 1 | -1 |
| crossing | 8 | 7 | -1 |
| node-overlap | 3 | 2 | -1 |
| wide-aspect | 1 | 0 | -1 |

| Render | DI base | DI head | Δ |
| --- | --- | --- | --- |
| swimlane-skip v0.draft | 28 | 12 | -16 |
| swimlane-handoffs v0.draft | 14 | 12 | -2 |

## population

| Issue | Base | Head | Δ |
| --- | --- | --- | --- |
| back-edge | 27 | 28 | +1 |

| Render | DI base | DI head | Δ |
| --- | --- | --- | --- |
| diagram-studio-93210a8d05 v0.draft | 2 | 2.5 | +0.5 |

## options

| Issue | Base | Head | Δ |
| --- | --- | --- | --- |
| off-axis-port | 6 | 5 | -1 |

| Render | DI base | DI head | Δ |
| --- | --- | --- | --- |
| support-lanes v0.draft | 31.7 | 30.8 | -0.9 |

## Gate

| Rule | Result | Evidence |
| --- | --- | --- |
| Hard defects: no new instance | PASS | – |
| Edges clear node borders | PASS | 431 renders checked |
| Option probes compile | PASS | 171 |
| Weighted mean DI (pooled sets) rises ≤ 0.05 | PASS | 4.70 → 4.70 (0) |
| Weighted mean DI: population rises ≤ 0.05 | PASS | 4.29 → 4.29 (0) |
| Weighted mean DI: corpus rises ≤ 0.05 | PASS | 5.82 → 5.82 (0) |
| Weighted mean DI: heldout rises ≤ 0.05 | PASS | 4.99 → 4.99 (0) |
| Weighted mean DI: examples rises ≤ 0.05 | PASS | 6.00 → 5.99 (0) |
| Mean DI: issues falls | PASS | 7.24 → 6.55 (-0.69) |
| Each issue kind, weighted (pooled sets), rises ≤ max(1, 5%) | PASS | – |
| Each render worsens ≤ its bucket limit (0.5–4 DI) | PASS | – |

### Top 5 better by weighted impact

| Render | DI base | DI head | Δ | Weighted Δ |
| --- | --- | --- | --- | --- |
| issues/swimlane-skip v0.draft | 28 | 12 | -16 | -6.93 |
| options/support-lanes v0.draft | 31.7 | 30.8 | -0.9 | -1.25 |
| issues/swimlane-handoffs v0.draft | 14 | 12 | -2 | -0.87 |
| examples/support-lanes v0.draft | 31.7 | 30.8 | -0.9 | -0.86 |

### Top 5 worse by weighted impact

| Render | DI base | DI head | Δ | Weighted Δ |
| --- | --- | --- | --- | --- |
| population/diagram-studio-93210a8d05 v0.draft | 2 | 2.5 | +0.5 | +0.96 |

Gate: PASS.
