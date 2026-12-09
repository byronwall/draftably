/** SHA-256 prefix of `font-metrics.json` and the four diagram WOFF2 files, in face order. */
export const fontMetricsVersion = '5a92f575520a';

/**
 * SHA-256 prefix of `prose-font-metrics.json` and the slide prose WOFF2 files, in face order. The
 * prose faces have their own table and stamp, so adding them leaves diagram exports unchanged.
 */
export const proseFontVersion = '0c3de05864cb';

/** The faces only slide prose uses; their metrics live in `prose-font-metrics.json`. */
export const PROSE_FACES = ['sans-400', 'sans-700', 'sans-400-italic'] as const;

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
    family: `Draft Inter ${proseFontVersion}`,
    weight: 400,
    file: 'inter-latin-400-normal.woff2',
  },
  'sans-700': {
    family: `Draft Inter ${proseFontVersion}`,
    weight: 700,
    file: 'inter-latin-700-normal.woff2',
  },
  'sans-400-italic': {
    family: `Draft Inter ${proseFontVersion}`,
    weight: 400,
    style: 'italic',
    file: 'inter-latin-400-italic.woff2',
  },
};
