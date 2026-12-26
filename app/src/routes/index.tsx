import { createFileRoute, useRouter } from "@tanstack/react-router";
import {
  BookOpen,
  Building2,
  LayoutGrid,
  List as ListIcon,
  Map as MapIcon,
  MapPinned,
  Plus,
  Search,
  Settings2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Dialog } from "@astryxdesign/core/Dialog";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { AppShell } from "@/client/components/AppShell";
import { CompanyPicker, type TypedCompany } from "@/client/components/CompanyPicker";
import { ProjectCards } from "@/client/components/ProjectCards";
import { SitesMap } from "@/client/components/SitesMap";
import { listProjects, shortDay, type Order } from "@/client/lib/projects";
import { createSite, getSites } from "@/serverFunctions/sites";

export const Route = createFileRoute("/")({
  loader: () => getSites(),
  head: () => ({ meta: [{ title: "Projects · Top Flight Aerial" }] }),
  component: Sites,
});

// Cards, list or map, remembered per browser (storage can be off: then it's the cards every time).
type View = "cards" | "list" | "map";
const VIEW_KEY = "topflight-projects-view";
function useHomeView() {
  const [view, setView] = useState<View>("cards");
  useEffect(() => {
    try {
      const saved = localStorage.getItem(VIEW_KEY);
      if (saved === "list" || saved === "map") setView(saved);
    } catch {}
  }, []);
  const choose = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {}
  };
  return [view, choose] as const;
}

const ALL = "all";
const NO_COMPANY = "none";

