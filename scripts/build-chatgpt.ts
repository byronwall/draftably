import { build } from 'vite';
import solid from 'vite-plugin-solid';
import { mkdirSync, writeFileSync } from 'node:fs';

const output = await build({
  configFile: false,
  plugins: [solid()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    target: 'es2022',
    write: false,
    lib: { entry: 'integrations/chatgpt/viewer.tsx', formats: ['iife'], name: 'Draftably' },
  },
});
const chunks = (Array.isArray(output) ? output : [output]).flatMap(o => o.output);
const script = chunks[0];
if (chunks.length !== 1 || script.type !== 'chunk' || /<\/script/i.test(script.code))
  throw Error('Expected a single inline viewer script');
mkdirSync('packages/service/dist', { recursive: true });
writeFileSync(
  'packages/service/dist/diagram.html',
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Draftably</title><body style="margin:0"><script>${script.code}</script></body></html>`,
);
