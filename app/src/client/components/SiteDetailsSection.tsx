import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { CompanyPicker } from "@/client/components/CompanyPicker";
import { useConfirm } from "@/client/components/useConfirm";
import { updateSite } from "@/serverFunctions/sites";

type Site = {
  code: string;
  name: string;
  companyId: string | null;
  place: string;
};

/** Manage page: the site's name, the company it belongs to and where it is. */
export function SiteDetailsSection({
  site,
  companies,
}: {
  site: Site;
  companies: { id: string; name: string }[];
}) {
  const router = useRouter();
  const { ask, confirmDialog } = useConfirm();
  const [name, setName] = useState(site.name);
  const [companyId, setCompanyId] = useState(site.companyId);
  const [place, setPlace] = useState(site.place);
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null);
  const changed =
    name.trim() !== site.name ||
    companyId !== site.companyId ||
    place.trim() !== site.place;
  async function save() {
    setNote(null);
    const to = companies.find((c) => c.id === companyId);
    if (companyId !== site.companyId) {
      const from = companies.find((c) => c.id === site.companyId);
      const yes = await ask({
        title: to
          ? `Put ${site.name} in ${to.name}?`
          : `Take ${site.name} out of ${from?.name ?? "its company"}?`,
        description:
          (to
            ? `Everyone with a ${to.name} company link will see this site and everything on it.`
            : "") +
          (from ? ` Links for ${from.name} stop showing it at once.` : ""),
        confirmLabel: to ? "Move site" : "Take it out",
      });
      if (!yes) return;
    }
    try {
      await updateSite({ data: { code: site.code, name, companyId, place } });
      await router.invalidate();
      setNote({ bad: false, text: "Saved." });
    } catch (e) {
      setNote({
        bad: true,
        text: e instanceof Error ? e.message : "That didn't work.",
      });
    }
  }
  return (
    <VStack gap={3}>
      {confirmDialog}
      <VStack gap={1}>
        <Heading level={2}>Site details</Heading>
        <Text type="supporting" color="secondary">
          The company groups this site with the client's other sites. Pick one
          or add a new one here; rename or remove them on the{" "}
          <a href="/companies" style={{ textDecoration: "underline" }}>
            Companies
          </a>{" "}
          page.
        </Text>
      </VStack>
      <Card padding={4}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <VStack gap={4}>
            <Grid columns={{ minWidth: 220, max: 3 }} gap={3}>
              <TextInput
                label="Site name"
                value={name}
                isRequired
                onChange={setName}
              />
              <CompanyPicker
                companies={companies}
                value={companyId}
                onChange={setCompanyId}
              />
              <TextInput
                label="Location"
                value={place}
                placeholder="e.g. Buckeye, AZ"
                isOptional
                onChange={setPlace}
              />
            </Grid>
            <HStack>
              <Button
                type="submit"
                variant="primary"
                label="Save details"
                isDisabled={!changed || name.trim().length < 2}
              />
            </HStack>
          </VStack>
        </form>
      </Card>
      {note && (
        <Banner status={note.bad ? "error" : "success"} title={note.text} />
      )}
    </VStack>
  );
}
