const credentialHint =
  /authorization|bearer|cookie|credential|password|passwd|secret|token|signature|api[\s_-]?key|private[\s_-]?key|akia[a-z0-9]{16}|asia[a-z0-9]{16}|https?:\/\//i;
const mediaTypes = new Set([
  'application/json',
  'application/x-www-form-urlencoded',
  'multipart/form-data',
  'text/plain',
]);

// Project selected diagnostic fields, rather than logging the entire Express request.
export function developmentDiagnostics(
  request: unknown,
  exception: unknown,
  statusCode: number,
) {
  const source = asRecord(request);
  const headers = asRecord(source.headers);
  const query = asRecord(source.query);
  const body = asRecord(source.body);
  const contentType =
    typeof headers['content-type'] === 'string'
      ? headers['content-type'].split(';', 1)[0].trim().toLowerCase()
      : undefined;

  return {
    // Client errors can echo malformed input, so only preview server-error messages.
    exceptionMessage:
      statusCode >= 500 && exception instanceof Error
        ? preview(exception.message)
        : undefined,
    headers: {
      contentType:
        contentType && mediaTypes.has(contentType) ? contentType : undefined,
      contentLength: unsignedInteger(headers['content-length']),
    },
    query: {
      limit: unsignedInteger(query.limit),
      category: categorySlug(query.category),
      hasCursor: query.cursor !== undefined,
    },
    body: {
      category: categorySlug(body.category),
      currency:
        typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency)
          ? body.currency
          : undefined,
      priceInCents:
        typeof body.priceInCents === 'number' &&
        Number.isSafeInteger(body.priceInCents)
          ? body.priceInCents
          : undefined,
      nameLength: typeof body.name === 'string' ? body.name.length : undefined,
      descriptionLength:
        typeof body.description === 'string'
          ? body.description.length
          : undefined,
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function unsignedInteger(value: unknown): number | undefined {
  return typeof value === 'string' && /^\d{1,9}$/.test(value)
    ? Number(value)
    : undefined;
}

function categorySlug(value: unknown): string | undefined {
  return typeof value === 'string' &&
    value.length <= 64 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(value) &&
    !credentialHint.test(value)
    ? value.toLowerCase()
    : undefined;
}

// Suppress credential-shaped or multi-line messages as a whole, never just their labels.
function preview(message: string): string {
  return credentialHint.test(message) ||
    /[\r\n]|[A-Za-z0-9_+=/-]{32,}/.test(message)
    ? '[redacted]'
    : message.slice(0, 300);
}
