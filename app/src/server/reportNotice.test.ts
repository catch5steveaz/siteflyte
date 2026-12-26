import { beforeEach, describe, expect, it } from "vitest";
import { handleData, hashToken } from "./data";
import { reportMail } from "./email";
import { flightsHarness } from "./testFlights";

const COMPANY = "ABCDEFghijklmnopqrstuvwxyzabcdef";
const SITE = "abcdefghijklmnopqrstuvwxyzABCDEF";
const REPORT = "11111111-1111-4111-8111-111111111111";
const STAFF = { id: "1", email: "pilot@example.com", role: "staff" as const };
type Sent = { to: string; subject: string; text: string; html: string };
let h: Awaited<ReturnType<typeof flightsHarness>>;
let sent: Sent[];
let work: Promise<unknown>[];
let env: Record<string, unknown>;

async function get(path: string, { user = null, method = "GET" }: { user?: typeof STAFF | null; method?: string } = {}) {
  const res = (await handleData(new Request(`https://portal.test${path}`, { method }), env as never, user, (w) => void work.push(w))) as Response;
  await Promise.all(work);
  return res;
}
const file = `/c/${COMPANY}/wipp/data/reports/${REPORT}/Halo_WIPP.pdf`;
const run = (q: string, ...a: string[]) => h.db.prepare(q).bind(...a).run();

beforeEach(async () => {
  h = await flightsHarness();
  sent = [];
  work = [];
  env = {
    ...(h.env as object),
    EMAIL_PROVIDER: "cloudflare",
    EMAIL_FROM: "portal@example.com",
    EMAIL: { send: async (m: Sent) => void sent.push(m) },
    CONTACT_EMAIL: "office@example.com",
  };
  await run(`INSERT INTO companies (id, name, created_by) VALUES ('halo', 'HALO LLC', 'x')`);
  await run(`INSERT INTO sites (code, name, company_id, created_by) VALUES ('WIPP', 'WIPP SITE', 'halo', 'x')`);
  await run(`INSERT INTO site_reports (id, site_code, title, file_name, size, date, created_by) VALUES (?, 'WIPP', 'WIPP Cubic Yards', 'Halo_WIPP.pdf', 3, '2026-12-04', 'x')`, REPORT);
  await (h.env as unknown as { files: R2Bucket }).files.put(`sites/wipp/reports/${REPORT}/file`, "pdf");
  await run(`INSERT INTO company_links (id, company_id, token_hash, label, created_by) VALUES ('l1', 'halo', ?, 'Halo managers', 'x')`, await hashToken(COMPANY));
  await run(`INSERT INTO share_links (id, site_code, token_hash, label, created_by) VALUES ('s1', 'WIPP', ?, 'Crew', 'x')`, await hashToken(SITE));
});

describe("report notices", () => {
  it("emails the office who downloaded what", async () => {
    expect((await get(`${file}?download=1`)).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "office@example.com", subject: "HALO LLC downloaded WIPP Cubic Yards" });
    for (const s of ["HALO LLC", "Halo managers", "WIPP SITE", "Halo_WIPP.pdf"]) {
      expect(sent[0].text).toContain(s);
      expect(sent[0].html).toContain(s);
    }
    expect(sent[0].text).toMatch(/Downloaded: \w{3} \d+, \d{4}, \d+:\d\d [AP]M M[SD]T/);
  });

  it("tells opening from downloading, and each only once in a while", async () => {
    await get(file);
    await get(file);
    await get(`${file}?download=1`);
    await get(`/s/${SITE}/data/reports/${REPORT}/Halo_WIPP.pdf?download=1`);
    expect(sent.map((m) => m.subject.split(" ")[2])).toEqual(["opened", "downloaded", "downloaded"]);
    await run(`UPDATE report_opens SET at = '2020-01-01T00:00:00.000Z'`);
    await get(`${file}?download=1`);
    expect(sent).toHaveLength(4);
  });

  it("stays quiet for staff, the list, a missing file and a look at the headers", async () => {
    await get(`/data/wipp/reports/${REPORT}/Halo_WIPP.pdf?download=1`, { user: STAFF });
    await get(`${file}?download=1`, { user: STAFF });
    await get(`/c/${COMPANY}/wipp/data/reports`);
    await get(file.replace("11111111-", "21111111-"));
    await get(file, { method: "HEAD" });
    expect(sent).toHaveLength(0);
  });

  it("stops at 40 an hour", async () => {
    const at = new Date().toISOString();
    for (let i = 0; i < 40; i++) await run(`INSERT INTO report_opens (site_code, report_id, link_id, kind, at) VALUES ('WIPP', ?, 'x', 'open', ?)`, `r${i}`, at);
    expect((await get(`${file}?download=1`)).status).toBe(200);
    expect(sent).toHaveLength(0);
  });

  it("still hands over the file when the email fails, and tries again next time", async () => {
    const good = env.EMAIL;
    env.EMAIL = { send: async () => { throw new Error("down"); } };
    expect(await (await get(`${file}?download=1`)).text()).toBe("pdf");
    env.EMAIL = good;
    await get(`${file}?download=1`);
    expect(sent).toHaveLength(1);
  });

  it("goes to NOTIFY_EMAIL first, and to the owner when no address is set", async () => {
    env.NOTIFY_EMAIL = "reports@example.com";
    await get(file);
    delete env.NOTIFY_EMAIL;
    delete env.CONTACT_EMAIL;
    await run(`DELETE FROM users`);
    await run(`INSERT INTO users (id, email, role, enabled, state, created_by, created_at) VALUES ('o', 'owner@example.com', 'owner', 1, 'active', 'x', '2026-01-01')`);
    await get(`${file}?download=1`);
    expect(sent.map((m) => m.to)).toEqual(["reports@example.com", "owner@example.com"]);
  });
});

it("never lets a name become markup in the email", () => {
  const m = reportMail("a@b.co", { kind: "open", company: "<b>X", site: "S", link: "L", title: 'T"<img>', file: "f.pdf", when: "now", manage: "https://portal.test/manage/s" }, undefined);
  expect(m.html).not.toMatch(/<b>X|<img>/);
});
