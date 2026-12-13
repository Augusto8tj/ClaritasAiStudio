// /src/services/utils/sanitize-data.ts

/**
 * Recursively sanitizes objects for JSON / Google Sheets persistence:
 * - Removes `undefined` properties and function values
 * - Replaces `NaN` / `Infinity` / `-Infinity` with `null`
 * - Converts `Date` instances to ISO strings
 */
export function sanitizeData<T>(value: T): T {
  if (value === null || value === undefined) {
    return null as unknown as T;
  }

  if (typeof value === 'number') {
    return (Number.isFinite(value) ? value : null) as unknown as T;
  }

  if (typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString() as unknown as T;
  }

  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined && typeof item !== 'function')
      .map((item) => sanitizeData(item)) as unknown as T;
  }

  if (typeof value === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val === undefined || typeof val === 'function') continue;
      cleaned[key] = sanitizeData(val);
    }
    return cleaned as T;
  }

  return value;
}
