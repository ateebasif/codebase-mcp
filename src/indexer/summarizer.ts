import { config } from "@/config";
import type { EmbedderProvider } from "@/embedder/types";

async function ollamaGenerate(
  prompt: string,
  options?: { formatJson?: boolean },
): Promise<string | null> {
  const body: Record<string, unknown> = {
    model: config.summaryModel,
    prompt,
    stream: false,
  };
  if (options?.formatJson) body.format = "json";

  const res = await fetch(`${config.ollamaUrl}/api/generate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { response?: string };
  const out = data.response?.trim();
  return out && out.length > 0 ? out : null;
}

function parseProjectSummaryJson(raw: string): {
  summary: string;
  techStack: string[];
  mainFeatures: string[];
} | null {
  const tryParse = (s: string): unknown => {
    const t = s.trim();
    try {
      return JSON.parse(t);
    } catch {
      const jsonMatch = t.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return null;
      return JSON.parse(jsonMatch[0]);
    }
  };

  let parsed: unknown;
  try {
    parsed = tryParse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const o = parsed as Record<string, unknown>;
  const summaryRaw = o.summary;
  const summary = typeof summaryRaw === "string" ? summaryRaw.trim() : "";
  if (!summary) return null;
  const badSummary =
    /^2-3 sentences describing the project$/i.test(summary) ||
    /^primary languages\/frameworks$/i.test(summary);
  if (badSummary) return null;
  const techStackRaw = o.techStack ?? o.tech_stack;
  const mainFeatRaw = o.mainFeatures ?? o.main_features;
  const techStack = Array.isArray(techStackRaw)
    ? techStackRaw.map(String).filter(Boolean)
    : [];
  const mainFeatures = Array.isArray(mainFeatRaw)
    ? mainFeatRaw.map(String).filter(Boolean)
    : [];
  const templateEcho =
    techStack.length === 1 &&
    /^primary languages\/frameworks$/i.test(techStack[0] ?? "") &&
    mainFeatures.length === 1 &&
    /^2-5 short bullet phrases$/i.test(mainFeatures[0] ?? "");
  if (templateEcho) return null;
  return { summary, techStack, mainFeatures };
}

/** False for empty or legacy template-echo values stored before prompt fixes. */
export function isUsableProjectSummary(summary: string | null | undefined): boolean {
  const t = summary?.trim();
  if (!t) return false;
  if (/^2-3 sentences describing the project$/i.test(t)) return false;
  if (/^primary languages\/frameworks$/i.test(t)) return false;
  return true;
}

/** Summaries use Ollama `/api/generate` when the active embed provider is `ollama`; otherwise skipped. */
export async function summarizeFile(
  _filePath: string,
  fileContent: string,
  exports: string[],
  embedder: EmbedderProvider
): Promise<string | null> {
  if (!config.summaryEnabled) return null;
  if (embedder.providerName !== "ollama") return null;

  const prompt = `In one sentence, describe what this file does and what it exports.
File: ${_filePath}
Exports: ${exports.join(", ")}

${fileContent.slice(0, 2000)}

One sentence description:`;

  return ollamaGenerate(prompt);
}

export async function summarizeProject(
  projectName: string,
  fileTree: string,
  sampleFiles: string[],
  embedder: EmbedderProvider
): Promise<{ summary: string; techStack: string[]; mainFeatures: string[] } | null> {
  if (!config.summaryEnabled) return null;
  if (embedder.providerName !== "ollama") return null;

  const samplesBlock = sampleFiles
    .map((s, i) => `--- sample ${i + 1} ---\n${s.slice(0, 4000)}`)
    .join("\n\n");

  const prompt = `You are analyzing a software project named "${projectName}".

File tree:
${fileTree}

Excerpts from key files:
${samplesBlock}

Reply with ONLY one JSON object (no markdown fences). Keys and constraints:
- "summary": a string of 2-3 sentences describing what this codebase does (concrete facts from the tree and excerpts only).
- "techStack": a JSON array of strings naming real languages, runtimes, or frameworks you see (e.g. "TypeScript", "Bun", "PostgreSQL"); omit generic placeholders.
- "mainFeatures": a JSON array of 2-5 short strings naming real capabilities or domains (e.g. "MCP tools", "vector search"); omit generic placeholders.

Do not copy instruction text or schema descriptions into the values. Every value must be specific to "${projectName}".`;

  let raw = await ollamaGenerate(prompt, { formatJson: true });
  let meta = raw ? parseProjectSummaryJson(raw) : null;
  if (!meta) {
    raw = await ollamaGenerate(prompt, undefined);
    meta = raw ? parseProjectSummaryJson(raw) : null;
  }
  return meta;
}
