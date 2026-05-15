# codebase-mcp User Guide

This guide shows how to:

- run Postgres (pgvector) and start the MCP server
- register **filesystem codebases** or **Notion hub pages** for indexing
- list projects and query indexed **code and documents**
- connect this server to **Claude Desktop** or Cursor over SSE

## 1) Prerequisites

- [Bun](https://bun.sh/) installed
- **Docker** — used to run PostgreSQL with [pgvector](https://github.com/pgvector/pgvector) (see `docker-compose.yml` in this repo)
- **Ollama** running locally if you use the default embedder (see `.env.example`: **`qwen3-embedding:4b`** by default; **`nomic-embed-text`** is documented there as a lighter alternative)

Copy `.env.example` to `.env` and adjust as needed. Important variables:

- **`DATABASE_URL`** — default matches Docker Compose (`postgres://codebase:codebase@localhost:5433/codebase_mcp`). Change this if you use another Postgres host or port.
- **`PORT`** — HTTP port for the MCP server (default **3333**). The SSE URL is `http://localhost:<PORT>/sse`.
- **`EMBED_MODEL`** / **`EMBED_DIMS`** — must match what Ollama returns for that model (defaults in `.env.example`: **2560** for `qwen3-embedding:4b`, **768** for `nomic-embed-text`). If you change dims after a project is indexed, the server will **re-embed** that project’s index to match.
- **`EMBED_BATCH_SIZE`** — texts embedded per Ollama request (default **20**). Increase modestly (e.g. **50**) if you want faster indexing and your GPU/RAM allows larger batches.
- **`MAX_DOC_FILE_SIZE_KB`** — separate size cap for **PDF / DOCX / PPTX** during the walk (larger than normal source files).
- **`NOTION_API_KEY`** — required only if you register a **Notion** hub page (`notion_page_id` or `path`: `notion::…`). See **§3 — Notion projects** below.
- **`NOTION_FETCH_DELAY_MS`**, **`NOTION_TIMEOUT_MS`**, **`NOTION_DEBUG_BLOCKS`** — optional tuning for Notion discovery (defaults and behavior are documented in **§3** and `.env.example`). — there is no per-project SQLite file anymore. In addition to source and text files, **`.pdf`**, **`.docx`**, and **`.pptx`** under the repo are indexed as document chunks (subject to ignore rules in `src/config.ts`).

## 2) Start the server

From this repository root:

```bash
bun install
cp .env.example .env
bun run db:up
bun run dev
```

- **`bun run db:up`** starts the Compose service that exposes Postgres on the host (default **5433** → container **5432**).
- **`bun run dev`** runs the MCP HTTP server with hot reload.

Keep this terminal open while you use Claude Desktop or Cursor. The server listens on HTTP (default **3333**) and exposes MCP over **SSE** at:

`http://localhost:3333/sse`

(Replace `3333` if you changed `PORT`.)

### Tools exposed by the server

Including but not limited to:

- `register_project`, `list_projects`, `set_active_project`, `remove_project`
- `ask_codebase`, `get_project_tree`, `read_file`, `search_files`, `reindex`
- `git_log`, `git_file_history`, `git_show_diff`

### About `read_file`

The **`read_file`** MCP tool loads text from the active project. For normal source files (for example `.ts`, `.md` that are not binary documents), it reads **live from disk** and can return a line range. For indexed office documents (`.pdf`, `.docx`, `.pptx`), it resolves the path in the database and returns **stored chunks** from the index (see `listIndexedDocumentChunks` in `src/db/queries.ts` and the handler in `src/tools/read.ts`). For **Notion-backed** projects, `read_file` also serves **indexed Notion pages** by `notion::<page_uuid>` or a unique breadcrumb substring—never live disk. Chunk windows and limits are described in that tool’s implementation.

## 3) Add a project for indexing

Use the **`register_project`** tool from your MCP client (Cursor or Claude Desktop). You can either **type a natural-language request in chat** (the assistant calls the tool for you) or **invoke the tool manually** and paste a JSON payload.

### Finding the absolute `path` (recommended)

`register_project` requires an **absolute** filesystem path to the **repository root** (the folder that usually contains `.git`, `package.json`, or your main source tree). Relative paths like `./my-app` or `~/code/my-app` may **not** work unless your client expands `~` before sending the tool argument.

**macOS or Linux — use the terminal**

1. Open Terminal (or your integrated terminal in the editor).
2. Change into the project folder:
   `cd /path/to/your/repo`
3. Print the current directory:
   `pwd`
4. Copy the full line of output (e.g. `/Users/you/projects/my-api`) and use that exact string as **`path`**.

**Windows — PowerShell**

1. `cd` into your repo root, e.g.
   `cd C:\Users\you\projects\my-api`
2. Run:
   `(Get-Location).Path`
3. Copy the printed path and use it as **`path`**.

**Windows — Command Prompt**

1. `cd` into your repo root.
2. Run:
   `echo %CD%`
3. Copy the result for **`path`**.

If the path contains **spaces** (e.g. `.../Personal Projects/my-app`), that is fine: pass the **whole** path as one string. In chat you can wrap it in backticks or quotes so the assistant does not split it.

---

### Register from chat (natural language)

In **Cursor** or **Claude Desktop**, once **codebase-mcp** is connected and **`bun run dev`** is running, you can describe what you want in plain English. The model should use the **`register_project`** tool with structured arguments.

**What to include in your message**

| Idea                 | What to tell the assistant                                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Human-readable label | A **`name`** string (e.g. `my-api`, `work-monorepo`). This becomes the project **slug** in the database (e.g. `my-api`).                             |
| Repo location        | **Filesystem:** the **`path`** from **`pwd`** (or Windows equivalents). **Notion:** **`notion_page_id`** (hub UUID) or **`path`** `notion::<uuid>` — see **Notion projects** below. |
| Embeddings backend   | Usually **`embed_provider`: `ollama`** (default). Other providers exist in the schema but are not fully implemented for embeddings in this repo yet. |

**Example prompts** (edit the path and name to match your machine):

```text
Please call the codebase-mcp tool register_project with:
- name: "my-api"
- path: "/Users/you/projects/my-api"
- embed_provider: "ollama"
```

```text
Register my repo for indexing. Project name: backend-service.
Absolute path (from pwd): /home/you/code/backend-service. Use Ollama for embeddings.
```

```text
Use register_project: name `codebase-mcp`, path `/Users/you/Downloads/codebase-mcp`, embed_provider ollama.
```

**After a successful register**

- You should see a short confirmation like **Registered and indexed project "…" (…)**.
- That project becomes the **active** project, so later **`ask_codebase`** calls can omit **`project`** unless you work with multiple repos.
- To **refresh** vectors after large local changes, ask for **`reindex`** with **`full`: true** (see **section 7 — Reindex a project** below).

If the assistant does not call the tool, say explicitly: _“Use the MCP tool `register_project` with the following arguments: …”_ or open the **tools** UI in your client and run **`register_project`** with the JSON in the next subsection.

---

### Example JSON payload (manual tool call)

If your client lets you paste arguments as JSON:

```json
{
  "name": "my-api",
  "path": "/absolute/path/to/my-api",
  "embed_provider": "ollama"
}
```

What happens automatically:

- A row is inserted in Postgres (`projects` table)
- Git availability is detected and stored (`git_repo_root`, `git_available`)
- A **full** index runs (walk files, chunk, embed, store in Postgres)
- The **active project** is set to this project’s id (slug), so later tools can omit `project` when you want to target it

For a shorter overview of the same flow, see the **[README](README.md)** section **Register a project from chat**.

### Notion projects (hub pages)

Register **`register_project`** with **either**:

- **`notion_page_id`**: UUID from the Notion page URL (dashes optional), **or**
- **`path`**: `notion::<same_uuid>` if your client only sends `path`.

Do **not** combine a filesystem **`path`** with **`notion_page_id`**.

**Setup**

1. Set **`NOTION_API_KEY`** in `.env` (secret from a [Notion integration](https://www.notion.so/my-integrations)).
2. **Share** the hub page (and any nested content you want indexed) with that integration.

**What gets indexed**

- **Child pages** under the hub.
- **Linked pages and databases** (`link_to_page` blocks).
- **Inline databases** and databases nested under **layout blocks** the crawler expands (for example **columns**, **toggles**, **callouts**). Deep **nested list rows** are not recursively walked (to limit API fan-out); put important databases as normal blocks under layouts.

Database **rows** become separate indexed pages: **property text** plus each row’s **Notion page body**. **URLs** (for example Google Docs in a Link column) appear as text/URLs only—the server **does not** download external document bodies.

### Notion indexing logs and timing

Indexing runs in **two phases**:

1. **Discovery** — walks blocks/pages/databases via the Notion API. Logs include **`notion.index.start`** and **`notion.index.walk_phase`** (reminder that the next stretch may have **no per-page lines**). When discovery finishes you’ll see **`notion.index.walk_complete`** (includes **`durationMs`** and counts) and **`notion.index.pages_found`**.
2. **Embed phase** — **`notion.index.page_begin`** logs once **per page** (always). **`notion.index.page`** (chunk counts) logs only if **`INDEX_PROGRESS_LOG=true`**. **`notion.index.complete`** ends the run.

**Env tuning** (see `.env.example`):

| Variable | Purpose |
| -------- | ------- |
| `NOTION_FETCH_DELAY_MS` | Delay between Notion requests during crawl (default **300**). |
| `NOTION_TIMEOUT_MS` | HTTP timeout per Notion request (default **120000** ms). |
| `NOTION_DEBUG_BLOCKS` | If `true`, logs **`notion.debug.root_block_types`** for the **root** hub page after crawl. |

If **`register_project`** runs again **while** indexing is already in progress, the server logs **`Index already running; waiting for existing run`** for the second call—let the first run finish instead of stacking registrations.

### Example JSON — Notion

```json
{
  "name": "my-notion-library",
  "notion_page_id": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
  "embed_provider": "ollama"
}
```

Equivalent using **`path`**:

```json
{
  "name": "my-notion-library",
  "path": "notion::xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  "embed_provider": "ollama"
}
```

## 4) Check project list

Call **`list_projects`** with an empty object:

```json
{}
```

You get registered projects with metadata (name, source path, embed config, git fields, `last_indexed_at`, etc.).

## 5) Switch active project (optional)

Call **`set_active_project`**:

```json
{
  "name": "my-api"
}
```

You can use either the display **name** or the slug **id**. After this, tools like `ask_codebase` can omit `project` when you want to use the active project.

## 6) Ask questions against indexed code

Call **`ask_codebase`**:

```json
{
  "query": "Where is JWT verification implemented?",
  "top_k": 8,
  "include_git": false
}
```

Optional fields:

- **`project`** — target a specific project instead of the active one
- **`language_filter`** — e.g. `ts`, `tsx`, `py`
- **`include_git`** — include git embeddings in retrieval results

**Query tips**

- **Implementation questions** (e.g. “How is `read_file` implemented?”) tend to surface **source files** first when those exist in the index.
- **Named files** in the query (e.g. `USER_GUIDE.md`, `src/db/queries.ts`) steer retrieval toward that path so in-file questions work better.
- **Large documents** (PDFs and office files) are retrieved by **semantic** chunk search like code; use `read_file` when you need the full text window for a path the model picked.

## 7) Reindex a project

Incremental reindex:

```json
{
  "full": false
}
```

Full reindex:

```json
{
  "full": true
}
```

Optional **`project`** argument (same pattern as other tools) if you are not using the active project.

## 8) Register with Claude Desktop (SSE / URL)

Claude Desktop connects to this server over **HTTP + SSE**. The server process **must be running** before you open Claude (or restart Claude after starting the server).

### Step 1 — Start backing services and the MCP server

```bash
bun run db:up
bun run dev
```

Confirm in the terminal that you see the SSE URL (e.g. `http://localhost:3333/sse`).

### Step 2 — Edit Claude Desktop’s MCP config

**macOS**

`~/Library/Application Support/Claude/claude_desktop_config.json`

**Windows**

`%APPDATA%\Claude\claude_desktop_config.json`

Create the file or folder if they do not exist. Use valid JSON (double quotes, trailing commas are **not** allowed).

### Step 3 — Add the URL-based MCP server

Merge or create an `mcpServers` entry. Example **minimal** config:

```json
{
  "mcpServers": {
    "codebase-mcp": {
      "url": "http://localhost:3333/sse"
    }
  }
}
```

If you already have other MCP servers, add `"codebase-mcp"` **inside** the existing `"mcpServers"` object — do not replace the whole file unless that is what you intend.

### Step 4 — Restart Claude Desktop

Fully quit Claude Desktop (not just close the window) and open it again.

### Step 5 — Confirm in Claude

In Claude Desktop, open **Settings → Developer** (or **Features → MCP**, depending on version) and check that **`codebase-mcp`** appears connected. Then try **`list_projects`** or **`register_project`** from the tools UI.

### Notes

- **Same machine:** `localhost` works because Claude Desktop and `bun run dev` both run on your computer.
- **Env vars:** `DATABASE_URL`, `OLLAMA_URL`, `EMBED_DIMS`, etc. apply to the **server process** only — set them in `.env` next to `bun run dev`, not inside `claude_desktop_config.json`.
- **Port in use:** If something else uses **3333**, change `PORT` in `.env` and use the matching URL in Claude’s config (e.g. `http://localhost:4000/sse`).

## 9) Connect to Cursor (optional)

In **Cursor → Settings → MCP**, add a server that uses the same SSE URL, for example:

```json
{
  "codebase-mcp": {
    "url": "http://localhost:3333/sse"
  }
}
```

(Exact UI path may vary slightly by Cursor version.)

## 10) Troubleshooting

### Database connection errors

- Run **`bun run db:up`** and wait until the container is healthy.
- Ensure **`DATABASE_URL`** matches your setup (default host port **5433** for this repo’s Compose file).

### Extension / schema

First startup runs `CREATE EXTENSION vector` and creates tables. The database user must be allowed to create extensions; the official **pgvector** Docker image is usually configured for this.

You may see Postgres **NOTICE** messages about **IVFFlat** indexes being built with little data — that is normal on an empty or small index.

### Embeddings

Pull the model that matches **`.env`**:

```bash
# Default in .env.example
ollama pull qwen3-embedding:4b
```

If you switched to **Nomic**:

```bash
ollama pull nomic-embed-text
```

Confirm Ollama is running if you use **`EMBED_PROVIDER=ollama`**. If indexing is slow, try raising **`EMBED_BATCH_SIZE`** in `.env` in small steps (watch for Ollama memory or timeouts). For long registers with little feedback, set **`INDEX_PROGRESS_LOG=true`** temporarily to see per-file progress on **filesystem** projects and **`notion.index.page`** lines on **Notion** projects after discovery completes.

### Notion indexing

- **Long silence after `notion.index.start`:** discovery can take many minutes on large hubs; **`notion.index.walk_complete`** reports **`durationMs`**. Increase **`NOTION_TIMEOUT_MS`** if you see request timeouts; adjust **`NOTION_FETCH_DELAY_MS`** if Notion rate-limits you.
- **`last_indexed_at` stays null:** indexing may still be running, or a second **`register_project`** hit **`Index already running; waiting for existing run`**—wait for **`notion.index.complete`** / **`Index complete`** in the server log.
- **Missing database or rows:** confirm the database is reachable from the hub via layouts/links (not only buried deep inside nested lists). Re-share pages with the integration and run **`reindex`** with **`full`: true**.

### Git tools

If git-related tools say the repo is unavailable, ensure the registered **`path`** is inside a git repository with commits, and that git metadata was detected at register time (you can **`reindex`** after fixing the repo).

### Claude Desktop does not show the server

- Confirm **`bun run dev`** is running and the log prints the SSE URL.
- Verify JSON in `claude_desktop_config.json` (no syntax errors; URL matches `PORT`).
- Fully restart Claude Desktop after editing the config.

### MCP request / tool logging

The server logs MCP activity to stdout so you can confirm the client is reaching the process and which tools run.

- **`mcp.sse.session_open` / `mcp.sse.session_close`** — new SSE connection (Claude or Cursor session id).
- **`mcp.rpc.in`** — each JSON-RPC request ( **`tools/call`** includes the tool name and truncated arguments so you still see bad payloads when validation fails before the handler runs). Default **minimal** mode only logs other methods by name; set **`MCP_LOG_LEVEL=full`** to log every method with full truncated params (noisy with frequent `tools/list` polling).
- **`mcp.tool.invoke` / `mcp.tool.ok` / `mcp.tool.failed` / `mcp.tool.exception`** — after input validation, the tool name, truncated arguments, duration, and success or error (including SDK “tool error” results and thrown exceptions).
- **`mcp.http.*`** — bad session, empty body, parse errors, 404 routes.

Optional: **`MCP_ARG_MAX_CHARS`** (default `8000`) limits how much of a string field is printed in logs.
