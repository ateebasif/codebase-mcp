import postgres from "postgres";

import { config } from "@/config";

let _sql: postgres.Sql | null = null;

export function getDb(): postgres.Sql {
  if (!_sql) {
    _sql = postgres(config.databaseUrl, {
      max: 10,
      idle_timeout: 30,
      connect_timeout: 10
    });
  }
  return _sql;
}

export async function closeDb(): Promise<void> {
  if (_sql) {
    await _sql.end({ timeout: 5 });
    _sql = null;
  }
}
