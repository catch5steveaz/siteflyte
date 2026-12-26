import { createFileRoute, useRouter } from "@tanstack/react-router";
import {
  BookOpen,
  Building2,
  List as ListIcon,
  Map as MapIcon,
  MapPinned,
  Settings2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { AppShell } from "@/client/components/AppShell";
import { CompanyPicker } from "@/client/components/CompanyPicker";
import { PageHeader } from "@/client/components/PageHeader";
import { SitesMap } from "@/client/components/SitesMap";
import { createSite, getSites } from "@/serverFunctions/sites";

export const Route = createFileRoute("/")({
  loader: () => getSites(),
  head: () => ({ meta: [{ title: "Your sites · Top Flight Aerial" }] }),
  component: Sites,
});

// Map or list, remembered per browser (storage can be off: then it's the map every time).
const VIEW_KEY = "siteflyte-home-view";
function useHomeView() {
  const [view, setView] = useState<"map" | "list">("map");
  useEffect(() => {
    try {
      if (localStorage.getItem(VIEW_KEY) === "list") setView("list");
    } catch {}
  }, []);
  const choose = (v: "map" | "list") => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {}
  };
  return [view, choose] as const;
}

function Sites() {
  const { sites, companies } = Route.useLoaderData();
  const groups = byCompany(sites);
  const [view, setView] = useHomeView();
  return (
    <AppShell wide={view === "map" && sites.length > 0}>
      <PageHeader
        title="Your sites"
        description="Orthomosaics, elevation, 3D and measurements, by flight date."
        actions={
          <>
          <Button
            label="Companies"
            href="/companies"
            size="sm"
            icon={<Icon icon={Building2} />}
          />
          <Button
            label="Guide"
            href="/guide"
            size="sm"
            icon={<Icon icon={BookOpen} />}
          />
          </>
        }
      />
      {sites.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Icon icon={MapPinned} size="lg" color="secondary" />}
            title="No sites yet"
            description="Add your first site below, then upload a flight from its Manage page."
          />
        </Card>
      ) : (
        <>
          <HStack>
            <SegmentedControl
              label="Show sites as"
              value={view}
              onChange={(v) => setView(v as "map" | "list")}
            >
              <SegmentedControlItem
                value="map"
                label="Map"
                icon={<Icon icon={MapIcon} size="sm" />}
              />
              <SegmentedControlItem
                value="list"
                label="List"
                icon={<Icon icon={ListIcon} size="sm" />}
              />
            </SegmentedControl>
          </HStack>
          {view === "map" ? (
            <SitesMap sites={sites} />
          ) : (
            groups.map(([company, list]) => (
            <VStack key={company} gap={2}>
            {(groups.length > 1 || company) && <Heading level={2}>{company || "No company"}</Heading>}
            <Card padding={1}>
              <List hasDividers density="spacious">
                {list.map((s) => (
                  <ListItem
                    key={s.code}
                    // Full-page viewer (a Worker redirect, not a router route).
                    href={`/sites/${s.code.toLowerCase()}`}
                    startContent={<Icon icon={MapPinned} color="accent" />}
                    label={
                      <HStack gap={2} vAlign="center">
                        <Text weight="medium">{s.name}</Text>
                        <Text type="code" color="secondary">
                          {s.code}
                        </Text>
                      </HStack>
                    }
                    description={
                      (s.closedAt ? "Closed · " : "") +
                      (s.place ? `${s.place} · ` : "") +
                      (s.flights === 0
                        ? "No flights published yet"
                        : `${s.flights} flight${s.flights === 1 ? "" : "s"} · latest ${s.latest}`)
                    }
                    endContent={
                      s.manage ? (
                        <Button
                          label="Manage"
                          href={`/manage/${s.code.toLowerCase()}`}
                          size="sm"
                          icon={<Icon icon={Settings2} />}
                        />
                      ) : undefined
                    }
                  />
                ))}
              </List>
            </Card>
            </VStack>
            ))
          )}
        </>
      )}
      <NewSite companies={companies} />
    </AppShell>
  );
}

/** Sites under their company's name, in order; the ones with none come last. */
function byCompany<T extends { client: string | null }>(sites: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const s of sites) groups.set(s.client ?? "", [...(groups.get(s.client ?? "") ?? []), s]);
  return [...groups].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
}

function NewSite({ companies }: { companies: { id: string; name: string }[] }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [place, setPlace] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <VStack gap={3}>
      <VStack gap={1}>
        <Heading level={2}>Add a site</Heading>
        <Text type="supporting" color="secondary">
          The code is 4 letters or digits, unique on this copy, and
          becomes part of the site's address.
        </Text>
      </VStack>
      <Card padding={4}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!/^[A-Z0-9]{4}$/.test(code)) return setError("The code is 4 letters or numbers, such as DEMO.");
            if (name.trim().length < 2) return setError("Type the site's name first.");
            setError(null);
            try {
              await createSite({ data: { code, name, companyId, place } });
              setCode("");
              setName("");
              setPlace("");
              await router.invalidate();
            } catch (err) {
              setError(
                err instanceof Error ? err.message : "That didn't work.",
              );
            }
          }}
        >
          <VStack gap={4}>
            <Grid columns={{ minWidth: 160, max: 4 }} gap={3}>
              <TextInput
                label="Code"
                value={code}
                placeholder="e.g. DEMO"
                isRequired
                onChange={(v) => setCode(v.toUpperCase().slice(0, 4))}
              />
              <TextInput
                label="Site name"
                value={name}
                placeholder="e.g. Main Street grading"
                isRequired
                onChange={setName}
              />
              <CompanyPicker companies={companies} value={companyId} onChange={setCompanyId} />
              <TextInput
                label="Location"
                value={place}
                placeholder="e.g. Buckeye, AZ"
                isOptional
                onChange={setPlace}
              />
            </Grid>
            <HStack>
              <Button type="submit" variant="primary" label="Add site" />
            </HStack>
          </VStack>
        </form>
      </Card>
      {error && <Banner status="error" title={error} />}
    </VStack>
  );
}
