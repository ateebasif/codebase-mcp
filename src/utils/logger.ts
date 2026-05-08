type Level = "info" | "warn" | "error" | "debug";

function formatContextBlock(context: Record<string, unknown>): string {
  let raw: string;
  try {
    raw = JSON.stringify(context, null, 2);
  } catch {
    raw = String(context);
  }
  if (!raw || raw === "{}") return "";
  const indented = raw
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
  return `\n${indented}`;
}

function formatFirstLine(level: Level, ts: string, message: string): string {
  switch (level) {
    case "error":
      return `❌ ${ts}  ERROR  ${message}`;
    case "warn":
      return `${ts}  ⚠️  WARN   ${message}`;
    case "info":
      return `${ts}  INFO   ${message}`;
    case "debug":
      return `${ts}  DEBUG  ${message}`;
    default:
      return `${ts}  LOG    ${message}`;
  }
}

function log(level: Level, message: string, context?: Record<string, unknown>) {
  const ts = new Date().toISOString();
  const line = formatFirstLine(level, ts, message);
  const body = context && Object.keys(context).length > 0 ? formatContextBlock(context) : "";
  const out = `${line}${body}`;
  const sink =
    level === "debug"
      ? console.log
      : level === "error"
        ? console.error
        : level === "warn"
          ? console.warn
          : console.log;
  sink(out);
}

export const logger = {
  info: (message: string, context?: Record<string, unknown>) => log("info", message, context),
  warn: (message: string, context?: Record<string, unknown>) => log("warn", message, context),
  error: (message: string, context?: Record<string, unknown>) => log("error", message, context),
  debug: (message: string, context?: Record<string, unknown>) => log("debug", message, context)
};
