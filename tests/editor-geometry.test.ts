// @vitest-environment jsdom
// The editor's geometry is lazy and shares one revision with its updates.
import { expect, it, vi } from 'vitest';

const placed = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../src/runtime/geometry', async importOriginal => {
  const real = await importOriginal<typeof import('../src/runtime/geometry')>();
  return {
    ...real,
    placedItems: (...args: Parameters<typeof real.placedItems>) => {
      placed.calls++;
      return real.placedItems(...args);
    },
  };
});
globalThis.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
} as never;
const { mountEditor } = await import('../src/editor/mount');
const { compile } = await import('../src/dsl/compile');

const source = (width: number) =>
  `node a "A"\nnode b "B"\nedge e a -> b\nsize a width=${width} height=60\n`;

it('builds geometry only when read, once per revision, and an update names that revision', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const editor = mountEditor(host, { source: source(120) });
  const first = await editor.ready;
  // Drawing changes with no reader build nothing.
  for (const width of [140, 160, 180]) await editor.update(source(width));
  expect(placed.calls).toBe(0);

  const result = await editor.update(source(200));
  const g = editor.geometry()!;
  expect(g.nodes.a.width).toBe(200);
  expect(g.revision).toBe(result.revision);
  expect(result.revision).toBeGreaterThan(first.revision);
  expect(editor.geometry()).toBe(g);
  expect(placed.calls).toBe(1);
  editor.destroy();
});

// Issue #833, as found. A Solid store skips a key named `prototype`, so the editor drew this box at
// 0,0 and Tidy failed, while the CLI drew it in its group. The file is now an error in both.
const board = `diagram "Eszy ci Dpyopum · zgd pamn tyyaw oix zhsdk aaaura (#1234 Mvgn xa Qhyoprh lhvhyo)" version=1
subtitle "Janru dfuxjd xk xwq nqvg jjspq msb p hxzmn vflr wyvx lco vqdy"

group capturing "Fqmlpxapb"
node intake "/jwtssm\\nuff qhayg rrhm: qlslo, ivrt, xamzx" color=blue in=capturing
node struggling "/qzeqyrgnbp-lsrgqnp\\nl nlar rtztkotazh, ufrs fczrzibv" color=slate in=capturing
node switch "/ccaoay-yihidztfl\\njcf fiqf viuwjowkp, pdaj" color=blue shade=200 in=capturing
node issues "/mknzgi-dixqg, /tnaham-ebxfo\\nwqv nrhu zwqo" color=slate in=capturing

group shaping "Hquamvs"
node createproj "/zkvunb-xjegbjc\\nc jjxfn siearbs g sofyw tqbm" color=blue in=shaping
node updateproj "/gldgsv-nsgpdvm\\njqpak tmj afgk zsz: ekngi, vdmrlvrp, yrhcx" color=blue shade=200 in=shaping

group prototyping "Bceffrgiykt"
node prototype "/qilkkdjht\\ny wpesr ydkb ncmz ee k dtszmcsr hsc" color=blue in=prototyping

group betting "Iljsrdo"
node bet "/idz\\nbjatvac ndzbg hzsnf dof vhf xdnmz" color=blue in=betting
node mapreview "/rjr-iwpkdg\\nukbaazj xtkomkm cc kto dig" color=blue shade=200 in=betting
node triage "/ztyrwp\\nvlifr gjg hlci-cyoc usukhmj bk Fkzs" color=slate in=betting

group building "Jhkdrtsz"
node handoff "/tchhazh\\nmci rcx cauajy zlpp edqyzk, cqvffye ek jdwq" color=blue in=building

group proving "Tjegerx byk tzvrxwgfj"
node proveit "/nrfbw-vh, /iycvoznri\\nroroa mk fipa z unsa, bwls ese eiimsm" color=slate in=proving

group releasing "Ftchpaf qkq uovuxhhkp"
node release "/vphwnkr\\ntxuiuhb CY, Qulfq yzgj jwj rlfw wxotcd, tqsm feingsx" color=blue in=releasing

group learning "Yzbpvmwu"
node close "/lmqfr-xbqcziu\\ndixc eytvvwc, ohmznmf koet pgdn trndv" color=blue in=learning

edge e1 intake -> createproj "jih mxragqo"
edge e1b intake -> issues "saaut hig fjerg"
edge e1c struggling -> intake "i jsyi'v ozzfr"
edge e2 createproj -> updateproj
edge e3 updateproj -> prototype "lpndy gsmgjzdza ds xarjv yx"
edge e4 updateproj -> bet "uecqls"
edge e4b prototype -> bet "zjnqvlyq"
edge e5 bet -> handoff "kad owo"
edge e6 handoff -> proveit
edge e7 proveit -> release "ljrmkz"
edge e8 release -> close "xvspdum"
edge e9 close -> intake "mgraiu' txxxqgo tqnx wjwf ot" kind=async

legend blue "Vqgl qavms, nmk ts xwxc PX"
legend blue "Huujua nxueu, ymz if ycyt AL" shade=200
legend slate "Izwn vrjeo ipfoqbi qd xsn clcv"
legend line dashed "Oaf qwfw cmuw it jgqghkicc"

layout root engine=compound-flow direction=right fit=slide
routing crossing-penalty=900
`;

it('rejects an ID that the editor cannot store, as the CLI does', async () => {
  const reserved = /^Line 15: prototype is reserved and can't be an ID/;
  await expect(compile(board)).rejects.toThrow(reserved);
  const host = document.createElement('div');
  document.body.append(host);
  const editor = mountEditor(host, { source: board });
  const result = await editor.ready;
  expect(result.status).toBe('error');
  const [error] = result.status === 'error' ? result.error.diagnostics : [];
  expect(`Line ${error?.location?.line}: ${error?.message}`).toMatch(reserved);
  editor.destroy();
});
