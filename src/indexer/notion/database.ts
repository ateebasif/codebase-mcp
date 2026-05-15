import type { ParsedDocBlock } from "@/indexer/parsers/types";

export async function parseDatabaseRow(
  _pageId: string,
  properties: Record<string, unknown>,
  breadcrumb: string,
  rowIndex: number,
): Promise<ParsedDocBlock> {
  const lines: string[] = [];

  for (const [propName, prop] of Object.entries(properties)) {
    const value = extractPropertyValue(prop);
    if (value) lines.push(`${propName}: ${value}`);
  }

  return {
    content: lines.join("\n"),
    name: breadcrumb.split(" > ").pop() ?? breadcrumb,
    line_start: rowIndex,
    line_end: rowIndex,
  };
}

function extractPropertyValue(prop: unknown): string {
  if (!prop || typeof prop !== "object") return "";
  const p = prop as Record<string, unknown>;
  switch (p.type) {
    case "title":
      return joinPlainText(p.title);
    case "rich_text":
      return joinPlainText(p.rich_text);
    case "select":
      return (p.select as { name?: string } | null)?.name ?? "";
    case "multi_select":
      return ((p.multi_select as Array<{ name?: string }> | undefined) ?? [])
        .map((s) => s.name ?? "")
        .filter(Boolean)
        .join(", ");
    case "date":
      return (p.date as { start?: string } | null)?.start ?? "";
    case "checkbox":
      return p.checkbox ? "Yes" : "No";
    case "number":
      return p.number != null ? String(p.number) : "";
    case "url":
      return (p.url as string | null) ?? "";
    case "email":
      return (p.email as string | null) ?? "";
    case "phone_number":
      return (p.phone_number as string | null) ?? "";
    case "formula":
      return extractPropertyValue(p.formula);
    case "status":
      return (p.status as { name?: string } | null)?.name ?? "";
    case "people":
      return ((p.people as Array<{ name?: string }> | undefined) ?? [])
        .map((person) => person.name ?? "")
        .filter(Boolean)
        .join(", ");
    case "files":
      return formatFilesProperty(p.files);
    case "relation":
      return formatRelationProperty(p.relation);
    case "rollup":
      return formatRollupProperty(p.rollup);
    default:
      return "";
  }
}

function formatFilesProperty(files: unknown): string {
  if (!Array.isArray(files)) return "";
  const parts: string[] = [];
  for (const item of files) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (o.type === "external" && o.external && typeof o.external === "object") {
      const url = (o.external as { url?: string }).url;
      if (url) parts.push(url);
    }
    if (o.type === "file" && o.file && typeof o.file === "object") {
      const url = (o.file as { url?: string }).url;
      if (url) parts.push(url);
    }
  }
  return parts.join("\n");
}

function formatRelationProperty(relation: unknown): string {
  if (!Array.isArray(relation)) return "";
  return relation
    .map((r) => {
      if (r && typeof r === "object" && "id" in r && typeof (r as { id: unknown }).id === "string") {
        return (r as { id: string }).id;
      }
      return "";
    })
    .filter(Boolean)
    .join(", ");
}

function formatRollupProperty(rollup: unknown): string {
  if (!rollup || typeof rollup !== "object") return "";
  const r = rollup as Record<string, unknown>;
  const rt = r.type as string | undefined;
  if (!rt) return "";

  switch (rt) {
    case "number":
      return r.number != null ? String(r.number) : "";
    case "date":
      return (r.date as { start?: string } | null)?.start ?? "";
    case "string":
      return typeof r.string === "string" ? r.string : "";
    case "array":
      if (!Array.isArray(r.array)) return "";
      return r.array
        .map((item) => extractPropertyValue(item))
        .filter(Boolean)
        .join("; ");
    default:
      return "";
  }
}

function joinPlainText(richText: unknown): string {
  if (!Array.isArray(richText)) return "";
  return richText.map((t) => (t as { plain_text?: string }).plain_text ?? "").join("");
}
