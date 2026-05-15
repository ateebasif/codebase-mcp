import { Client } from "@notionhq/client";

import { config } from "@/config";

let _client: Client | null = null;

export function getNotionClient(): Client {
  if (!_client) {
    if (!config.notionApiKey) throw new Error("NOTION_API_KEY is not set");
    _client = new Client({
      auth: config.notionApiKey,
      timeoutMs: config.notionTimeoutMs,
    });
  }
  return _client;
}
