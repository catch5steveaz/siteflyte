import { useRouter } from "@tanstack/react-router";
import { Building2, MapPin, Pencil } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@astryxdesign/core/Dialog";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { CompanyPicker, type TypedCompany } from "@/client/components/CompanyPicker";
import { updateSite } from "@/serverFunctions/sites";

type Site = {
  code: string;
  name: string;
  companyId: string | null;
  place: string;
};
type Company = { id: string; name: string };

/** The way to a site in the bar: its company, then the site, then whatever is after it. */
export function SiteTrail({
  site,
  companies,
  children,
}: {
  site: Site;
  companies: Company[];
  children?: ReactNode;
}) {
  const company = companies.find((c) => c.id === site.companyId);
  return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      {company && (
        <>
          <Text color="secondary">/</Text>
          <Text maxLines={1}>{company.name}</Text>
        </>
      )}
      <Text color="secondary">/</Text>
      <Text weight="medium" maxLines={1}>
        {site.name}
      </Text>
      {children}
    </HStack>
  );
}

/** The top of the Manage page: whose site it is, its name and place, and Edit to change them. */
export function SiteHeading({
  site,
  companies,
  description,
  actions,
}: {
  site: Site;
  companies: Company[];
  description: string;
  actions: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const company = companies.find((c) => c.id === site.companyId);
  return (
    <>
      <HStack vAlign="start" gap={3} wrap="wrap">
        <StackItem size="fill">
          <VStack gap={2}>
            <HStack gap={3} vAlign="center" wrap="wrap">
              <Heading level={1}>{site.name}</Heading>
              <Button
                label="Edit"
                tooltip="Change the name, company or location"
                size="sm"
                icon={<Icon icon={Pencil} />}
                onClick={() => setEditing(true)}
              />
            </HStack>
            <HStack gap={3} vAlign="center" wrap="wrap">
              {company ? (
                <HStack gap={1.5} vAlign="center">
                  <Icon icon={Building2} size="sm" color="secondary" />
                  <Text weight="medium">{company.name}</Text>
                </HStack>
              ) : (
                <Button
                  label="Add company"
                  size="sm"
                  icon={<Icon icon={Building2} />}
                  onClick={() => setEditing(true)}
                />
              )}
              {site.place && (
                <HStack gap={1.5} vAlign="center">
                  <Icon icon={MapPin} size="sm" color="secondary" />
                  <Text color="secondary">{site.place}</Text>
                </HStack>
              )}
            </HStack>
            <Text type="supporting" color="secondary">
              {description}
            </Text>
          </VStack>
        </StackItem>
        <HStack vAlign="center" gap={2} wrap="wrap">
          {actions}
        </HStack>
      </HStack>
      <Dialog
        isOpen={editing}
        purpose="form"
        width={460}
        maxHeight="90dvh"
        onOpenChange={(open) => !open && setEditing(false)}
      >
        {editing && (
          <EditSite site={site} companies={companies} onClose={() => setEditing(false)} />
        )}
      </Dialog>
    </>
  );
}

function EditSite({
  site,
  companies,
  onClose,
}: {
  site: Site;
  companies: Company[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(site.name);
  const [companyId, setCompanyId] = useState(site.companyId);
  const [place, setPlace] = useState(site.place);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const typed: TypedCompany = useRef(null);
  const from = companies.find((c) => c.id === site.companyId);
  const to = companies.find((c) => c.id === companyId);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (name.trim().length < 2) return setError("Type the site's name first.");
    setError(null);
    setBusy(true);
    try {
      // A company typed in but not added yet is added now.
      const company = (await typed.current?.()) ?? companyId;
      await updateSite({ data: { code: site.code, name, companyId: company, place } });
      await router.invalidate();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work.");
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save}>
      <VStack gap={4}>
        <Heading level={2}>Edit site</Heading>
        <TextInput label="Site name" value={name} isRequired onChange={setName} />
        <CompanyPicker
          companies={companies}
          value={companyId}
          onChange={setCompanyId}
          typed={typed}
        />
        {companyId !== site.companyId && (from || to) && (
          <Banner
            status="info"
            title={
              to
                ? `Everyone with a ${to.name} company link will see this site.`
                : `Links for ${from?.name} will stop showing this site.`
            }
            description={
              to && from ? `Links for ${from.name} will stop showing it.` : undefined
            }
          />
        )}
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
            label={busy ? "Saving…" : "Save"}
            isDisabled={busy}
          />
          <Button type="button" label="Cancel" isDisabled={busy} onClick={onClose} />
        </HStack>
      </VStack>
    </form>
  );
}
