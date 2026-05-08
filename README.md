# codebase-mcp

Local RAG MCP server for querying codebases in natural language.

## Requirements

- [Bun](https://bun.sh/)
- Docker (for PostgreSQL + [pgvector](https://github.com/pgvector/pgvector))
- Ollama running locally (default embedder)

## Quick Start

```bash
bun install
cp .env.example .env
bun run db:up
bun run dev
```

This starts an HTTP server (default **3333**) with MCP SSE at `http://localhost:3333/sse`. Configure Claude or Cursor with that URL while this process is running.

The Compose service `codebase-db` exposes Postgres on **localhost:5433** by default; override `DATABASE_URL` in `.env` if you run Postgres differently.

## Tools

- `register_project`
- `list_projects`
- `set_active_project`
- `remove_project`
- `ask_codebase`
- `get_project_tree`
- `read_file`
- `search_files`
- `reindex`
- `git_log`
- `git_file_history`
- `git_show_diff`
