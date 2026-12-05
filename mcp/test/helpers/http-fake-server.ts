/**
 * Loopback HTTP fake of the DevDigest API (node:http on 127.0.0.1, random port).
 *
 *   const fake = await startHttpFake();
 *   fake.route('GET', '/repos', { body: [{ id: 'r1', full_name: 'a/b' }] });
 *   fake.route('POST', '/pulls/p1/review', (req) => ({ status: 200, body: { runs: [...] } }));
 *   fake.route('GET', '/slow', { delayMs: 500, body: [] });
 *   // ... point HttpDevDigestApi / the spawned server at `fake.url` ...
 *   fake.requests   // [{ method, path, headers (lowercase keys), body (parsed JSON | string | undefined) }]
 *   await fake.close();
 *
 * Unrouted requests get 404 with the API error envelope. A route may be a static spec or a
 * function of the recorded request. `headers` in a spec are sent verbatim (e.g. retry-after).
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';

export interface RecordedRequest {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: unknown;
}

export interface RouteSpec {
  status?: number;
  headers?: Record<string, string>;
  /** Object -> JSON; string -> sent raw (use for malformed bodies). */
  body?: unknown;
  delayMs?: number;
}

export type RouteHandler = RouteSpec | ((req: RecordedRequest) => RouteSpec);

export interface HttpFake {
  url: string;
  port: number;
  requests: RecordedRequest[];
  route(method: string, path: string, handler: RouteHandler): void;
  close(): Promise<void>;
}

export async function startHttpFake(): Promise<HttpFake> {
  const routes = new Map<string, RouteHandler>();
  const requests: RecordedRequest[] = [];

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body: unknown = raw === '' ? undefined : raw;
      try {
        if (raw !== '') body = JSON.parse(raw);
      } catch {
        // keep raw string
      }
      const path = (req.url ?? '/').split('?')[0] ?? '/';
      const recorded: RecordedRequest = { method: req.method ?? 'GET', path, headers: req.headers, body };
      requests.push(recorded);

      const handler = routes.get(`${recorded.method} ${path}`);
      const spec: RouteSpec = handler
        ? typeof handler === 'function'
          ? handler(recorded)
          : handler
        : { status: 404, body: { error: { code: 'not_found', message: `no route ${recorded.method} ${path}` } } };

      const send = (): void => {
        const payload = typeof spec.body === 'string' ? spec.body : JSON.stringify(spec.body ?? null);
        res.writeHead(spec.status ?? 200, { 'content-type': 'application/json', ...spec.headers });
        res.end(payload);
      };
      if (spec.delayMs) setTimeout(send, spec.delayMs);
      else send();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('fake server did not bind a TCP port');
  const { port } = addr;

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requests,
    route: (method, path, handler) => void routes.set(`${method} ${path}`, handler),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
