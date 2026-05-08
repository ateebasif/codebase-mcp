import os from "node:os";
import path from "node:path";

function expandDataDir(dir: string): string {
  if (dir.startsWith("~/")) return path.join(os.homedir(), dir.slice(2));
  return dir;
}

export const config = {
  databaseUrl:
    process.env.DATABASE_URL ??
    "postgres://codebase:codebase@localhost:5433/codebase_mcp",
  dataDir: expandDataDir(
    process.env.DATA_DIR ?? path.join(os.homedir(), ".codebase-mcp"),
  ),
  embedProvider: process.env.EMBED_PROVIDER ?? "ollama",
  embedModel: process.env.EMBED_MODEL ?? "nomic-embed-text",
  embedDims: Number(process.env.EMBED_DIMS ?? 768),
  embedBatchSize: Number(process.env.EMBED_BATCH_SIZE ?? 20),
  ollamaUrl: process.env.OLLAMA_URL ?? "http://localhost:11434",
  openaiApiKey: process.env.OPENAI_API_KEY ?? "",
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  chunkMaxTokens: Number(process.env.CHUNK_MAX_TOKENS ?? 600),
  chunkMinTokens: Number(process.env.CHUNK_MIN_TOKENS ?? 10),
  maxFileSizeKb: Number(process.env.MAX_FILE_SIZE_KB ?? 500),
  topKDefault: Number(process.env.TOP_K_DEFAULT ?? 8),
  gitMaxCommits: Number(process.env.GIT_MAX_COMMITS ?? 500),
  gitMaxDiffBytes: Number(process.env.GIT_MAX_DIFF_BYTES ?? 50_000),
  gitIndexDiffs: process.env.GIT_INDEX_DIFFS !== "false",
  watchEnabled: process.env.WATCH_ENABLED !== "false",
  watchDebounceMs: Number(process.env.WATCH_DEBOUNCE_MS ?? 2_000),
  port: Number(process.env.PORT ?? 3333),
  // ignorePatterns: [
  //   "node_modules",
  //   ".git",
  //   "dist",
  //   "build",
  //   ".next",
  //   ".nuxt",
  //   "coverage",
  //   ".turbo",
  //   "*.lock",
  //   "*.log",
  //   "*.min.js",
  //   "*.map",
  //   ".env",
  //   ".env.*",
  // ],

  ignorePatterns: [
    // existing...
    "node_modules",
    ".git",
    "dist",
    "build",
    ".next",
    ".nuxt",
    "coverage",
    ".turbo",
    "*.lock",
    "*.log",
    "*.min.js",
    "*.map",
    ".env",
    ".env.*",
    ".node",
    ".wasm",

    // Binary & compiled
    "*.exe",
    "*.dll",
    "*.so",
    "*.dylib",
    "*.bin",
    "*.out",
    "*.o",
    "*.a",
    "*.lib",
    "*.pyc",
    "__pycache__",

    // Media & assets
    "*.png",
    "*.jpg",
    "*.jpeg",
    "*.gif",
    "*.webp",
    "*.ico",
    "*.svg",
    "*.mp4",
    "*.mp3",
    "*.wav",
    "*.pdf",
    "*.zip",
    "*.tar",
    "*.gz",
    "*.rar",

    // Fonts
    "*.ttf",
    "*.otf",
    "*.woff",
    "*.woff2",
    "*.eot",

    // DB & data dumps
    "*.sqlite",
    "*.sqlite3",
    "*.db",
    "*.sql",

    // Framework/tooling output
    ".cache",
    ".parcel-cache",
    ".vite",
    ".svelte-kit",
    "out",
    "storybook-static",
    ".expo",
    ".vercel",

    // Firebase
    ".firebase",
    "firebase-debug.log",
    "firestore-debug.log",
    "ui-debug.log",
    // Compiled Cloud Functions output (index TS source instead)
    "**/functions/lib",

    // Misc
    "*.tsbuildinfo",
    "*.d.ts.map",
    "tmp",
    "temp",
    ".DS_Store",
    "Thumbs.db",
  ],
} as const;
