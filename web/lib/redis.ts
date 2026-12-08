/**
 * Upstash Redis over its HTTP API. Needs KV_REST_API_URL and KV_REST_API_TOKEN (Vercel's Upstash
 * integration sets both); without them every call answers null and the features that use it stay off.
 */

export const redisEnabled = () => !!process.env.KV_REST_API_URL && !!process.env.KV_REST_API_TOKEN;

/** Run Redis commands in one round trip (Upstash's pipeline); null without Redis or on any failure */
export async function redis(commands: Array<Array<string | number>>, timeoutMs = 3000): Promise<unknown[] | null> {
  if (!redisEnabled() || !commands.length) return null;
  try {
    const res = await fetch(`${process.env.KV_REST_API_URL}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(commands),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const out = (await res.json()) as Array<{ result?: unknown; error?: string }>;
    return out.some((r) => r.error) ? null : out.map((r) => r.result);
  } catch {
    return null;
  }
}
