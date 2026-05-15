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
  embedModel: process.env.EMBED_MODEL ?? "qwen3-embedding:4b",
  embedDims: Number(process.env.EMBED_DIMS ?? 2560),
  embedBatchSize: Number(process.env.EMBED_BATCH_SIZE ?? 20),
  embedMaxInputTokens: Number(process.env.EMBED_MAX_INPUT_TOKENS ?? 7000),
  ollamaUrl: process.env.OLLAMA_URL ?? "http://localhost:11434",
  openaiApiKey: process.env.OPENAI_API_KEY ?? "",
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  chunkMaxTokens: Number(process.env.CHUNK_MAX_TOKENS ?? 600),
  chunkMinTokens: Number(process.env.CHUNK_MIN_TOKENS ?? 10),
  maxFileSizeKb: Number(process.env.MAX_FILE_SIZE_KB ?? 500),
  maxDocFileSizeKb: Number(process.env.MAX_DOC_FILE_SIZE_KB ?? 15_000),
  topKDefault: Number(process.env.TOP_K_DEFAULT ?? 8),
  gitMaxCommits: Number(process.env.GIT_MAX_COMMITS ?? 500),
  gitMaxDiffBytes: Number(process.env.GIT_MAX_DIFF_BYTES ?? 50_000),
  gitIndexDiffs: process.env.GIT_INDEX_DIFFS !== "false",
  watchEnabled: process.env.WATCH_ENABLED !== "false",
  watchDebounceMs: Number(process.env.WATCH_DEBOUNCE_MS ?? 2_000),
  startupIndex: process.env.STARTUP_INDEX === "true",
  port: Number(process.env.PORT ?? 3333),
  /** When true, emit per-file / git progress logs during indexing (server logs only). */
  indexProgressLog: process.env.INDEX_PROGRESS_LOG === "true",
  /** Opt-in: set SUMMARY_ENABLED=true to call Ollama for file/project summaries at index time. */
  summaryEnabled: process.env.SUMMARY_ENABLED === "true",
  summaryModel: process.env.SUMMARY_MODEL ?? "llama3.2:latest",

  notionApiKey: process.env.NOTION_API_KEY ?? "",
  notionFetchDelayMs: Number(process.env.NOTION_FETCH_DELAY_MS ?? 300),
  notionTimeoutMs: Number(process.env.NOTION_TIMEOUT_MS ?? 120_000),
  /** Log aggregated block types seen on the root Notion page during crawl (server logs only). */
  notionDebugBlocks: process.env.NOTION_DEBUG_BLOCKS === "true",

  ignorePatterns: [
    // Version control
    ".git",

    // JS/TS — dependencies & output
    "node_modules",
    "dist",
    "build",
    "out",
    ".next",
    ".nuxt",
    ".svelte-kit",
    ".vite",
    ".parcel-cache",
    ".cache",
    ".turbo",
    "storybook-static",
    ".tsbuildinfo",
    "*.tsbuildinfo",
    "*.d.ts.map",
    "*.min.js",
    "*.map",

    // Lock files & logs
    "*.lock",
    "*.log",

    // Environment
    ".env",
    ".env.*",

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
    "*.node",
    "*.wasm",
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

    // Coverage & test output
    "coverage",

    // Framework/tooling output
    "next-env.d.ts",

    // Deployment & hosting
    ".vercel",
    ".expo",
    ".expo-shared",
    ".firebase",
    "firebase-debug.log",
    "firestore-debug.log",
    "ui-debug.log",
    "**/functions/lib",

    // React Native / Expo
    "android",
    "ios",
    "*.jsbundle",
    "*.hbc",
    "metro-cache",
    ".metro-cache",
    "__generated__",

    // Flutter
    ".dart_tool",
    ".dart_tool/flutter_gen",
    ".flutter-plugins",
    ".flutter-plugins-dependencies",
    ".fvm",
    "*.freezed.dart",
    "*.g.dart",
    "*.gr.dart",
    "*.config.dart",
    "*.dill",
    "*.snapshot",
    "linux",
    "macos",
    "windows",
    "web",

    // Misc
    "tmp",
    "temp",
    ".DS_Store",
    "Thumbs.db",
  ],
} as const;
