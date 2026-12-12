/**
 * Diagram reports: anyone sends a badly drawn diagram (garbled on their machine, with marks and a
 * note), and admins read and triage them. `REPORTS=on` turns on the whole feature: this endpoint,
 * the `/account/reports` pages (report-pages.ts) and the MCP report tools (mcp.ts). The pages and
 * the tools share the admin check, the loaders and the drawing here.
 *
 * A report is private. Its text came from an anonymous sender: show it escaped, log none of it.
 */
import {
  checkReport,
  drawnDiff,
  drawnOf,
  drawnSvg,
  marksSvg,
  REPORT_STATES,
  type Drawn,
  type Mark,
  type ReportBody,
} from '../../../src/model/report';
import { runtimeVersion } from '@draftably/runtime';
import { checkDiagram } from './api';
import { drawMarked, drawSlide, type Format } from './draw';
import { ApiError, DiagramError } from './errors';
import { GROUP_SQL } from './group-sql';
import { hasSlides } from '../../../src/dsl/slides';
import { readSource } from '../../../src/dsl/syntax';
import { byteSize, note, noteError } from './obs';
import { readJson, readRequest, refusal } from './request';
import { ipHash } from './share';

export interface ReportEnv {
  DB: D1Database;
  ANON_LIMIT: RateLimit;
  /** `on` turns reports on; anything else is off. */
  REPORTS?: string;
  /** Reports one address may send in 24 hours; 100 when left out. */
  REPORTS_DAILY?: string;
  /** Comma-separated emails of the accounts that read and triage reports. */
  ADMIN_EMAILS?: string;
}

export const reportsOn = (env: ReportEnv) => env.REPORTS === 'on';

/** Whether `account` may read reports. Every way in (session, key, OAuth app) names an account. */
export async function isAdmin(env: ReportEnv, account: string) {
  const admins = (env.ADMIN_EMAILS ?? '')
    .split(',')
    .map(e => e.trim().toLowerCase())
    .filter(Boolean);
  if (!admins.length) return false;
  const row = await env.DB.prepare(`SELECT email FROM accounts WHERE id = ?1`)
    .bind(account)
    .first<{ email: string }>();
  return !!row && admins.includes(row.email.toLowerCase());
}

export const STATES = REPORT_STATES;
export type State = (typeof STATES)[number];

const DAILY = 100;
const dailyCap = (env: ReportEnv) => {
  const n = Number(env.REPORTS_DAILY || DAILY);
  return Number.isInteger(n) && n >= 0 ? n : DAILY;
};

/** 12 random hex characters. */
const newId = () =>
  [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(16).padStart(2, '0')).join('');

/** Store the posted report and give its id. Anything wrong is an ApiError, and nothing is kept. */
async function createReport(req: Request, env: ReportEnv) {
  if (!reportsOn(env)) throw new ApiError(404, 'ERR_NOT_FOUND', 'Reports are off.');
  // A burst limit first: a source that does not compile is never counted by the daily cap.
  const ip = req.headers.get('CF-Connecting-IP') ?? 'local';
  if (!(await env.ANON_LIMIT.limit({ key: `report:${ip}` })).success) {
    note({ rate_limit: 'anon' });
    throw new ApiError(429, 'ERR_LIMIT_BURST', 'Too many reports this minute. Wait a minute.');
  }
  const cap = dailyCap(env);
  const sender = await ipHash(req);
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const over = () => {
    note({ rate_limit: 'report_daily' });
    return new ApiError(
      429,
      'ERR_LIMIT_BURST',
      `This address reached its limit of ${cap} reports in 24 hours. Try again later.`,
    );
  };
  const sent = await env.DB.prepare(
    `SELECT count(*) AS n FROM reports WHERE ip_hash = ?1 AND created > ?2`,
  )
    .bind(sender, since)
    .first<{ n: number }>();
  if (sent!.n >= cap) throw over();

  const report = checkReport(await readJson(req));
  if (typeof report === 'string') throw new ApiError(400, 'ERR_SOURCE', report);
  const drawing = readRequest({ code: report.source, type: 'draftably' });
  if (hasSlides(readSource(drawing.source))) {
    // A deck is checked by drawing the page the report names.
    try {
      await drawSlide(drawing.source, report.slide);
    } catch (error) {
      if (!(error instanceof DiagramError)) throw error;
      throw new ApiError(400, 'ERR_SOURCE', `The source does not compile: ${error.message}`);
    }
  } else if (report.slide) {
    throw new ApiError(
      400,
      'ERR_SOURCE',
      'slide names a page of a deck; this source has no slides.',
    );
  } else {
    const { valid, diagnostics } = await checkDiagram(drawing, [], false);
    if (!valid) {
      const error = diagnostics.find(d => d.severity === 'error');
      const at = error?.line ? `line ${error.line}: ` : '';
      throw new ApiError(400, 'ERR_SOURCE', `The source does not compile: ${at}${error?.message}`);
    }
  }

  const id = newId();
  // The count and the insert are one statement, so parallel posts can't pass the cap.
  const added = await env.DB.prepare(
    `INSERT INTO reports (id, created, source, marks, note, version, layout, ip_hash, drawn, app, slide)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?11, ?12, ?13
     WHERE (SELECT count(*) FROM reports WHERE ip_hash = ?8 AND created > ?9) < ?10`,
  )
    .bind(
      id,
      new Date().toISOString(),
      drawing.source,
      JSON.stringify(report.marks),
      report.note,
      report.version,
      report.layout,
      sender,
      since,
      cap,
      report.drawn ? JSON.stringify(report.drawn) : null,
      report.app ?? null,
      report.slide ?? null,
    )
    .run();
  if (!added.meta.changes) throw over();
  note({
    report: id,
    source_bytes: byteSize(drawing.source),
    marks: report.marks.length,
    drawn: report.drawn?.by ?? 'none',
  });
  return id;
}

