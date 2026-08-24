const SENSITIVE_KEY =
  /^(?:authorization|proxy-authorization|cookie|set-cookie|password|passphrase|secret|token|access[_-]?token|refresh[_-]?token|api[_-]?key|session|sessionid|session_id|credential|credentials)$/i;

function sanitizedJsonValue(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => sanitizedJsonValue(item, seen));
  if (!value || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";

  seen.add(value);
  const sanitized = Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !SENSITIVE_KEY.test(key))
      .map(([key, item]) => [key, sanitizedJsonValue(item, seen)]),
  );
  seen.delete(value);
  return sanitized;
}

export function downloadJson(filename: string, value: unknown): void {
  const json = JSON.stringify(sanitizedJsonValue(value, new WeakSet()), null, 2);
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  anchor.href = url;
  anchor.download = filename.toLowerCase().endsWith(".json") ? filename : `${filename}.json`;
  window.document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
}

export function jsonFilename(prefix: string, date = new Date()): string {
  const safePrefix =
    prefix
      .toLocaleLowerCase("id-ID")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "omega-data";
  return `${safePrefix}-${date.toISOString().slice(0, 10)}.json`;
}
