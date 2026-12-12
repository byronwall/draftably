/**
 * `/account/reports`: the diagram reports for admins, by state and cause, and one report with its
 * drawing. Read-only; triage happens through the MCP tools. Everything a sender typed is escaped,
 * and the drawing is an `<img>`, so nothing in a reported source can run or navigate.
 */
import { keyAccount, sessionAccount, type AuthEnv } from './auth';
import type { Drawn } from '../../../src/model/report';
import { base64 } from '../../../src/model/image-file';
import { isDeck } from './draw';
import { ApiError } from './errors';
import { esc, page } from './html';
import { note } from './obs';
import {
  drawReport,
  getReport,
  isAdmin,
  listReports,
  reportsOn,
  STATES,
  type ReportEnv,
  type ReportRow,
  type State,
} from './reports';

const PAGE = 100;
const ROOT = '/account/reports';

const STATE: Record<State, string> = {
  new: 'New',
  grouped: 'Grouped',
  fixed: 'Fixed',
  wontfix: "Won't fix",
};
const LAYOUT: Record<ReportRow['layout'], string> = {
  same: 'Same as the original',
  changed: 'Changed when the text was hidden',
  original: 'Original text, which the sender chose to send',
};

const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

/** The list's URL for these filters. */
const listUrl = (q: { state?: string; cause?: string; page?: number }) => {
  const p = new URLSearchParams();
  if (q.state) p.set('state', q.state);
  if (q.cause) p.set('cause', q.cause);
  if (q.page && q.page > 1) p.set('page', String(q.page));
  return esc(p.size ? `${ROOT}?${p}` : ROOT);
};

const issueLink = (url: string | null) =>
  url ? `<a href="${esc(url)}">${esc(url.replace(/^https:\/\/(github\.com\/)?/, ''))}</a>` : '';

const frame = (title: string, body: string, status = 200) =>
  page(title, body, { status, current: 'account' });

const message = (title: string, text: string, status: number) =>
  frame(
    title,
    `<div class="col narrow"><h1>${esc(title)}</h1><p class="lead">${esc(text)}</p></div>`,
    status,
  );

async function listPage(env: ReportEnv, url: URL) {
  const state = STATES.find(s => s === url.searchParams.get('state'));
  const cause = url.searchParams.get('cause') ?? undefined;
  // Capped, so no `?page=` makes an offset D1 refuses.
  const at = Math.min(1e6, Math.max(1, Math.floor(Number(url.searchParams.get('page'))) || 1));
  const list = await listReports(env.DB, { state, cause, limit: PAGE, offset: (at - 1) * PAGE });
  const all = STATES.reduce((sum, s) => sum + list.counts[s], 0);
  const titles = new Map(list.causes.map(c => [c.id, c.title]));
  const filter = (label: string, count: number, s?: State) =>
    `<a class="button small${s === state && !cause ? ' primary' : ''}" href="${listUrl({ state: s })}"${s === state && !cause ? ' aria-current="page"' : ''}>${label} ${count}</a>`;

  const causes = list.causes.length
    ? `<table class="keys"><tr><th>Cause</th><th class="made">Issue</th><th>State</th><th>Reports</th></tr>${list.causes
        .map(
          c => `<tr><td><a class="label" href="${listUrl({ cause: c.id })}">${esc(c.title)}</a></td>
<td class="made">${issueLink(c.issue_url)}</td><td>${STATE[c.state]}</td><td>${c.reports}</td></tr>`,
        )
        .join('')}</table>`
    : '<p class="empty">No causes yet. Triage groups reports into them over MCP.</p>';

  const rows = list.reports.length
    ? `<table class="keys"><tr><th>Note</th><th class="made">Marks</th><th class="made">Version</th><th>State</th><th>Sent</th></tr>${list.reports
        .map(
          r =>
            `<tr><td><a class="label" href="${ROOT}/${r.id}">${esc(clip(r.note.trim(), 90)) || 'No note'}</a>${
              r.causes.length
                ? `<span class="sub">${r.causes.map(c => esc(titles.get(c) ?? c)).join(' · ')}</span>`
                : ''
            }</td><td class="made">${r.marks}</td><td class="made">${esc(r.version)}</td><td>${STATE[r.state]}</td><td class="nowrap">${when(r.created)}</td></tr>`,
        )
        .join('')}</table>`
    : '<p class="empty">No reports here.</p>';

  const first = (at - 1) * PAGE;
  const pager =
    list.total > PAGE
      ? `<div class="row pager">${at > 1 ? `<a class="button small" href="${listUrl({ state, cause, page: at - 1 })}">Newer</a>` : ''}
<span class="muted">${first + 1}–${first + list.reports.length} of ${list.total}</span>
${first + list.reports.length < list.total ? `<a class="button small" href="${listUrl({ state, cause, page: at + 1 })}">Older</a>` : ''}</div>`
      : '';

  return frame(
    'Reports',
    `<div class="page-head"><div><h1>Reports</h1>
<p class="lead">${all} diagram ${all === 1 ? 'report' : 'reports'}, ${list.counts.new} new.</p></div>
<a class="button small" href="/account">Account</a></div>
<nav class="row filters" aria-label="State">${filter('All', all)}${STATES.map(s => filter(STATE[s], list.counts[s], s)).join('')}</nav>
<section class="block"><h2>Causes</h2>${causes}</section>
<section class="block"><h2>${
      cause
        ? `Reports in ${esc(titles.get(cause) ?? cause)} · <a href="${ROOT}">show all</a>`
        : 'Reports'
    }</h2>${rows}${pager}</section>`,
  );
}

