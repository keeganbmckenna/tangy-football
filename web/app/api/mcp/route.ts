import { createMcpHandler } from '@modelcontextprotocol/server';
import { buildServer } from '@/lib/mcp/server';
import { admitMcp, HEAVY_TOOLS, type LimitResult } from '@/lib/mcp/limits';
import { visitorOf } from '@/lib/requestGuard';

/**
 * The league over MCP (Model Context Protocol), for AI agents: read-only tools on the site's own
 * data and models, no AI model of ours behind them (lib/mcp). Streamable HTTP, stateless: every
 * request stands alone, so any server instance answers any request.
 *
 * Open to anyone, like the site. Guarded by: MCP_ENABLED=false (switch off), a 64 KB body cap,
 * per-caller and site-wide rate limits in Redis (lib/mcp/limits.ts) with RateLimit headers and 429 +
 * Retry-After past them, one heavy job at a time per server, 20-second queries, 100-row results.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// A cold server builds the league database first
export const maxDuration = 60;

const MAX_BODY = 64 * 1024;

const handler = createMcpHandler(() => buildServer(), {
  // No standing streams on a serverless function
  maxSubscriptions: 0,
  maxRequestBodySize: MAX_BODY,
  responseMode: 'json',
  onerror: (error) => console.error('MCP:', error),
});

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, Mcp-Protocol-Version, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, Retry-After',
  'Access-Control-Max-Age': '86400',
};

function withHeaders(res: Response, limit?: LimitResult): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  headers.set('Cache-Control', 'no-store');
  if (limit) {
    headers.set('RateLimit-Limit', String(limit.limit));
    headers.set('RateLimit-Remaining', String(limit.remaining));
    headers.set('RateLimit-Reset', String(limit.reset));
    if (!limit.ok) headers.set('Retry-After', String(limit.retryAfter));
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

const jsonError = (status: number, message: string, id: unknown = null, code = -32000) =>
  new Response(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }), { status, headers: { 'Content-Type': 'application/json' } });

/** Whether a JSON-RPC message (or batch) calls a heavy tool */
function heavy(body: unknown): boolean {
  const list = Array.isArray(body) ? body : [body];
  return list.some((m) => {
    const msg = m as { method?: unknown; params?: { name?: unknown } };
    return msg?.method === 'tools/call' && typeof msg.params?.name === 'string' && HEAVY_TOOLS.has(msg.params.name);
  });
}

async function handle(request: Request): Promise<Response> {
  if (process.env.MCP_ENABLED === 'false') return withHeaders(jsonError(503, 'The MCP endpoint is switched off.'));
  let parsedBody: unknown;
  if (request.method === 'POST') {
    const length = Number(request.headers.get('content-length') ?? 0);
    if (length > MAX_BODY) return withHeaders(jsonError(413, 'Request too large.'));
    const text = await request.text();
    if (text.length > MAX_BODY) return withHeaders(jsonError(413, 'Request too large.'));
    try {
      parsedBody = JSON.parse(text);
    } catch {
      return withHeaders(jsonError(400, 'Parse error: the body must be JSON-RPC.', null, -32700));
    }
  }
  const limit = await admitMcp(visitorOf(request), request.method === 'POST' && heavy(parsedBody));
  if (!limit.ok) {
    const id = parsedBody && !Array.isArray(parsedBody) ? ((parsedBody as { id?: unknown }).id ?? null) : null;
    return withHeaders(jsonError(429, `${limit.reason} Try again in ${limit.retryAfter} seconds.`, id), limit);
  }
  const res = await handler.fetch(request, parsedBody === undefined ? undefined : { parsedBody });
  return withHeaders(res, limit);
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
