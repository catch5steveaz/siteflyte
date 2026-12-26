import { createFileRoute, useRouter } from "@tanstack/react-router";
import {
  Building2,
  Link2,
  MapPinned,
  Pencil,
  Settings2,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Switch } from "@astryxdesign/core/Switch";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { AppShell } from "@/client/components/AppShell";
import { CopyButton } from "@/client/components/CopyButton";
import { PageHeader } from "@/client/components/PageHeader";
import { useConfirm } from "@/client/components/useConfirm";
import {
  createCompany,
  createCompanyLink,
  deleteCompany,
  deleteCompanyLink,
  getCompanies,
  renameCompany,
  setCompanyLinkEnabled,
} from "@/serverFunctions/companies";

export const Route = createFileRoute("/companies")({
  loader: () => getCompanies(),
  head: () => ({ meta: [{ title: "Companies · Top Flight Aerial" }] }),
  component: Companies,
});

type Company = Awaited<ReturnType<typeof getCompanies>>["companies"][number];
type Mode = "view" | "edit" | "public";
type Life = "30" | "90" | "365" | "never";
const MODE: Record<Mode, { label: string; about: string }> = {
  view: {
    label: "View only",
    about:
      "Maps, 3D, photos, issues, plans, saved markups and reports, to look at and download.",
  },
  edit: {
    label: "Can mark up",
    about:
      "The same, and they can add markers, measurements and photo issues of their own.",
  },
  public: {
    label: "Public",
    about:
      "Only maps, 3D, photos and videos. No reports, issues, plans or markups.",
  },
};

function Companies() {
  const { companies } = Route.useLoaderData();
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <AppShell>
      <PageHeader
        title="Companies"
        description="Clients with one or more sites. A company link opens all of a company's sites and their reports, with no sign-in."
      />
      <Card padding={4}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (name.trim().length < 2) return setError("Type the company's name in the box first.");
            setError(null);
            try {
              await createCompany({ data: { name } });
              setName("");
              await router.invalidate();
            } catch (err) {
              setError(
                err instanceof Error ? err.message : "That didn't work.",
              );
            }
          }}
        >
          <HStack gap={3} vAlign="end" wrap="wrap">
            <StackItem size="fill">
              <TextInput
                label="Company name"
                value={name}
                placeholder="Type a name, e.g. GFT Ready Mix"
                isRequired
                onChange={setName}
              />
            </StackItem>
            <Button type="submit" variant="primary" label="Add company" />
          </HStack>
        </form>
      </Card>
      {error && <Banner status="error" title={error} />}
      {companies.length === 0 && (
        <Card>
          <EmptyState
            icon={<Icon icon={Building2} size="lg" color="secondary" />}
            title="No companies yet"
            description="Add one above, then pick it for each of its sites."
          />
        </Card>
      )}
      {companies.map((c) => (
        <CompanyBlock key={c.id} company={c} />
      ))}
    </AppShell>
  );
}

function linkText(l: Company["links"][number]) {
  // The day in UTC, so the server and the browser write the same one.
  const day = (iso: string) => iso.slice(0, 10);
  const life = !l.expiresAt
    ? "No expiry"
    : `${l.expired ? "Expired" : "Expires"} ${day(l.expiresAt)}`;
  return `${MODE[l.mode].label} · ${life} · ${l.lastUsedAt ? `last used ${day(l.lastUsedAt)}` : "never used"}`;
}

