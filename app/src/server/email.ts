// Sending email: sign-in codes and invites. One small interface, two senders, chosen by the
// EMAIL_PROVIDER setting:
//   "cloudflare" (the default)  Cloudflare Email Service, through the EMAIL binding
//   "resend"                    Resend, with the RESEND_API_KEY secret
// Both need EMAIL_FROM, an address on a domain set up for sending with that service.
// On the local dev server with no EMAIL_FROM set, the message is printed to the terminal
// instead of sent, so a code can be read there. A built copy never does that.

import { COMPANY, orgName as companyName } from "./settings";

export type Mail = { to: string; subject: string; text: string; html: string };
export type Mailer = (mail: Mail) => Promise<void>;

/** Just what `env.EMAIL.send()` needs from Cloudflare's binding (kept small for tests). */
type CloudflareSender = {
  send(message: {
    from: { name: string; email: string };
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<unknown>;
};

export type EmailEnv = {
  EMAIL_PROVIDER?: string;
  EMAIL_FROM?: string;
  EMAIL?: CloudflareSender;
  RESEND_API_KEY?: string;
  ORG_NAME?: string;
};

/** The name shown as the sender: the organization's name, with nothing that could break a header. */
export function senderName(orgName: string | undefined): string {
  return companyName(orgName).replace(/[^\p{L}\p{N} .,&'-]/gu, "").trim().slice(0, 60) || COMPANY;
}

const ADDRESS = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/**
 * The sender for this copy's settings. A sender that cannot work (nothing set up) is still
 * returned: it fails when used, and the caller logs that.
 */
export function mailerFor(env: EmailEnv, opts: { dev: boolean; fetch?: typeof fetch }): Mailer {
  const provider = (env.EMAIL_PROVIDER ?? "").trim().toLowerCase();
  const from = (env.EMAIL_FROM ?? "").trim();
  // `import.meta.env.DEV` is compiled to false in a build, which removes the printing sender
  // from a deployed copy altogether (checked in the built Worker).
  if (import.meta.env.DEV && opts.dev === true && from === "") return logMailer;
  const name = senderName(env.ORG_NAME);
  if (!ADDRESS.test(from)) return failing("EMAIL_FROM is not set to an email address.");
  if (provider === "" || provider === "cloudflare") {
    const binding = env.EMAIL;
    if (!binding) return failing("The EMAIL binding (send_email) is missing from the Wrangler config.");
    return async (mail) => {
      await binding.send({ from: { name, email: from }, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html });
    };
  }
  if (provider === "resend") {
    const key = env.RESEND_API_KEY;
    if (!key) return failing("RESEND_API_KEY is not set.");
    const send = opts.fetch ?? fetch;
    return async (mail) => {
      const response = await send("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          from: `${name} <${from}>`,
          to: [mail.to],
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
        }),
      });
      // The reply's text is not kept: only the status goes to the log.
      if (!response.ok) throw new Error(`Resend refused the message (status ${response.status}).`);
    };
  }
  return failing(`EMAIL_PROVIDER "${provider.slice(0, 20)}" is not one of: cloudflare, resend.`);
}

function failing(reason: string): Mailer {
  return async () => {
    throw new Error(`Email is not set up: ${reason}`);
  };
}

/** Local development only: prints the message, code included, to the dev server's terminal. */
const logMailer: Mailer = async (mail) => {
  console.log(`\n[dev email, not sent] To: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
};

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function page(lines: string[]): string {
  return `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:16px;line-height:1.5;color:#111">${lines.join("")}</body></html>`;
}

/** The sign-in code email. `origin` is the copy's own address, e.g. https://name.siteflyte.app. */
export function codeMail(to: string, code: string, origin: string, orgName: string | undefined): Mail {
  const name = senderName(orgName);
  const host = new URL(origin).host;
  return {
    to,
    // The code is not in the subject: subjects show on lock screens and in notifications.
    subject: `Your ${name} sign-in code`,
    text: [
      `Your sign-in code for ${name} (${host}) is:`,
      "",
      code,
      "",
      "It works for 10 minutes, once.",
      "If you didn't ask for this, ignore this email. Nobody can sign in without the code.",
    ].join("\n"),
    html: page([
      `<p>Your sign-in code for ${esc(name)} (${esc(host)}) is:</p>`,
      `<p style="font-size:28px;font-weight:600;letter-spacing:4px;margin:16px 0">${esc(code)}</p>`,
      `<p>It works for 10 minutes, once.</p>`,
      `<p style="color:#555">If you didn't ask for this, ignore this email. Nobody can sign in without the code.</p>`,
    ]),
  };
}

/** The invite email. It carries no code or secret link: the person signs in with their own email. */
export function inviteMail(to: string, origin: string, orgName: string | undefined, invitedBy: string): Mail {
  const name = senderName(orgName);
  const link = `${new URL(origin).origin}/sign-in`;
  const where = `the ${name} portal`;
  return {
    to,
    subject: `You've been added to ${where}`,
    text: [
      `${invitedBy} added you to ${where}.`,
      "",
      `To get in, go to ${link} and enter this email address (${to}).`,
      "A 6-digit sign-in code will be emailed to you. There is no password.",
      "",
      "This invite works for 7 days.",
      "If you weren't expecting this, ignore this email.",
    ].join("\n"),
    html: page([
      `<p>${esc(invitedBy)} added you to ${esc(where)}.</p>`,
      `<p>To get in, go to <a href="${esc(link)}">${esc(link)}</a> and enter this email address (${esc(to)}). A 6-digit sign-in code will be emailed to you. There is no password.</p>`,
      `<p>This invite works for 7 days.</p>`,
      `<p style="color:#555">If you weren't expecting this, ignore this email.</p>`,
    ]),
  };
}

/** Tells the office that a client got a report (src/server/reportNotice.ts). */
export function reportMail(
  to: string,
  about: {
    kind: "open" | "download";
    company: string;
    site: string;
    /** The share link's own label: who it was made for. */
    link: string;
    title: string;
    file: string;
    when: string;
    /** The site's Manage page. */
    manage: string;
  },
  orgName: string | undefined,
): Mail {
  const name = senderName(orgName);
  const did = about.kind === "download" ? "downloaded" : "opened";
  const rows: [string, string][] = [
    ["Client", about.company || "No company set"],
    ["Share link", about.link],
    ["Site", about.site],
    ["File", about.title],
    ["Filename", about.file],
    [about.kind === "download" ? "Downloaded" : "Opened", about.when],
  ];
  const cell = "padding:12px 16px;border:1px solid #e5e7eb;font-size:15px;text-align:left;vertical-align:top";
  return {
    to,
    subject: `${about.company || about.site} ${did} ${about.title}`.replace(/\s+/g, " ").slice(0, 180),
    text: [
      `A client just ${did} a file from the portal.`,
      "",
      ...rows.map(([k, v]) => `${k}: ${v}`),
      "",
      `The site: ${about.manage}`,
      "",
      `Automated notification from the ${name} client portal.`,
    ].join("\n"),
    html: `<!doctype html><html><body style="margin:0;padding:16px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#14171c">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;border-collapse:separate;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden">
<tr><td style="background:#0c0f14;padding:24px 28px">
<div style="color:#f0a63a;font-size:22px;font-weight:bold;letter-spacing:1px">${esc(name.toUpperCase())}</div>
<div style="color:#a3a9b3;font-size:14px;padding-top:4px">Client Portal &mdash; ${about.kind === "download" ? "Download" : "Report Opened"} Notification</div>
</td></tr>
<tr><td style="background:#f9fafb;padding:28px">
<p style="margin:0 0 20px;font-size:16px">A client just ${did} a file from the portal.</p>
<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${rows
      .map(
        ([k, v], i) =>
          `<tr style="background:${i % 2 ? "#f3f4f6" : "#ffffff"}"><th scope="row" style="${cell};width:28%">${esc(k)}</th><td style="${cell};word-break:break-word">${esc(v)}</td></tr>`,
      )
      .join("")}</table>
<p style="margin:20px 0 0;font-size:14px"><a href="${esc(about.manage)}" style="color:#14407a">Open ${esc(about.site)} in the portal</a></p>
<p style="margin:16px 0 0;font-size:13px;color:#6b7280">Automated notification from the ${esc(name)} client portal.</p>
</td></tr></table></body></html>`,
  };
}
