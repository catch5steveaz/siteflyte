import { useEffect, useState, type RefObject } from "react";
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
 * Lets the form around the picker finish a company that was typed in but not added: calling it adds
 * the company and gives its id, or undefined when nothing was typed. It throws if that fails.
 */
export type TypedCompany = RefObject<(() => Promise<string | undefined>) | null>;

/**
 * Which company a site belongs to; null is none. A company that isn't on the list yet can be typed
 * in here: it is added to the Companies page right away, and picked.
 */
export function CompanyPicker({
  companies,
  value,
  onChange,
  typed: finish,
}: {
  companies: { id: string; name: string }[];
  value: string | null;
  onChange: (id: string | null) => void;
  typed?: TypedCompany;
}) {
  const router = useRouter();
  // With no company at all yet, there is only one to type in.
  const [adding, setAdding] = useState(companies.length === 0);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A company added in another tab shows up here on the way back, without a refresh.
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "visible") void router.invalidate();
    };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
    };
  }, [router]);

  const close = () => {
    setAdding(false);
    setName("");
    setError(null);
  };
  /** Adds the typed company, or finds it on the list, and picks it. */
  async function addTyped(text: string) {
    const same = companies.find((c) => c.name.toLowerCase() === text.toLowerCase());
    const id = same?.id ?? (await createCompany({ data: { name: text } })).id;
    // The page's own list has it before it is picked.
    if (!same) await router.invalidate();
    onChange(id);
    close();
    return id;
  }
  async function add() {
    if (busy) return;
    if (name.trim().length < 2) return setError("Type the company's name first.");
    setBusy(true);
    setError(null);
    try {
      await addTyped(name.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!finish) return;
    finish.current = async () =>
      adding && name.trim() ? addTyped(name.trim()) : undefined;
    return () => {
      finish.current = null;
    };
  });

  if (adding)
    return (
      // Enter adds the company; it must not send the site's form around this.
      <div
        onKeyDown={(e) => {
          if (e.key === "Escape" && companies.length > 0) {
            e.stopPropagation();
            e.preventDefault();
            close();
          }
          if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
          e.preventDefault();
          void add();
        }}
      >
        <VStack gap={2}>
          <TextInput
            label={companies.length === 0 ? "Company" : "New company name"}
            isOptional={companies.length === 0}
            value={name}
            placeholder="Type a name, e.g. BM Materials"
            hasAutoFocus={companies.length > 0}
            onChange={(v) => {
              setName(v);
              setError(null);
            }}
          />
          {/* The first company of all is simply saved with the form. */}
          {(companies.length > 0 || !finish) && (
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
          )}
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