/**
 * `POST /v1/reports` and `GET /v1/reports/status`, both with no key. Null for other routes. A
 * refusal is `{error}`, the message as text.
 */
export async function handleReports(req: Request, env: ReportEnv, url: URL) {
  if (url.pathname === '/v1/reports/status' && req.method === 'GET')
    return Response.json(
      { enabled: reportsOn(env) },
      { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } },
    );
  if (url.pathname !== '/v1/reports' || req.method !== 'POST') return null;
  try {
    return Response.json({ id: await createReport(req, env) }, { status: 201 });
  } catch (error) {
    const e = refusal(error);
    if (!e) throw error;
    // `keep`: a source that does not compile was noted with its diagnostic code.
    noteError(e.code, e.diagnostic, true);
    return Response.json({ error: e.message }, { status: e.status });
  }
}

export interface Cause {
  id: string;
  title: string;
  issue_url: string | null;
  state: State;
  reports: number;
}

export interface ReportRow {
  id: string;
  created: string;
  state: State;
  /** Ids of every cause the report is in, oldest first. */
  causes: string[];
  layout: ReportBody['layout'];
  version: string;
  /** The app that made the report and its release, such as `cli 0.25.0`; null from older senders. */
  app: string | null;
  note: string;
  marks: number;
}

/**
 * Reports newest first, a page at a time, with how many match, the count in each state and every
 * cause.
 */
export async function listReports(
  db: D1Database,
  filter: { state?: State; cause?: string; limit: number; offset: number },
) {
  const where = `WHERE (?1 IS NULL OR state = ?1) AND (?2 IS NULL OR EXISTS
    (SELECT 1 FROM report_causes rc WHERE rc.report = reports.id AND rc.cause = ?2))`;
  const match = [filter.state ?? null, filter.cause ?? null] as const;
  const [rows, total, states, causes] = await db.batch([
    db
      .prepare(
        `SELECT id, created, state, layout, version, app, note, json_array_length(marks) AS marks,
                (SELECT json_group_array(cause) FROM
                  (SELECT cause FROM report_causes WHERE report = reports.id ORDER BY rowid)) AS causes
         FROM reports ${where} ORDER BY created DESC, id LIMIT ?3 OFFSET ?4`,
      )
      .bind(...match, filter.limit, filter.offset),
    db.prepare(`SELECT count(*) AS n FROM reports ${where}`).bind(...match),
    db.prepare(`SELECT state, count(*) AS n FROM reports GROUP BY state`),
    db.prepare(
      `SELECT c.id, c.title, c.issue_url, c.state, count(rc.report) AS reports
       FROM causes c LEFT JOIN report_causes rc ON rc.cause = c.id GROUP BY c.id ORDER BY c.rowid DESC`,
    ),
  ]);
  const counts = Object.fromEntries(STATES.map(s => [s, 0])) as Record<State, number>;
  for (const s of states.results as { state: State; n: number }[]) counts[s.state] = s.n;
  return {
    total: (total.results[0] as { n: number }).n,
    reports: (rows.results as (Omit<ReportRow, 'causes'> & { causes: string })[]).map(r => ({
      ...r,
      causes: JSON.parse(r.causes) as string[],
    })),
    counts,
    causes: causes.results as Cause[],
  };
}

