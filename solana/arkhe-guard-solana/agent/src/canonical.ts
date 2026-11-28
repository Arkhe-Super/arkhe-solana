// Minimal RFC 8785 / JCS canonical JSON serializer matching Rust checkpoint_payload.
export function jcs(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError("non-finite number in canonical JSON");
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map(jcs).join(",") + "]";
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return (
      "{" +
      keys
        .filter((k) => record[k] !== undefined)
        .map((k) => JSON.stringify(k) + ":" + jcs(record[k]))
        .join(",") +
      "}"
    );
  }
  throw new TypeError(`unsupported canonical JSON type: ${typeof value}`);
}
