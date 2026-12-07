import * as fs from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  handleCompileRequest,
  MAX_COMPILE_REQUEST_BODY_BYTES,
} from "./routes/compile";
import { handleHealthRequest } from "./routes/health";

export interface ServiceOptions {
  serviceToken?: string;
  /** Interface to bind. Defaults to `127.0.0.1` (loopback-only). */
  host?: string;
}

const DEFAULT_SERVICE_PORT = 3003;

function resolveListenPort(port: number | undefined): number {
  const resolved = port ?? Number(process.env.PORT ?? DEFAULT_SERVICE_PORT);
  if (!Number.isInteger(resolved) || resolved < 0 || resolved > 65_535) {
    throw new Error(
      `Invalid PUSTAKA service port: ${String(port ?? process.env.PORT)}`
    );
  }
  return resolved;
}

export function createServiceFetchHandler(
  options: ServiceOptions = {}
): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "GET" && url.pathname === "/v1/health") {
      return handleHealthRequest();
    }
    if (request.method === "POST" && url.pathname === "/v1/compile") {
      return handleCompileRequest(request, {
        serviceToken: options.serviceToken,
      });
    }
    return Response.json(
      {
        ok: false,
        diagnostics: [
          {
            code: "NOT_FOUND",
            message: `No route matched ${request.method} ${url.pathname}`,
            field: "path",
          },
        ],
      },
      { status: 404 }
    );
  };
}

async function readIncomingBodyCapped(
  req: IncomingMessage,
  capBytes: number
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    chunks.push(buf);
    total += buf.byteLength;
    if (total > capBytes) {
      break;
    }
  }

  return Buffer.concat(chunks);
}

async function nodeRequestToWebRequest(req: IncomingMessage): Promise<Request> {
  const host = req.headers.host ?? "127.0.0.1";
  const url = `http://${host}${req.url ?? "/"}`;
  const headers = new Headers();

  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else {
      headers.set(key, value);
    }
  }

  const method = (req.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") {
    return new Request(url, { method, headers });
  }

  const bodyBuffer = await readIncomingBodyCapped(
    req,
    MAX_COMPILE_REQUEST_BODY_BYTES + 1
  );
  return new Request(url, {
    method,
    headers,
    body: new Uint8Array(bodyBuffer),
  });
}

async function writeWebResponseToNode(
  webResponse: Response,
  res: ServerResponse
): Promise<void> {
  res.statusCode = webResponse.status;
  webResponse.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  const body = Buffer.from(await webResponse.arrayBuffer());
  res.end(body);
}

export interface RunningServiceServer {
  server: Server;
  host: string;
  port: number;
  close: () => Promise<void>;
}

export async function startPustakaServiceServer(
  options: ServiceOptions & { port?: number } = {}
): Promise<RunningServiceServer> {
  const handler = createServiceFetchHandler({
    serviceToken: options.serviceToken,
  });
  const listenPort = resolveListenPort(options.port);
  const listenHost = options.host ?? "127.0.0.1";

  const server = createServer((req, res) => {
    void (async () => {
      try {
        const webReq = await nodeRequestToWebRequest(req);
        const webRes = await handler(webReq);
        await writeWebResponseToNode(webRes, res);
      } catch (err) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            ok: false,
            diagnostics: [
              {
                code: "INTERNAL_ERROR",
                message:
                  err instanceof Error ? err.message : "Internal server error",
                field: "server",
              },
            ],
          })
        );
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, listenHost, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const address = server.address() as AddressInfo;
  return {
    server,
    host: listenHost,
    port: address.port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}

function isMainEntrypoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return (
      fs.realpathSync(path.resolve(entry)) ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isMainEntrypoint()) {
  const serviceToken = process.env.PUSTAKA_SERVICE_TOKEN;
  if (!serviceToken) {
    console.warn(
      "[pustaka-service] PUSTAKA_SERVICE_TOKEN is not set; all /v1/compile requests will be rejected (fail-closed)."
    );
  }
  startPustakaServiceServer({ serviceToken, host: process.env.HOST })
    .then((running) => {
      console.log(
        `[pustaka-service] Listening on http://${running.host}:${running.port}`
      );
    })
    .catch((err) => {
      console.error("[pustaka-service] Failed to start:", err);
      process.exit(1);
    });
}
