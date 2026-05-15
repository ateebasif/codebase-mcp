export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function extractPageTitle(properties: Record<string, unknown>): string {
  for (const key of ["Name", "Title", "title", "name"]) {
    const prop = properties[key] as Record<string, unknown> | undefined;
    if (!prop) continue;
    const titleArr = prop.title as Array<{ plain_text?: string }> | undefined;
    if (titleArr?.[0]?.plain_text) return titleArr[0].plain_text;
    const richArr = prop.rich_text as Array<{ plain_text?: string }> | undefined;
    if (richArr?.[0]?.plain_text) return richArr[0].plain_text;
  }
  for (const prop of Object.values(properties)) {
    const p = prop as Record<string, unknown>;
    if (p?.type === "title") {
      const titleArr = p.title as Array<{ plain_text?: string }> | undefined;
      if (titleArr?.[0]?.plain_text) return titleArr[0].plain_text;
    }
  }
  return "Untitled";
}