/** One report with its causes, or a 404. The sender's address hash stays in the table. */
export async function getReport(db: D1Database, id: string) {
  const [report, causes] = await db.batch([
    db
      .prepare(
        `SELECT id, created, state, layout, version, app, note, source, marks, drawn, slide
         FROM reports WHERE id = ?1`,
      )
      .bind(id),
    db
      .prepare(
        `SELECT c.id, c.title, c.issue_url, c.state FROM report_causes rc
         JOIN causes c ON c.id = rc.cause WHERE rc.report = ?1 ORDER BY rc.rowid`,
      )
      .bind(id),
  ]);
  const row = report.results[0] as
    | (Omit<ReportRow, 'marks' | 'causes'> & {
        source: string;
        marks: string;
        drawn: string | null;
        slide: string | null;
      })
    | undefined;
  if (!row) throw new ApiError(404, 'ERR_NOT_FOUND', `No report ${id}.`);
  return {
    ...row,
    marks: JSON.parse(row.marks) as Mark[],
    drawn: row.drawn ? (JSON.parse(row.drawn) as Drawn) : null,
    causes: causes.results as Omit<Cause, 'reports'>[],
    drawn_with: runtimeVersion,
  };
}

/**
 * The report drawn by this version with its marks on top, or why it no longer draws (an older
 * version's source). Where the sender's side drew something elsewhere, a dashed blue outline
 * shows where; `differs` names those ids (null when the sender sent no drawing).
 */
export async function drawReport(
  report: { source: string; marks: Mark[]; drawn: Drawn | null; slide?: string | null },
  format: Format,
) {
  let differs: string[] | null = null;
  try {
    const image = await drawMarked(
      report.source,
      report.marks,
      geometry => {
        const here = geometry && drawnOf(geometry, 'cli', id => id);
        if (report.drawn && here) differs = drawnDiff(report.drawn, here);
        return (
          (report.drawn && differs?.length ? drawnSvg(report.drawn, differs) : '') +
          marksSvg(report.marks)
        );
      },
      format,
      report.slide ?? undefined,
    );
    return { image, differs: differs as string[] | null };
  } catch (error) {
    const e = refusal(error);
    if (!e) throw error;
    return { error: e.message };
  }
}

const causeRow = async (db: D1Database, id: string) => {
  const row = await db
    .prepare(`SELECT id, title, issue_url, state FROM causes WHERE id = ?1`)
    .bind(id)
    .first<Omit<Cause, 'reports'>>();
  if (!row) throw new ApiError(404, 'ERR_NOT_FOUND', `No cause ${id}.`);
  return row;
};

/**
 * Put the reports into the cause with id `into.cause`, or into a new one titled `into.title`.
 * All or none: one unknown report id changes nothing.
 */
export async function groupReports(
  db: D1Database,
  ids: string[],
  into: { cause?: string; title?: string },
) {
  const title = into.title?.trim();
  if (!title === !into.cause)
    throw new ApiError(400, 'ERR_SOURCE', 'Give a title for a new cause, or a cause id, not both.');
  const wanted = JSON.stringify(ids);
  const { results } = await db
    .prepare(`SELECT id FROM reports WHERE id IN (SELECT value FROM json_each(?1))`)
    .bind(wanted)
    .all<{ id: string }>();
  const found = new Set(results.map(r => r.id));
  const missing = ids.filter(id => !found.has(id));
  if (missing.length)
    throw new ApiError(404, 'ERR_NOT_FOUND', `No report ${missing.join(', ')}. Nothing changed.`);
  const cause = into.cause
    ? await causeRow(db, into.cause)
    : { id: newId(), title: title!, issue_url: null, state: 'grouped' as const };
  // A report keeps the causes it has: this adds one. A repeat is a no-op. A report new to a fixed
  // cause is grouped, so a repeat of the problem after a fix shows.
  const done = await db.batch([
    ...(into.cause
      ? []
      : [db.prepare(`INSERT INTO causes (id, title) VALUES (?1, ?2)`).bind(cause.id, cause.title)]),
    ...GROUP_SQL.map(sql => db.prepare(sql).bind(wanted, cause.id)),
  ]);
  return { ...cause, added: done.at(-1)!.meta.changes };
}

