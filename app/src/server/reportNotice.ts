// An email to the office each time a client opens or downloads a report from a share link or a
// company's link.
//
// It goes to NOTIFY_EMAIL, or to CONTACT_EMAIL, or else to the copy's owners. The same file from
// the same link is told about once in ten minutes, since browsers often ask for a file more than
// once, and never more than 40 emails go out in an hour, so nobody can flood the inbox. Signed-in
// staff don't count. The client never waits for the email, and still gets the file if it fails.
import { mailerFor, reportMail, type EmailEnv } from "./email";
import type { AppUser } from "./session";

const AGAIN_MS = 10 * 60_000;
const PER_HOUR = 40;
/** The time zone the emails' times are in. */
const ZONE = "America/Denver";
const ADDRESS = /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/;

type Env = EmailEnv & { DB: D1Database; NOTIFY_EMAIL?: string; CONTACT_EMAIL?: string };
type Visit = {
  code: string;
  /** What follows ".../data/" in the address. */
  rest: string[];
  link: { id: string; label: string };
  user: AppUser | null;
  after: (work: Promise<unknown>) => void;
};

/** Starts the notice for this request if it is a client getting a report's file. */
export function noteReport(request: Request, env: Env, visit: Visit, answer: Response): void {
  if (visit.user || request.method !== "GET" || answer.status !== 200) return;
  if (visit.rest[0] !== "reports" || visit.rest.length < 2) return;
  const kind = answer.headers.get("content-disposition")?.startsWith("inline") ? "open" : "download";
  visit.after(
    tell(env, visit, kind, new URL(request.url).origin, new Date()).catch((e) =>
      console.error(`Could not send a report notice: ${e instanceof Error ? e.message : e}`),
    ),
  );
}

async function tell(env: Env, { code, rest, link }: Visit, kind: "open" | "download", origin: string, now: Date) {
  const site = code.toUpperCase();
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  // One statement, so two requests at the same moment make one email.
  const row = await env.DB.prepare(
    `INSERT INTO report_opens (site_code, report_id, link_id, kind, at)
     SELECT ?1, ?2, ?3, ?4, ?5
     WHERE NOT EXISTS (SELECT 1 FROM report_opens
         WHERE report_id = ?2 AND link_id = ?3 AND kind = ?4 AND at > ?6)
       AND (SELECT count(*) FROM report_opens WHERE at > ?7) < ${PER_HOUR}
     RETURNING id`,
  )
    .bind(site, rest[1], link.id, kind, now.toISOString(), ago(AGAIN_MS), ago(60 * 60_000))
    .first<{ id: number }>();
  if (!row) return;
  try {
    const about = await env.DB.prepare(
      `SELECT r.title, r.file_name AS file, s.name AS site, coalesce(c.name, s.client, '') AS company
       FROM site_reports r JOIN sites s ON s.code = r.site_code LEFT JOIN companies c ON c.id = s.company_id
       WHERE r.id = ? AND r.site_code = ?`,
    )
      .bind(rest[1], site)
      .first<{ title: string; file: string; site: string; company: string }>();
    if (!about) return;
    const send = mailerFor(env, { dev: import.meta.env.DEV });
    for (const to of await recipients(env))
      await send(
        reportMail(to, {
          ...about,
          kind,
          link: link.label,
          when: now.toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "2-digit",
            timeZone: ZONE,
            timeZoneName: "short",
          }),
          manage: `${origin}/manage/${code.toLowerCase()}`,
        }, env.ORG_NAME),
      );
  } catch (e) {
    // Not told: the next download tries again.
    await env.DB.prepare(`DELETE FROM report_opens WHERE id = ?`).bind(row.id).run();
    throw e;
  }
}

async function recipients(env: Env): Promise<string[]> {
  for (const v of [env.NOTIFY_EMAIL, env.CONTACT_EMAIL]) {
    const address = (v ?? "").trim();
    if (ADDRESS.test(address)) return [address];
  }
  const owners = await env.DB.prepare(
    `SELECT email FROM users WHERE role = 'owner' AND enabled = 1 AND state = 'active' LIMIT 5`,
  ).all<{ email: string }>();
  return owners.results.map((o) => o.email);
}
