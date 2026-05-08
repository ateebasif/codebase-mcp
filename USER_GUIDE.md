# codebase-mcp User Guide

This guide shows how to:

- run Postgres (pgvector) and start the MCP server
- register codebases for indexing
- list projects and query indexed code
- connect this server to **Claude Desktop** or Cursor over SSE

## 1) Prerequisites

- [Bun](https://bun.sh/) installed
- **Docker** — used to run PostgreSQL with [pgvector](https://github.com/pgvector/pgvector) (see `docker-compose.yml` in this repo)
- **Ollama** running locally if you use the default embedder (`nomic-embed-text`)

Copy `.env.example` to `.env` and adjust as needed. Important variables:

- **`DATABASE_URL`** — default matches Docker Compose (`postgres://codebase:codebase@localhost:5433/codebase_mcp`). Change this if you use another Postgres host or port.
- **`PORT`** — HTTP port for the MCP server (default **3333**). The SSE URL is `http://localhost:<PORT>/sse`.
- **`EMBED_DIMS`** — must match your embedding model (default **768** for `nomic-embed-text`).

All project metadata, file index, chunks, and vectors live in **one PostgreSQL database** — there is no per-project SQLite file anymore.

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

## 3) Add a project for indexing

Use the **`register_project`** tool from your MCP client.

### Example payload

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

```bash
ollama pull nomic-embed-text
```

Confirm Ollama is running if you use **`EMBED_PROVIDER=ollama`**.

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
