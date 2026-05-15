# codebase-mcp

**Local RAG for your own repositories** — a small [Model Context Protocol](https://modelcontextprotocol.io) server that indexes **source code**, **office documents** (PDF, DOCX, PPTX), and optionally **Notion hub pages** (child pages, linked pages/databases, and databases in layouts) into **PostgreSQL + pgvector**, then answers natural-language questions with **semantic search**, file reads, grep-style search, and optional **git history** tools.

Think of it as _your_ codebase-aware assistant backend: you run it on your machine, point it at project folders, and connect **Cursor**, **Claude Desktop**, or any MCP client over **HTTP + SSE**.

---

## What you need

| Requirement                                     | Why                                                                                                                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **[Bun](https://bun.sh/)**                      | Runtime and package manager for this project.                                                                                                                                               |
| **Docker**                                      | Runs PostgreSQL 16 with the **pgvector** extension (`docker-compose.yml`).                                                                                                                  |
| **[Ollama](https://ollama.com/)** (recommended) | **Embeddings** use the Ollama embed API by default (see `.env.example`: **`qwen3-embedding:4b`** at **2560** dims). Pull: `ollama pull qwen3-embedding:4b`. For a lighter setup you can switch to **`nomic-embed-text`** + **`EMBED_DIMS=768`** (commented block in `.env.example`). |
| **Optional: chat model in Ollama**              | Only if `SUMMARY_ENABLED=true` in `.env` — file + project summaries call `/api/generate`. Example: `ollama pull llama3.2` (use the exact name from `ollama list`, often `llama3.2:latest`). |

**Note:** `EMBED_PROVIDER=openai` / `gemini` exist in config, but those embedders are **not implemented** in this repo yet. For day-to-day use, stay on **Ollama**.

---

## Quick start

From the repo root:

```bash
bun install
cp .env.example .env
# Edit .env if needed (defaults match docker-compose + local Ollama)

bun run db:up      # Postgres + pgvector on localhost:5433
bun run dev        # MCP server with hot reload (default port 3333)
```

1. Keep **`bun run dev`** running.
2. In your MCP client, add the server URL (**SSE**):
   `http://localhost:3333/sse`
   (Change the port if you set `PORT` in `.env`.)
3. **Register a repo** so it gets indexed — see **[Register a project from chat](#register-a-project-from-chat)** below (or [USER_GUIDE.md](USER_GUIDE.md) for JSON payloads).
4. Use **`ask_codebase`** to query indexed code, or **`list_projects`** to see what is registered.

### Claude Desktop

Claude Desktop speaks MCP over stdio by default. This server exposes MCP over **HTTP + SSE**, so use **[`mcp-remote`](https://www.npmjs.com/package/mcp-remote)** (via `npx`) to bridge stdio → your local server.

1. Start **`bun run dev`** so `http://localhost:3333/sse` is reachable (adjust host/port if you changed `PORT`).
2. Ensure **`npx`** is available (comes with [Node.js](https://nodejs.org/)).
3. Edit **Claude Desktop** config and add an entry under `mcpServers`. On macOS the file is usually:

   `~/Library/Application Support/Claude/claude_desktop_config.json`

4. Merge this block **inside** the existing `"mcpServers"` object (do not replace unrelated servers):

```json
"codebase-mcp": {
  "command": "npx",
  "args": [
    "-y",
    "mcp-remote",
    "http://localhost:3333/sse"
  ]
}
```

5. Restart Claude Desktop. If you change `PORT` in `.env`, update the URL in `args` to match.

More detail and Cursor examples: **[USER_GUIDE.md](USER_GUIDE.md)**.

First-time **Ollama** setup (match **`.env`** — defaults in `.env.example` use Qwen):

```bash
ollama pull qwen3-embedding:4b
# If you enable summaries in .env:
ollama pull llama3.2
```

If you use **`nomic-embed-text`** instead, run `ollama pull nomic-embed-text` and set **`EMBED_MODEL`** / **`EMBED_DIMS`** to the commented values in `.env.example`.

---

## Register a project from chat

Use the MCP tool **`register_project`**. The assistant in **Cursor** or **Claude Desktop** can call it when you describe what you want in natural language, as long as **codebase-mcp** is connected and the model chooses to use tools.

The tool expects:

| Field | What to pass |
| ----- | ------------ |
| **`name`** | Any label you like (e.g. `my-api`). It becomes a slug id like `my-api` in `list_projects`. |
| **`path`** | **Filesystem:** absolute path to the repo root. **Notion:** alternatively use `notion::<page_uuid>` (see below). |
| **`notion_page_id`** | **Notion only:** root hub page UUID from the Notion URL (dashes optional). Prefer this field when your client supports it. Requires **`NOTION_API_KEY`** in `.env`. |
| **`embed_provider`** | Optional. Omit or use `ollama` unless you know what you are doing. |

Provide **either** a filesystem repo **`path`** **or** Notion identifiers (**`notion_page_id`** and/or **`path`: `notion::…`**), not both.

**Paths must be absolute** for **filesystem** repos — not `~/project` or `./src` from the tool’s perspective unless your client expands them. Examples:

- **macOS / Linux:** `/Users/you/projects/my-api` or `/home/you/projects/my-api`
- **Windows:** `C:\Users\you\projects\my-api`

**Easy way to get the path:** open a terminal, `cd` into the project folder (the repo root), then run **`pwd`** and copy the output — use that string as `path` in chat or when calling `register_project`. On **Windows PowerShell**, `cd` into the folder and run **`(Get-Location).Path`** (or **`cd`** then **`echo %CD%`** in Command Prompt).

If the path contains **spaces**, keep the full path as one string (quotes in chat are fine; the tool receives the path as a single value).

### Notion hub page (instead of a filesystem repo)

Index a **Notion page as the workspace root**: the server discovers **child pages**, **linked pages/databases**, and **databases embedded in layouts** (for example multi-column sections), then chunks and embeds each page. Set **`NOTION_API_KEY`** and share the hub page (and anything you want crawled) with your Notion integration.

| Field | What to pass |
| ----- | ------------ |
| **`notion_page_id`** | Root page UUID from the URL (preferred when the tool schema exposes it). |
| **`path`** | Same UUID as `notion::<uuid>` if the client only sends `path`. |

**Linked external documents** (for example Google Docs behind a URL property) are **not** fetched—only Notion property text and blocks on the page are embedded. Logs, delays, and timeouts: **[USER_GUIDE.md — Notion projects](USER_GUIDE.md#notion-projects-hub-pages)** and **[Notion indexing logs](USER_GUIDE.md#notion-indexing-logs-and-timing)**.

### Example chat prompts you can paste

Ask the assistant to call **`register_project`** and give it the exact values (adjust the path):

```text
Register this repo with codebase-mcp: use register_project with
name "my-api" and path "/Users/you/code/my-api" and embed_provider "ollama".
```

```text
Index my project: register_project — name: `codebase-mcp`, path: `/Users/you/Downloads/codebase-mcp`, embed_provider: ollama.
```

After it succeeds, you should see a short confirmation like **Registered and indexed project …**. Then you can ask things like: *“Using ask_codebase, how is authentication handled?”* (optionally add *project `my-api`* if you use multiple projects).

To **refresh** an already registered repo after big changes, ask the assistant to run **`reindex`** with `full: true` for that project (or switch active project with **`set_active_project`** first).

---

## Environment (high level)

Copy **[.env.example](.env.example)** to `.env`. Important variables:

| Variable                     | Role                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`               | Postgres connection. Default matches Docker: `postgres://codebase:codebase@localhost:5433/codebase_mcp` |
| `PORT`                       | HTTP port for the MCP server (default `3333`). SSE path is `/sse`.                                      |
| `OLLAMA_URL`                 | Ollama base URL (default `http://localhost:11434`).                                                     |
| `EMBED_MODEL` / `EMBED_DIMS` | Must match what Ollama returns for that model (defaults in `.env.example`: `qwen3-embedding:4b` + `2560`). Changing dims after indexing requires a **reindex** (or wipe) so vectors match the DB column. |
| `EMBED_BATCH_SIZE`           | How many texts are embedded per Ollama request (default `20`). Raising it can speed indexing if your machine has headroom. |
| `EMBED_MAX_INPUT_TOKENS`     | Max tokens for the string sent to the embedder; oversized chunk bodies are split into multiple rows.   |
| `MAX_FILE_SIZE_KB` / `MAX_DOC_FILE_SIZE_KB` | Caps during the file walk: normal sources vs **PDF / DOCX / PPTX** (larger default for docs). |
| `SUMMARY_ENABLED`            | `true` = Ollama generates short file + project summaries at index time (slower, richer context).        |
| `SUMMARY_MODEL`              | Chat model for summaries — must match a name from `ollama list` (e.g. `llama3.2:latest`).               |
| `INDEX_PROGRESS_LOG`         | `true` = verbose filesystem indexing (per-file / git lines). For **Notion**, also logs **`notion.index.page`** after discovery (chunk counts per page). |
| `NOTION_API_KEY`             | Required for Notion projects. Create an integration at [notion.so/my-integrations](https://www.notion.so/my-integrations) and invite it to the hub page. |
| `NOTION_FETCH_DELAY_MS`      | Pause between Notion API calls during crawl/index (default **300**). Lower only if you accept rate-limit risk. |
| `NOTION_TIMEOUT_MS`          | HTTP timeout per Notion request (default **120000** ms). Raise if large pages fail while indexing. |
| `NOTION_DEBUG_BLOCKS`        | `true` = log **`notion.debug.root_block_types`** (block type counts on the **root** hub page after crawl). |

Full comments live in `.env.example`.

---

## NPM scripts

| Command                                 | Purpose                                                                 |
| --------------------------------------- | ----------------------------------------------------------------------- |
| `bun run dev`                           | Start server with hot reload.                                           |
| `bun run start`                         | Start server without watch.                                             |
| `bun run db:up` / `db:down` / `db:logs` | Docker Compose helpers for Postgres.                                    |
| `bun run db:wipe`                       | Truncate app data in Postgres (needs `--yes` or `WIPE_DB_CONFIRM=yes`). |
| `bun run build`                         | Bundle to `dist/` for Bun.                                              |
| `bun run typecheck` / `lint`            | TypeScript + ESLint.                                                    |
| `bun run verify:indexing`               | Optional smoke test (index + retrieval + summary staleness).          |
| `bun run verify:document-retrieval`     | Smoke test for indexed **PDF/DOCX/PPTX** paths and `read_file` behavior. |
| `bun run verify:notion-index`           | Optional smoke for Notion-backed indexing (requires Notion + DB in `.env`). |

---

## MCP tools (overview)

| Area         | Tools                                                                       |
| ------------ | --------------------------------------------------------------------------- |
| Projects     | `register_project`, `list_projects`, `set_active_project`, `remove_project` |
| RAG / search | `ask_codebase`, `reindex`, `search_files`, `get_project_tree`, `read_file`  |
| Git          | `git_log`, `git_file_history`, `git_show_diff`                              |

`read_file` reads **live disk** for normal source files; for indexed **PDF / DOCX / PPTX** and **Notion** pages it returns **stored chunks** from the database (see [USER_GUIDE.md](USER_GUIDE.md)).

After `register_project`, that project becomes the **active** project unless you switch with `set_active_project`. Many tools accept an optional `project` argument.

---

## How indexing works (short)

- **Filesystem projects:** files are walked (ignore rules in [`src/config.ts`](src/config.ts)), **chunked** (TypeScript-aware where possible), and **embedded** into pgvector.
- **Notion projects:** a **discovery** phase walks the Notion graph (pages / databases / layouts), then each page is parsed and embedded—see [USER_GUIDE.md — Notion indexing logs](USER_GUIDE.md#notion-indexing-logs-and-timing).
- **Office documents** (`.pdf`, `.docx`, `.pptx`) are text-extracted, chunked, and stored like other indexed content; `read_file` on those paths returns **stored chunks** from the DB (see [`USER_GUIDE.md`](USER_GUIDE.md) — About `read_file`).
- Chunks store a **context header** (project, file, symbol, line range) in the text that gets embedded, which improves retrieval quality.
- **`ask_codebase`** retrieval favors **implementation** hits for “how is X implemented?” style questions and can bias toward a **named file** when your query mentions a path or filename (e.g. questions about `USER_GUIDE.md`).
- Optional **summaries** enrich project and file metadata when `SUMMARY_ENABLED=true`.
- High-dimensional embeddings (e.g. **2560**) are stored as **`halfvec`** in Postgres when supported so **IVFFlat** cosine indexes remain valid; see [`src/db/embedding-pg-type.ts`](src/db/embedding-pg-type.ts).

More detail: **[indexing-shipped-prd.md](indexing-shipped-prd.md)** (as-built behavior and limitations).

---

## Docs

- **[USER_GUIDE.md](USER_GUIDE.md)** — step-by-step: Cursor / Claude Desktop MCP config, tool examples, **Notion hub registration**, troubleshooting.
- **[indexing-shipped-prd.md](indexing-shipped-prd.md)** — indexing pipeline, summarizer behavior, verification notes.