function Sites() {
  const { sites, companies } = Route.useLoaderData();
  const [view, setView] = useHomeView();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState(ALL);
  const [order, setOrder] = useState<Order>("latest");
  const [adding, setAdding] = useState(false);
  const clients = [...new Set(sites.map((s) => s.client).filter((c) => c !== null))].sort((a, b) =>
    a.localeCompare(b),
  );
  const shown = listProjects(sites, {
    query,
    company: filter === ALL ? null : filter === NO_COMPANY ? "" : filter.slice(2),
    order,
  });
  const add = (
    <Button
      label="New project"
      variant="primary"
      icon={<Icon icon={Plus} />}
      onClick={() => setAdding(true)}
    />
  );
  return (
    <AppShell wide>
      <div className="projects-page">
        <div className="projects-head">
          <Heading level={1}>Projects</Heading>
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Button label="Companies" href="/companies" icon={<Icon icon={Building2} />} />
            <Button label="Guide" href="/guide" icon={<Icon icon={BookOpen} />} />
            {add}
          </HStack>
        </div>
        {sites.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Icon icon={MapPinned} size="lg" color="secondary" />}
              title="No projects yet"
              description="Add your first project, then upload a flight to it."
              actions={add}
            />
          </Card>
        ) : (
          <>
            <div className="projects-tools">
              {/* The map has a search of its own, beside its list. */}
              {view !== "map" && (
                <>
                  <div className="projects-search">
                    <TextInput
                      label="Search projects"
                      isLabelHidden
                      placeholder="Search projects, companies or places"
                      value={query}
                      onChange={setQuery}
                      startIcon={Search}
                      hasClear
                    />
                  </div>
                  {clients.length > 0 && (
                    <Selector
                      label="Company"
                      isLabelHidden
                      value={filter}
                      options={[
                        { value: ALL, label: "All companies" },
                        ...clients.map((c) => ({ value: `c:${c}`, label: c })),
                        ...(sites.some((s) => s.client === null)
                          ? [{ value: NO_COMPANY, label: "No company" }]
                          : []),
                      ]}
                      onChange={(v) => setFilter(v || ALL)}
                    />
                  )}
                  <Selector
                    label="Order"
                    isLabelHidden
                    value={order}
                    options={[
                      { value: "latest", label: "Last flown" },
                      { value: "name", label: "Name" },
                    ]}
                    onChange={(v) => setOrder(v === "name" ? "name" : "latest")}
                  />
                </>
              )}
              <div className="projects-view">
                <SegmentedControl
                  label="Show projects as"
                  value={view}
                  onChange={(v) => setView(v as View)}
                >
                  <SegmentedControlItem
                    value="cards"
                    label="Cards"
                    icon={<Icon icon={LayoutGrid} size="sm" />}
                  />
                  <SegmentedControlItem
                    value="list"
                    label="List"
                    icon={<Icon icon={ListIcon} size="sm" />}
                  />
                  <SegmentedControlItem
                    value="map"
                    label="Map"
                    icon={<Icon icon={MapIcon} size="sm" />}
                  />
                </SegmentedControl>
              </div>
            </div>
            {view === "map" ? (
              <SitesMap sites={sites} />
            ) : shown.length === 0 ? (
              <Card>
                <EmptyState
                  title="No projects match"
                  description="Try another word, or show all companies."
                  actions={
                    <Button
                      label="Show all"
                      onClick={() => {
                        setQuery("");
                        setFilter(ALL);
                      }}
                    />
                  }
                />
              </Card>
            ) : view === "cards" ? (
              <ProjectCards projects={shown} />
            ) : (
              <Card padding={1}>
                <List hasDividers density="spacious">
                  {shown.map((s) => (
                    <ListItem
                      key={s.code}
                      // Full-page viewer (a Worker redirect, not a router route).
                      href={`/sites/${s.code.toLowerCase()}`}
                      startContent={<Icon icon={MapPinned} color="accent" />}
                      label={<Text weight="medium">{s.name}</Text>}
                      description={[
                        s.closedAt ? "Closed" : "",
                        s.client ?? "",
                        s.place,
                        s.latest
                          ? `${s.flights} flight${s.flights === 1 ? "" : "s"}, last ${shortDay(s.latest)}`
                          : "No flights yet",
                        `${s.views.toLocaleString("en-US")} ${s.views === 1 ? "view" : "views"}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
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
            )}
          </>
        )}
      </div>
      <NewProject companies={companies} isOpen={adding} onClose={() => setAdding(false)} />
    </AppShell>
  );
}

/** Names a project and its company, then goes to its Manage page, where its first flight is uploaded. */
function NewProject({
  companies,
  isOpen,
  onClose,
}: {
  companies: { id: string; name: string }[];
  isOpen: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [place, setPlace] = useState("");
  const typed: TypedCompany = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      isOpen={isOpen}
      purpose="form"
      width={460}
      maxHeight="90dvh"
      onOpenChange={(open) => !open && onClose()}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          if (name.trim().length < 2) return setError("Type the project's name first.");
          setError(null);
          setBusy(true);
          try {
            // A company typed in but not added yet is added now.
            const company = (await typed.current?.()) ?? companyId;
            const { code } = await createSite({ data: { name, companyId: company, place } });
            await router.navigate({ to: "/manage/$code", params: { code: code.toLowerCase() } });
          } catch (err) {
            setError(err instanceof Error ? err.message : "That didn't work.");
            setBusy(false);
          }
        }}
      >
        <VStack gap={4}>
          <VStack gap={1}>
            <Heading level={2}>New project</Heading>
            <Text type="supporting" color="secondary">
              Next, you upload its first flight.
            </Text>
          </VStack>
          <TextInput
            label="Project name"
            value={name}
            placeholder="e.g. Main Street grading"
            isRequired
            hasAutoFocus
            onChange={(v) => {
              setName(v);
              setError(null);
            }}
          />
          <CompanyPicker
            companies={companies}
            value={companyId}
            onChange={setCompanyId}
            typed={typed}
          />
          <TextInput
            label="Location"
            value={place}
            placeholder="e.g. Buckeye, AZ"
            isOptional
            onChange={setPlace}
          />
          {error && <Banner status="error" title={error} />}
          <HStack gap={2}>
            <Button
              type="submit"
              variant="primary"
              label={busy ? "Creating…" : "Create project"}
              isDisabled={busy}
            />
            <Button type="button" label="Cancel" isDisabled={busy} onClick={onClose} />
          </HStack>
        </VStack>
      </form>
    </Dialog>
  );
}
