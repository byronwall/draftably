import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectSource } from '../src/import/detect';

describe('diagram import detection', () => {
  it('#1007: reads every example as draftably source, by name or as pasted text, and a list as not', () => {
    const files = globSync('examples/**/*.draft');
    expect(files.length).toBeGreaterThan(50);
    const missed = files.filter(file => {
      const text = readFileSync(file, 'utf8').trim();
      return [detectSource(text), detectSource(text, { filename: file })].some(
        d => d.status !== 'detected' || d.format !== 'native',
      );
    });
    expect(missed).toEqual([]);
    for (const list of ['Plan\n  Build\n  Ship', 'page one\npage two', 'deck the halls\nsing'])
      expect(detectSource(list).status).toBe('unknown');
  });

  it('uses the explicit format, then file extension, then a confident signature', () => {
    expect(detectSource('a -> b').status).toBe('unknown');
    expect(detectSource('flowchart LR\nA-->B', { filename: 'x.dot' })).toMatchObject({
      format: 'dot',
      via: 'extension',
    });
    expect(detectSource('x', { filename: 'x.dot', format: 'd2' })).toMatchObject({
      format: 'd2',
      via: 'explicit',
    });
    expect(detectSource('graph LR\nA{Decision} --> B')).toMatchObject({
      format: 'mermaid',
      via: 'signature',
    });
    expect(detectSource('strict digraph G { a -> b }')).toMatchObject({
      format: 'dot',
      via: 'signature',
    });
    expect(detectSource('prose', { filename: 'x.constructor' }).status).toBe('unknown');
  });

  it('extracts a single closed diagram fence and asks for a choice when there are several', () => {
    const fence = '`'.repeat(3);
    const text = `# Notes\n${fence}mermaid\nflowchart LR\nA-->B\n${fence}\n`;
    expect(detectSource(text)).toMatchObject({
      format: 'mermaid',
      source: 'flowchart LR\nA-->B',
      startLine: 3,
    });
    expect(detectSource(text + '~~~dot\ndigraph {a->b}\n~~~').status).toBe('choose-fence');
    expect(detectSource(fence + 'd2\na -> b').status).toBe('unknown');
  });

  it('reads a bare flowchart or graph header as Mermaid, and graph { as DOT', () => {
    expect(detectSource('flowchart\n  A-->B')).toMatchObject({ format: 'mermaid' });
    expect(detectSource('graph\n  A-->B')).toMatchObject({ format: 'mermaid' });
    expect(detectSource('graph {\n  a -- b\n}')).toMatchObject({ format: 'dot' });
  });
});