/** Record the GitHub issue for a cause. */
export async function linkIssue(db: D1Database, cause: string, url: string) {
  let link: URL | undefined;
  try {
    link = new URL(url);
  } catch {
    // Refused below.
  }
  // The admin page links it, so only a web address.
  if (link?.protocol !== 'https:')
    throw new ApiError(400, 'ERR_SOURCE', 'The issue URL must be an https URL.');
  const row = await causeRow(db, cause);
  await db.prepare(`UPDATE causes SET issue_url = ?2 WHERE id = ?1`).bind(cause, link.href).run();
  return { ...row, issue_url: link.href };
}

/**
 * A report's state from its causes, for the reports in the cause `?1`: grouped while any of its
 * causes is open, fixed only when every one is fixed, otherwise wontfix.
 */
const FROM_CAUSES = `UPDATE reports SET state = CASE
    WHEN EXISTS (SELECT 1 FROM report_causes rc JOIN causes c ON c.id = rc.cause
                 WHERE rc.report = reports.id AND c.state = 'grouped') THEN 'grouped'
    WHEN NOT EXISTS (SELECT 1 FROM report_causes rc JOIN causes c ON c.id = rc.cause
                     WHERE rc.report = reports.id AND c.state != 'fixed') THEN 'fixed'
    ELSE 'wontfix' END
  WHERE id IN (SELECT report FROM report_causes WHERE cause = ?1)`;

/**
 * Set the state of one report, or of a cause. A cause sets its reports by the rule above, so a
 * report in two causes is fixed only when both are. A report set to `new` leaves every cause; only
 * a report in a cause can be `grouped`, and only one whose causes are all fixed (or that has none)
 * can be `fixed`.
 */
export async function setState(
  db: D1Database,
  target: { report?: string; cause?: string },
  state: State,
) {
  if (!target.report === !target.cause)
    throw new ApiError(400, 'ERR_SOURCE', 'Give a report id or a cause id, not both.');
  if (target.cause) {
    if (state === 'new')
      throw new ApiError(
        400,
        'ERR_SOURCE',
        'A cause is grouped, fixed or wontfix. Set a report to new to take it out of its causes.',
      );
    await causeRow(db, target.cause);
    const [, , now] = await db.batch([
      db.prepare(`UPDATE causes SET state = ?2 WHERE id = ?1`).bind(target.cause, state),
      db.prepare(FROM_CAUSES).bind(target.cause),
      db
        .prepare(
          `SELECT r.state, count(*) AS n FROM report_causes rc JOIN reports r ON r.id = rc.report
           WHERE rc.cause = ?1 GROUP BY r.state ORDER BY r.state`,
        )
        .bind(target.cause),
    ]);
    const counts = now.results as { state: State; n: number }[],
      total = counts.reduce((sum, c) => sum + c.n, 0);
    return (
      `Cause ${target.cause} is ${state}. Its ${total} ${total === 1 ? 'report is' : 'reports are'} now ` +
      (counts.map(c => `${c.n} ${c.state}`).join(', ') || 'none') +
      '.' +
      (counts.some(c => c.state !== state)
        ? ' A report with another cause that is not fixed stays as that cause leaves it.'
        : '')
    );
  }
  const done = (
    await db.batch([
      ...(state === 'new'
        ? [db.prepare(`DELETE FROM report_causes WHERE report = ?1`).bind(target.report)]
        : []),
      db
        .prepare(
          `UPDATE reports SET state = ?2 WHERE id = ?1
           AND (?2 != 'grouped' OR EXISTS (SELECT 1 FROM report_causes WHERE report = ?1))
           AND (?2 != 'fixed' OR NOT EXISTS (SELECT 1 FROM report_causes rc
                JOIN causes c ON c.id = rc.cause WHERE rc.report = ?1 AND c.state != 'fixed'))`,
        )
        .bind(target.report, state),
    ])
  ).at(-1)!;
  if (!done.meta.changes) {
    // A 404 when there is no such report.
    const { causes } = await getReport(db, target.report!);
    if (state === 'fixed')
      throw new ApiError(
        400,
        'ERR_SOURCE',
        `Report ${target.report} is in causes that are not fixed: ${causes
          .filter(c => c.state !== 'fixed')
          .map(c => c.id)
          .join(', ')}. Set those fixed.`,
      );
    throw new ApiError(
      400,
      'ERR_SOURCE',
      `Report ${target.report} has no cause. Use group_reports.`,
    );
  }
  return `Report ${target.report} is ${state}.`;
}
