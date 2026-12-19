import { describe, expect, it } from 'vitest';
import { renderSvg } from '../src/cli/svg';
import { checkSource } from '../src/dsl/compile';
import { projectScene } from '../src/dsl/project';
import { esc } from '../src/model/xml';

describe('XML text', () => {
  it('drops characters XML 1.0 forbids and escapes the rest', () => {
    expect(esc('a\u001b[0m\bb\uD800c&"<')).toBe('a[0mbc&amp;&quot;&lt;');
    expect(esc('tab\tnl\n😀')).toBe('tab\tnl\n😀');
  });

  it('writes a code body with ESC and backspace as an SVG with no forbidden character', () => {
    const src = 'diagram "t"\nnode c "c" shape=code <<X\n  \u001b[31mred\u001b[0m\n  a\bb\nX\n';
    const svg = renderSvg(projectScene(checkSource(src)));
    // eslint-disable-next-line no-control-regex
    expect(svg).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
    expect(svg).toContain('red');
  });
});
