/** SHA-256 prefix of the metric table and its WOFF2 files, in declared face order. */
export const fontMetricsVersion = 'ddbde82c2d7c';

type Face = { family: string; weight: number; style?: 'italic'; file: string };
type Id =
  'sans-500' | 'sans-600' | 'serif-600' | 'mono-500' | 'sans-400' | 'sans-700' | 'sans-400-italic';

export const FACES: Record<Id, Face> = {
  'sans-500': {
    family: `Draft Inter ${fontMetricsVersion}`,
    weight: 500,
    file: 'inter-latin-500-normal.woff2',
  },
  'sans-600': {
    family: `Draft Inter ${fontMetricsVersion}`,
    weight: 600,
    file: 'inter-latin-600-normal.woff2',
  },
  'serif-600': {
    family: `Draft Source Serif ${fontMetricsVersion}`,
    weight: 600,
    file: 'source-serif-4-latin-600-normal.woff2',
  },
  'mono-500': {
    family: `Draft JetBrains Mono ${fontMetricsVersion}`,
    weight: 500,
    file: 'jetbrains-mono-latin-500-normal.woff2',
  },
  // Slide prose (`src/model/prose.ts`): body text, **bold** and *italic*.
  'sans-400': {
    family: `Draft Inter ${fontMetricsVersion}`,
    weight: 400,
    file: 'inter-latin-400-normal.woff2',
  },
  'sans-700': {
    family: `Draft Inter ${fontMetricsVersion}`,
    weight: 700,
    file: 'inter-latin-700-normal.woff2',
  },
  'sans-400-italic': {
    family: `Draft Inter ${fontMetricsVersion}`,
    weight: 400,
    style: 'italic',
    file: 'inter-latin-400-italic.woff2',
  },
};
