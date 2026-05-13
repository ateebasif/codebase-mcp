/**
 * Documents project-summary vs embedding timing (no network).
 * Staleness case: pre-loop summarizeProject fails; post-loop succeeds → DB has summary
 * but chunk rows were already embedded without that text in the header line.
 */
import fs from "node:fs";
import path from "node:path";

const indexerPath = path.join(process.cwd(), "src/indexer/index.ts");
const src = fs.readFileSync(indexerPath, "utf8");

const fileLoopAt = src.indexOf("for (const file of files)");
const needle = "await summarizeProject(";
const sum1 = src.indexOf(needle);
const sum2 = src.indexOf(needle, sum1 + needle.length);
const preLoopSummary = sum1 !== -1 && sum1 < fileLoopAt;
const postLoopSummary = sum2 !== -1 && sum2 > fileLoopAt;

const report = {
  indexerPath,
  preLoopProjectSummaryBeforeFileLoop: preLoopSummary,
  postLoopProjectSummaryAfterFileLoop: postLoopSummary,
  summarizeProjectCallSites: (src.match(/await summarizeProject\(/g) ?? []).length,
  stalenessScenario:
    "If the first summarizeProject block fails (Ollama down, invalid JSON) but the trailing block succeeds after indexing files, projects.summary is updated while file_chunks.content embeddings were built with headProject.summary still empty in buildChunkEmbedContent.",
  mitigation: "Run reindex with full=true once project summaries are stable so vectors match header text.",
  retrievalNote:
    "retrieve() still prepends project.summary in context_prefix even when chunk vectors omit it from the embedded string."
};

console.log(JSON.stringify(report, null, 2));

if (!preLoopSummary || !postLoopSummary) process.exit(1);