function CompanyBlock({ company }: { company: Company }) {
  const router = useRouter();
  const { ask, confirmDialog } = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [mode, setMode] = useState<Mode>("view");
  const [life, setLife] = useState<Life>("365");
  const [newLink, setNewLink] = useState<string | null>(null);
  async function run(work: () => Promise<unknown>) {
    setError(null);
    try {
      await work();
      await router.invalidate();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    }
  }
  return (
    <VStack gap={3}>
      {confirmDialog}
      <HStack gap={2} vAlign="center" wrap="wrap">
        <StackItem size="fill">
          {renaming === null ? (
            <Heading level={2}>{company.name}</Heading>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  await renameCompany({
                    data: { id: company.id, name: renaming },
                  });
                  setRenaming(null);
                });
              }}
            >
              <HStack gap={2} vAlign="end">
                <TextInput
                  label="Company name"
                  value={renaming}
                  isRequired
                  onChange={setRenaming}
                />
                <Button type="submit" variant="primary" label="Save" />
                <Button
                  label="Cancel"
                  variant="ghost"
                  clickAction={() => setRenaming(null)}
                />
              </HStack>
            </form>
          )}
        </StackItem>
        {renaming === null && (
          <>
            <Button
              label="Rename"
              size="sm"
              variant="ghost"
              icon={<Icon icon={Pencil} />}
              clickAction={() => setRenaming(company.name)}
            />
            {company.sites.length === 0 && (
              <Button
                label="Remove"
                size="sm"
                variant="ghost"
                icon={<Icon icon={Trash2} />}
                clickAction={() =>
                  void (async () => {
                    const yes = await ask({
                      title: `Remove ${company.name}?`,
                      description: company.links.length
                        ? "Its share links stop working at once."
                        : "It has no sites.",
                      confirmLabel: "Remove",
                      destructive: true,
                    });
                    if (yes)
                      await run(() =>
                        deleteCompany({ data: { id: company.id } }),
                      );
                  })()
                }
              />
            )}
          </>
        )}
      </HStack>
      {error && <Banner status="error" title={error} />}
      <Card padding={1}>
        <List hasDividers>
          {company.sites.length === 0 && (
            <ListItem
              label={<Text color="secondary">No sites yet</Text>}
              description="Pick this company when you add a site, or with Edit at the top of a site's Manage page."
            />
          )}
          {company.sites.map((s) => (
            <ListItem
              key={s.code}
              href={`/sites/${s.code.toLowerCase()}`}
              startContent={<Icon icon={MapPinned} color="accent" />}
              label={<Text weight="medium">{s.name}</Text>}
              description={s.place || "No location set"}
              endContent={
                <Button
                  label="Manage"
                  href={`/manage/${s.code.toLowerCase()}`}
                  size="sm"
                  icon={<Icon icon={Settings2} />}
                />
              }
            />
          ))}
        </List>
      </Card>
      {newLink && (
        <Banner
          status="success"
          title={`New link to all ${company.name} sites (shown once)`}
          description={
            <Text type="code" wordBreak="break-all">
              {newLink}
            </Text>
          }
          endContent={
            <CopyButton value={newLink} successMessage="Copied the link." />
          }
        />
      )}
      {company.links.length > 0 && (
        <Card padding={1}>
          <List hasDividers>
            {company.links.map((l) => (
              <ListItem
                key={l.id}
                startContent={<Icon icon={Link2} color="secondary" />}
                label={<Text weight="medium">{l.label}</Text>}
                description={linkText(l)}
                endContent={
                  <HStack gap={2} vAlign="center">
                    <Switch
                      label={l.enabled ? "On" : "Off"}
                      size="sm"
                      value={l.enabled}
                      changeAction={(on) =>
                        run(() =>
                          setCompanyLinkEnabled({
                            data: { id: l.id, enabled: on },
                          }),
                        )
                      }
                    />
                    <IconButton
                      label={`Delete the link for ${l.label}`}
                      variant="ghost"
                      size="sm"
                      icon={<Icon icon={Trash2} />}
                      clickAction={() =>
                        void (async () => {
                          const yes = await ask({
                            title: `Delete the link for ${l.label}?`,
                            description:
                              "It stops working at once and can't be brought back.",
                            confirmLabel: "Delete",
                            destructive: true,
                          });
                          if (yes)
                            await run(() =>
                              deleteCompanyLink({ data: { id: l.id } }),
                            );
                        })()
                      }
                    />
                  </HStack>
                }
              />
            ))}
          </List>
        </Card>
      )}
      {!adding ? (
        <HStack>
          <Button
            label={`Share ${company.name}`}
            icon={<Icon icon={Link2} />}
            clickAction={() => setAdding(true)}
          />
        </HStack>
      ) : (
        <Card padding={4}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const { path } = await createCompanyLink({
                  data: {
                    id: company.id,
                    label,
                    mode,
                    days: life === "never" ? "never" : Number(life),
                  },
                });
                setNewLink(new URL(path, location.origin).toString());
                setAdding(false);
                setLabel("");
                setMode("view");
                setLife("365");
              });
            }}
          >
            <VStack gap={3}>
              <VStack gap={1}>
                <Heading level={3}>
                  New link to all {company.name} sites
                </Heading>
                <Text type="supporting" color="secondary">
                  Anyone with the link can open every site in this company,
                  including sites you add later. Treat it like a key.
                </Text>
              </VStack>
              <TextInput
                label="Who it's for"
                value={label}
                placeholder="e.g. Plant managers"
                isRequired
                onChange={setLabel}
              />
              <SegmentedControl
                label="What the link can do"
                value={mode}
                onChange={(v) => setMode(v as Mode)}
              >
                <SegmentedControlItem value="view" label={MODE.view.label} />
                <SegmentedControlItem value="edit" label={MODE.edit.label} />
                <SegmentedControlItem
                  value="public"
                  label={MODE.public.label}
                />
              </SegmentedControl>
              <Text type="supporting" color="secondary">
                {MODE[mode].about}
              </Text>
              <SegmentedControl
                label="How long the link works"
                value={life}
                onChange={(v) => setLife(v as Life)}
              >
                <SegmentedControlItem value="30" label="30 days" />
                <SegmentedControlItem value="90" label="90 days" />
                <SegmentedControlItem value="365" label="1 year" />
                <SegmentedControlItem value="never" label="No expiry" />
              </SegmentedControl>
              <HStack gap={2}>
                <Button type="submit" variant="primary" label="Create link" />
                <Button
                  label="Cancel"
                  variant="ghost"
                  clickAction={() => setAdding(false)}
                />
              </HStack>
            </VStack>
          </form>
        </Card>
      )}
    </VStack>
  );
}