/** What the sender's drawing shows next to this draw. */
function sentDrawing(sent: Drawn | null, differs: string[] | null) {
  if (!sent) return '<span class="muted">Not sent</span>';
  const by = sent.by === 'editor' ? 'Editor' : 'CLI layout';
  if (!differs) return `${by} · not compared`;
  if (!differs.length) return `${by} · same as this draw`;
  const shown = differs.slice(0, 12).map(esc).join(', ');
  return `${by} · elsewhere (dashed blue): ${shown}${differs.length > 12 ? ` and ${differs.length - 12} more` : ''}`;
}

async function reportPage(env: ReportEnv, id: string) {
  const r = await getReport(env.DB, id);
  // A deck's page draws as the PNG, which has the CLI's fonts; its SVG embeds none.
  const png = isDeck(r.source),
    drawn = await drawReport(r, png ? 'png' : 'svg');
  const drawing =
    'image' in drawn
      ? `<div class="drawing"><img src="${png ? `data:image/png;base64,${base64(drawn.image as Uint8Array)}` : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawn.image as string)}`}" alt="The reported diagram with the sender's marks, and dashed blue where the sender saw things elsewhere"></div>`
      : `<p class="note error">Version ${esc(r.drawn_with)} does not draw this source: ${esc(drawn.error)}</p>`;
  const cause = r.causes
    .map(
      c => `<dt>Cause</dt><dd><a href="${listUrl({ cause: c.id })}">${esc(c.title)}</a> · ${STATE[c.state]}</dd>
${c.issue_url ? `<dt>Issue</dt><dd>${issueLink(c.issue_url)}</dd>` : ''}`,
    )
    .join('');
  return frame(
    `Report ${r.id}`,
    `<div class="page-head"><div><h1>Report ${esc(r.id)}</h1>
<p class="lead">${when(r.created)} · <b>${STATE[r.state]}</b></p></div>
<a class="button small" href="${ROOT}">All reports</a></div>
${drawing}
<div class="cols"><div><section class="block"><h2>Note</h2><p class="said">${esc(r.note.trim()) || '<span class="muted">No note.</span>'}</p></section>
<section class="block"><h2>Details</h2><dl class="facts"><dt>Made with</dt><dd>${r.app ? esc(r.app) : '<span class="muted">Not sent</span>'}</dd><dt>Sent from</dt><dd>${esc(r.version)}</dd>
<dt>Drawn here with</dt><dd>${esc(r.drawn_with)}</dd><dt>Layout</dt><dd>${LAYOUT[r.layout]}</dd>${r.slide ? `<dt>Slide</dt><dd><code>${esc(r.slide)}</code></dd>` : ''}
<dt>Marks</dt><dd>${r.marks.length}</dd><dt>Sender's drawing</dt><dd>${sentDrawing(r.drawn, 'differs' in drawn ? (drawn.differs ?? null) : null)}</dd>${cause}</dl></section></div>
<div><section class="block"><h2>Source</h2><pre class="source">${esc(r.source)}</pre></section></div></div>`,
  );
}

/** `/account/reports` and `/account/reports/{id}`: 404 when off, 403 unless an admin. */
export async function handleReportPages(
  req: Request,
  env: ReportEnv & AuthEnv,
  ctx: ExecutionContext,
  url: URL,
) {
  if (!reportsOn(env)) return new Response('Not found', { status: 404 });
  const session = await sessionAccount(req, env.DB);
  // A signed-in browser, or a caller with its API key.
  const key = session ? undefined : await keyAccount(req, env.DB, ctx);
  if (key === null) return message('Not allowed', 'That API key does not work.', 401);
  if (key) note({ payer: 'key', account: key.account, key: key.key });
  const account = session?.id ?? key?.account;
  if (!account) return new Response(null, { status: 303, headers: { Location: '/login' } });
  if (!(await isAdmin(env, account)))
    return message('Not allowed', 'Diagram reports are for admins.', 403);
  if (req.method !== 'GET')
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET' } });
  if (url.pathname === ROOT) return listPage(env, url);
  const one = /^\/account\/reports\/([0-9a-f]{12})$/.exec(url.pathname);
  if (!one) return message('Not found', 'No such page.', 404);
  try {
    return await reportPage(env, one[1]);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return message('Not found', error.message, error.status);
  }
}
