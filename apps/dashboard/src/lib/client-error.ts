export async function readApiClientError(
  response: Response,
  fallback: string
): Promise<string> {
  try {
    const data = (await response.json()) as { message?: unknown };
    if (typeof data.message === "string" && data.message.trim().length > 0) {
      return data.message;
    }
    if (Array.isArray(data.message)) {
      const joined = data.message
        .filter((item): item is string => typeof item === "string")
        .join(", ");
      if (joined.length > 0) {
        return joined;
      }
    }
  } catch {
    // Ignore malformed JSON responses.
  }
  return fallback;
}
