import { Selector } from "@astryxdesign/core/Selector";

const NONE = "none";

/** Which company a site belongs to; null is none. Companies are added on the Companies page. */
export function CompanyPicker({
  companies,
  value,
  onChange,
}: {
  companies: { id: string; name: string }[];
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  return (
    <Selector
      label="Company"
      value={value ?? NONE}
      options={[
        { value: NONE, label: "No company" },
        ...companies.map((c) => ({ value: c.id, label: c.name })),
      ]}
      hasSearch={companies.length > 8}
      onChange={(v) => onChange(!v || v === NONE ? null : v)}
    />
  );
}
