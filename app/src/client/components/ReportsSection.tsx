import { FileText, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Heading, Text } from "@astryxdesign/core/Text";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { useConfirm } from "@/client/components/useConfirm";
import { putFile } from "@/client/lib/uploadPieces";

type Report = {
  id: string;
  title: string;
  fileName: string;
  size: number;
  date: string;
};

const ACCEPT = ".pdf,.xlsx,.xls,.docx,.csv,.txt,.dxf,.kml,.kmz,.xml,.zip";
const MAX_MB = 90;
const sizeText = (n: number) =>
  n < 1e6
    ? `${Math.max(1, Math.round(n / 1e3))} KB`
    : `${(n / 1e6).toFixed(1)} MB`;
/** Today in this browser, "2026-10-13". */
const today = () => new Date().toLocaleDateString("en-CA");

/** Manage page: report files, such as stockpile reports from Virtual Surveyor (src/server/reports.ts). */
export function ReportsSection({
  code,
  closed,
}: {
  code: string;
  closed: boolean;
}) {
  const base = `/data/${code.toLowerCase()}/reports`;
  const [reports, setReports] = useState<Report[] | null>(null);
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const { ask, confirmDialog } = useConfirm();

  const load = useCallback(async () => {
    const res = await fetch(base, { cache: "no-store" }).catch(() => null);
    if (res?.ok)
      setReports(((await res.json()) as { reports: Report[] }).reports);
    else
      setError("The reports couldn't be loaded. Reload the page to try again.");
  }, [base]);
  useEffect(() => {
    setDate(today());
    void load();
  }, [load]);

  async function upload(files: File[]) {
    setError(null);
    const problems: string[] = [];
    for (const [i, file] of files.entries()) {
      const show = (sent: number) =>
        setBusy(
          `${files.length > 1 ? `${i + 1} of ${files.length} · ` : ""}${file.name}: ${Math.round((sent / file.size) * 100)}%`,
        );
      try {
        if (file.size > MAX_MB * 1024 * 1024)
          throw new Error(`${file.name} is over ${MAX_MB} MB.`);
        if (file.size === 0) throw new Error(`${file.name} is empty.`);
        const title =
          file.name
            .replace(/\.[a-z0-9]{1,5}$/i, "")
            .replace(/_+/g, " ")
            .trim()
            .slice(0, 120) || "Report";
        const query = new URLSearchParams({ title, date, file: file.name });
        await putFile(
          `${base}/${crypto.randomUUID()}?${query}`,
          file,
          "application/octet-stream",
          show,
        );
      } catch (e) {
        problems.push(
          e instanceof Error ? e.message : `${file.name} didn't upload.`,
        );
      }
    }
    if (problems.length) setError(problems.join(" "));
    setBusy(null);
    if (input.current) input.current.value = "";
    await load();
  }

  async function patch(id: string, fields: { title?: string; date?: string }) {
    setError(null);
    const res = await fetch(`${base}/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(fields),
    });
    if (!res.ok) setError(await res.text());
    await load();
  }

  async function remove(r: Report) {
    const yes = await ask({
      title: `Delete ${r.title}?`,
      description:
        'Clients stop seeing it at once. An owner can restore it for 30 days under "Recently deleted".',
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!yes) return;
    const res = await fetch(`${base}/${r.id}`, { method: "DELETE" });
    if (!res.ok) setError(await res.text());
    await load();
  }

  return (
    <section className="space-y-3">
      {confirmDialog}
      <Heading level={2}>Reports</Heading>
      <Text type="supporting" color="secondary">
        Stockpile reports and other files for the client, such as a PDF or
        spreadsheet exported from Virtual Surveyor. "View only" and "Can mark
        up" links can open and download them; "Public" links can't.
        {closed &&
          " This site is closed, so reports can't be added or changed until an owner reopens it."}
      </Text>
      {error && <p className="text-destructive">{error}</p>}
      <ul className="divide-y divide-border rounded-lg border border-border">
        {reports?.length === 0 && (
          <li className="px-3 py-2 text-muted-foreground">No reports yet</li>
        )}
        {reports?.map((r) => (
          <li
            key={r.id}
            className="flex flex-wrap items-center gap-3 px-3 py-2"
          >
            <FileText
              className="size-5 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <div className="min-w-48 flex-1 space-y-1">
              <Input
                key={r.title}
                defaultValue={r.title}
                disabled={closed}
                maxLength={120}
                aria-label="Report title"
                className="h-7"
                onBlur={(e) => {
                  const title = e.target.value.trim();
                  if (title && title !== r.title) void patch(r.id, { title });
                  else if (!title) e.target.value = r.title;
                }}
              />
              <p className="text-xs text-muted-foreground break-all">
                <a
                  className="underline"
                  href={`${base}/${r.id}/${encodeURIComponent(r.fileName)}`}
                  target="_blank"
                  rel="noopener"
                >
                  {r.fileName}
                </a>{" "}
                · {sizeText(r.size)}
              </p>
            </div>
            <Input
              key={r.date}
              type="date"
              defaultValue={r.date}
              disabled={closed}
              aria-label={`Date of ${r.title}`}
              className="h-7 w-36"
              onBlur={(e) => {
                if (e.target.value && e.target.value !== r.date)
                  void patch(r.id, { date: e.target.value });
              }}
            />
            {!closed && (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Delete ${r.title}`}
                onClick={() => void remove(r)}
              >
                <Trash2 />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {!closed && (
        <div className="flex flex-wrap items-end gap-3">
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            data-reports
            onChange={(e) =>
              e.target.files?.length && void upload(Array.from(e.target.files))
            }
          />
          <label className="space-y-1">
            <span className="block text-xs font-medium">Report date</span>
            <Input
              type="date"
              value={date}
              className="w-40"
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <Button
            size="sm"
            disabled={!!busy || !date}
            onClick={() => input.current?.click()}
          >
            <Upload /> Add reports
          </Button>
          {busy && (
            <span className="text-muted-foreground" role="status">
              {busy}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
