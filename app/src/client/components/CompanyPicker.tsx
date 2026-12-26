import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { createCompany } from "@/serverFunctions/companies";

const NONE = "none";
const NEW = "new";

/**
 * Which company a site belongs to; null is none. A company that isn't on the list yet can be typed
 * in here: it is added to the Companies page right away, and picked.
 */
export function CompanyPicker({
  companies,
  value,
  onChange,
}: {
  companies: { id: string; name: string }[];
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setAdding(false);
    setName("");
    setError(null);
  };
  async function add() {
    const typed = name.trim();
    if (busy) return;
    if (typed.length < 2) return setError("Type the company's name first.");
    setBusy(true);
    setError(null);
    try {
      const same = companies.find(
        (c) => c.name.toLowerCase() === typed.toLowerCase(),
      );
      const id = same?.id ?? (await createCompany({ data: { name: typed } })).id;
      // The page's own list has it before it is picked.
      if (!same) await router.invalidate();
      onChange(id);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  }

  if (adding)
    return (
      // Enter adds the company; it must not send the site's form around this.
      <div
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
          if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
          e.preventDefault();
          void add();
        }}
      >
        <VStack gap={2}>
          <TextInput
            label="New company name"
            value={name}
            placeholder="Type a name, e.g. BM Materials"
            hasAutoFocus
            onChange={(v) => {
              setName(v);
              setError(null);
            }}
          />
          <HStack gap={2}>
            <Button
              type="button"
              variant="primary"
              size="sm"
              label={busy ? "Adding…" : "Add company"}
              isDisabled={busy}
              onClick={() => void add()}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              label="Cancel"
              isDisabled={busy}
              onClick={close}
            />
          </HStack>
          {error && <Text type="supporting">{error}</Text>}
        </VStack>
      </div>
    );
  return (
    <Selector
      label="Company"
      value={value ?? NONE}
      options={[
        { value: NONE, label: "No company" },
        ...companies.map((c) => ({ value: c.id, label: c.name })),
        { value: NEW, label: "+ Add a new company" },
      ]}
      hasSearch={companies.length > 8}
      onChange={(v) => {
        if (v === NEW) setAdding(true);
        else onChange(!v || v === NONE ? null : v);
      }}
    />
  );
}
