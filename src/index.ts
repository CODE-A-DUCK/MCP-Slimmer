import {
  servers,
  modes,
  slim,
  outputLimits,
  upstreamBodyLimit,
} from "../core.js";
import { providerCatalog } from "../servers.js";
import { project } from "./output.js";
import { limitOutput } from "./compress.js";

type Tool = { name: string; inputSchema: object; description?: string };
type Config = {
  url: string;
  names: string[];
  mode: string;
  limitKiB?: number;
  paths?: string[];
};
type Id = string | number;
type Env = {
  LIMITER?: RateLimit;
  SELF_HOSTED?: string | boolean;
  UPSTREAM_URL?: string;
  FORWARD_AUTH?: string | boolean;
  MAX_UPSTREAM_BYTES?: string | number;
};
type Target = { url: string; max: number; auth: string | null };
const version = "2025-11-25";
const modernVersion = "2026-07-28";
const serverInfo = { name: "mcp-slimmer", version: "1.0.0" };
class Failure extends Error {
  readonly status: number;
  readonly code: number;
  constructor(message: string, status = 400, code = -32602) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
function check(
  ok: unknown,
  message: string,
  status = 400,
  code = -32602,
): asserts ok {
  if (!ok) throw new Failure(message, status, code);
}
function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
function bodyLimitError(input: Request | Response, max: number) {
  if (input instanceof Response)
    return new Failure(
      "Upstream response exceeds the " +
        max.toLocaleString("en-US") +
        " byte limit. Narrow the query or request fewer results.",
      413,
      -32000,
    );
  return new Failure("Request body exceeds the 65,536 byte limit.", 413);
}

async function readBody<T>(
  input: Request | Response,
  max: number,
  consume: (chunk: string, byteLength: number) => T | undefined,
) {
  const reader = input.body?.getReader();
  check(reader, "Missing body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let done = false;
  try {
    const encoding = input.headers.get("Content-Encoding")?.toLowerCase();
    const declared = input.headers.get("Content-Length");
    if (
      (!encoding || encoding === "identity") &&
      declared &&
      /^\d+$/.test(declared) &&
      Number(declared) > max
    )
      throw bodyLimitError(input, max);
    while (true) {
      const chunk = await reader.read();
      done = chunk.done;
      if (chunk.done) {
        const final = decoder.decode();
        return final ? consume(final, size) : undefined;
      }
      size += chunk.value.length;
      if (size > max) throw bodyLimitError(input, max);
      const match = consume(
        decoder.decode(chunk.value, { stream: true }),
        size,
      );
      if (match !== undefined) return match;
    }
  } finally {
    if (!done) void reader.cancel().catch(() => {});
  }
}

async function readText(input: Request | Response, max: number) {
  const parts: string[] = [];
  let wireBytes = 0;
  await readBody(input, max, (chunk, size) => {
    parts.push(chunk);
    wireBytes = size;
    return undefined;
  });
  return { text: parts.join(""), wireBytes };
}

async function read(input: Request | Response, max: number) {
  return (await readText(input, max)).text;
}
async function upstream(
  { url, max, auth }: Target,
  id: Id,
  method: string,
  params: object,
) {
  const r = await fetch(url, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    headers: {
      ...(auth ? { Authorization: auth } : {}),
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": version,
      "Mcp-Method": method,
      ...("name" in params ? { "Mcp-Name": String(params.name) } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  check(!r.headers.has("mcp-session-id"), "Stateful upstream unsupported", 502);
  check(
    r.ok,
    [401, 403].includes(r.status)
      ? "Upstream requires authorization"
      : "Upstream HTTP " + r.status,
    502,
  );
  const { message: msg, wireBytes } = await upstreamMessage(r, id, max);
  if (msg.error) throw new Failure("Upstream RPC error", 502, -32000);
  check(record(msg.result), "Invalid upstream result", 502, -32000);
  return { result: msg.result, wireBytes };
}

async function upstreamMessage(response: Response, id: Id, max: number) {
  const type = response.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (type === "application/json") {
    const { text, wireBytes } = await readText(response, max);
    const message = JSON.parse(text);
    check(
      message?.jsonrpc === "2.0" && message.id === id,
      "Missing matching upstream response",
      502,
      -32000,
    );
    return { message, wireBytes };
  }
  check(type === "text/event-stream", "Expected JSON or SSE", 502, -32000);
  let fragments: string[] = [];
  let data: string[] = [];
  let skipLF = false;
  const separator = /[\r\n]/g;
  const found = await readBody(response, max, (chunk, size) => {
    let start = 0;
    if (skipLF && chunk.length) {
      if (chunk.charCodeAt(0) === 10) start = 1;
      skipLF = false;
    }
    separator.lastIndex = start;
    let match;
    while ((match = separator.exec(chunk))) {
      const end = match.index;
      const tail = chunk.slice(start, end);
      let line = tail;
      if (fragments.length) {
        fragments.push(tail);
        line = fragments.join("");
        fragments = [];
      }
      if (line.startsWith("data:")) {
        data.push(line.slice(line.charCodeAt(5) === 32 ? 6 : 5));
      } else if (!line && data.length) {
        const message = JSON.parse(
          data.length === 1 ? data[0] : data.join("\n"),
        );
        if (message?.jsonrpc === "2.0" && message.id === id)
          return { message, wireBytes: size };
        data = [];
      }
      start = separator.lastIndex;
      if (match[0] === "\r") {
        if (chunk.charCodeAt(start) === 10) separator.lastIndex = ++start;
        else if (start === chunk.length) skipLF = true;
      }
    }
    if (start < chunk.length) fragments.push(chunk.slice(start));
  });
  check(found, "Missing matching upstream response", 502, -32000);
  return found;
}
async function list(target: Target, id: Id) {
  let cursor: unknown;
  const tools: Tool[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < 5; page++) {
    const { result } = await upstream(
      target,
      id,
      "tools/list",
      cursor ? { cursor } : {},
    );
    check(Array.isArray(result.tools), "Invalid tool list", 502);
    for (const t of result.tools) {
      check(
        typeof t?.name === "string" &&
          /^[\w.-]{1,128}$/.test(t.name) &&
          !seen.has(t.name) &&
          record(t.inputSchema) &&
          (!("description" in t) || typeof t.description === "string"),
        "Invalid or duplicate tool",
        502,
      );
      seen.add(t.name);
      tools.push(t);
    }
    cursor = result.nextCursor;
    if (cursor == null) return tools;
    check(typeof cursor === "string" && cursor, "Invalid cursor", 502);
  }
  throw new Failure("Too many pages", 502);
}
function encode(s: string) {
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
function settings(env: Env) {
  const self = String(env.SELF_HOSTED) === "true";
  const forwardAuth = self && String(env.FORWARD_AUTH) === "true";
  const max = self ? Number(env.MAX_UPSTREAM_BYTES ?? 1048576) : upstreamBodyLimit;
  check(Number.isSafeInteger(max) && max > 0 && max <= 8 * 1024 * 1024, "Invalid MAX_UPSTREAM_BYTES", 500);
  return { self, forwardAuth, max };
}
const providers = new Map<string, string>([
  ["self", "self"],
  ...providerCatalog.map(({ slug, url }) => [slug, url] as const),
]);
const firewallRoute = /^\/firewall\/([\w-]+)\/(strict|balanced|relaxed)\/mcp$/;
const presets = { strict: 4096, balanced: 16384, relaxed: 32768 };

async function firewall(
  request: Request,
  { url, max, auth }: Target,
  limit: number,
  body: Record<string, unknown>,
  id: Id | null,
) {
  const headers = new Headers();
  if (auth) headers.set("Authorization", auth);
  for (const name of [
    "Accept",
    "Content-Type",
    "MCP-Protocol-Version",
    "Mcp-Method",
    "Mcp-Name",
  ]) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set("Accept", "application/json, text/event-stream");
  const upstream = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  check(
    !(upstream.status >= 300 && upstream.status < 400),
    "Upstream redirect refused",
    502,
    -32000,
  );
  check(
    !upstream.headers.has("Mcp-Session-Id"),
    "Stateful upstream unsupported",
    502,
    -32000,
  );
  if (
    upstream.ok &&
    upstream.body &&
    body.method === "tools/call" &&
    id !== null
  ) {
    const { message, wireBytes } = await upstreamMessage(upstream, id, max);
    if (record(message.result))
      message.result = limitOutput(message.result, limit, wireBytes);
    return json(message, upstream.status);
  }
  const responseHeaders = new Headers({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  for (const name of ["WWW-Authenticate", "Retry-After"]) {
    const value = upstream.headers.get(name);
    if (value !== null) responseHeaders.set(name, value);
  }
  const contentType = upstream.headers
    .get("Content-Type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  responseHeaders.set(
    "Content-Type",
    contentType === "application/json" || contentType === "text/event-stream"
      ? contentType + "; charset=utf-8"
      : "text/plain; charset=utf-8",
  );
  return new Response(
    upstream.body ? await read(upstream, max) : null,
    {
      status: upstream.status,
      headers: responseHeaders,
    },
  );
}
const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
export default {
  async fetch(req: Request, env: Env) {
    const { pathname, origin } = new URL(req.url);
    const route = pathname.match(firewallRoute);
    const proxy = pathname.startsWith("/p/") || !!route;
    let id: Id | null = null;
    let toolCall = false;
    try {
      const policy = settings(env);
      if (pathname === "/api/config" && req.method === "GET") return json(policy);
      const auth = req.headers.get("Authorization");
      function target(key: string): Target {
        if (!policy.self) {
          check(Object.values(servers).includes(key) && key.startsWith("https://"), "Choose a supported public endpoint");
          return { url: key, max: policy.max, auth: null };
        }
        check(key === "self", "Use the configured upstream");
        const url = URL.parse(env.UPSTREAM_URL ?? "");
        check(url && url.protocol === "https:" && !url.username && !url.password && !url.hash, "Invalid UPSTREAM_URL", 500);
        return { url: url.href, max: policy.max, auth };
      }
      check(
        proxy || ["/api/inspect", "/api/create"].includes(pathname),
        "Not found",
        404,
      );
      check(req.method === "POST", "POST required", 405);
      check(
        !req.headers.has("Origin") || req.headers.get("Origin") === origin,
        "Foreign origin",
        403,
      );
      check(
        auth === null || (policy.forwardAuth && /^Bearer [^\s,]+$/i.test(auth)),
        "Authentication unsupported",
      );
      check(
        !["Cookie", "Proxy-Authorization", "X-API-Key", "X-Auth-Token"]
          .some(name => req.headers.has(name)),
        "MCP endpoints do not accept credentials in these headers",
      );
      check(
        !req.headers.has("Mcp-Session-Id"),
        "Sessions unsupported",
      );
      check(
        req.headers.get("Content-Type")?.split(";")[0] === "application/json",
        "Expected JSON",
        415,
      );
      if (env.LIMITER) {
        const { success } = await env.LIMITER.limit({
          key: req.headers.get("CF-Connecting-IP") ?? "local",
        });
        check(
          success,
          "Too many requests. Try again in a minute.",
          429,
          -32000,
        );
      }
      let b;
      try {
        b = JSON.parse(await read(req, 65536));
      } catch (e) {
        if (e instanceof Failure) throw e;
        throw new Failure("Invalid JSON", 400, -32700);
      }
      check(record(b), "Expected one object", 400, -32600);
      toolCall = b.method === "tools/call";
      if (route) {
        const provider = providers.get(route[1]);
        check(provider, "Not found", 404);
        check(
          b.jsonrpc === "2.0" && typeof b.method === "string",
          "Invalid RPC",
          400,
          -32600,
        );
        check(
          b.id === undefined ||
            typeof b.id === "string" ||
            Number.isSafeInteger(b.id),
          "Invalid ID",
          400,
          -32600,
        );
        if (b.id !== undefined) id = b.id as Id;
        return await firewall(
          req,
          target(provider),
          presets[route[2] as keyof typeof presets],
          b,
          id,
        );
      }
      if (!proxy) {
        const url = b.url ?? (policy.self ? "self" : undefined);
        check(typeof url === "string", "URL required");
        const tools = await list(target(url), 1);
        if (pathname === "/api/inspect") return json({ tools });
        const { names, mode, limitKiB, paths = [] } = b;
        check(
          Array.isArray(paths) &&
            paths.length <= 12 &&
            paths.every(
              (p) =>
                typeof p === "string" &&
                p.length <= 120 &&
                /^[\w-]+(?:\.[\w-]+){0,7}$/.test(p),
            ),
          "Use up to 12 dot-separated JSON paths, e.g. rows.title",
        );
        check(
          limitKiB === undefined ||
            (typeof limitKiB === "number" && outputLimits.includes(limitKiB)),
          "Invalid output limit",
        );
        check(
          Array.isArray(names) &&
            names.length &&
            names.length <= tools.length &&
            new Set(names).size === names.length &&
            names.every((n) => tools.some((t) => t.name === n)) &&
            typeof mode === "string" &&
            modes.includes(mode),
          "Invalid selection",
        );
        const data = encode(
          JSON.stringify({ url, names, mode, limitKiB, paths }),
        );
        check(data.length <= 6000, "Selection too large");
        return json({
          endpoint: origin + "/p/" + data + "/mcp",
        });
      }
      const match = pathname.match(/^\/p\/([\w-]{1,6000})(?:\.[\w-]{43})?\/mcp$/);
      check(match, "Invalid endpoint", 404);
      const {
        url,
        names,
        mode,
        limitKiB,
        paths = [],
      }: Config = JSON.parse(
        atob(match[1].replaceAll("-", "+").replaceAll("_", "/")),
      );
      const destination = target(url);
      check(
        Array.isArray(names) &&
          names.length > 0 &&
          names.every((name) => typeof name === "string" && name.length > 0),
        "Invalid tool selection",
      );
      check(typeof mode === "string" && modes.includes(mode), "Invalid mode");
      check(
        limitKiB === undefined ||
          (typeof limitKiB === "number" && outputLimits.includes(limitKiB)),
        "Invalid output limit",
      );
      check(
        Array.isArray(paths) &&
          paths.length <= 12 &&
          paths.every(
            (path) =>
              typeof path === "string" &&
              path.length <= 120 &&
              /^[\w-]+(?:\.[\w-]+){0,7}$/.test(path),
          ),
        "Use up to 12 dot-separated JSON paths, e.g. rows.title",
      );
      const { method, params = {} } = b;
      check(
        b.jsonrpc === "2.0" && typeof method === "string" && record(params),
        "Invalid RPC",
        400,
        -32600,
      );
      if (method === "notifications/initialized" && b.id === undefined)
        return new Response(null, { status: 202 });
      check(
        typeof b.id === "string" || Number.isSafeInteger(b.id),
        "Invalid ID",
        400,
        -32600,
      );
      id = b.id as Id;

      const modern = req.headers.get("MCP-Protocol-Version") === modernVersion;
      const reply = (result: object) =>
        json({
          jsonrpc: "2.0",
          id,
          result: modern
            ? {
                ...result,
                resultType: "complete",
                _meta: {
                  ...(record((result as Record<string, unknown>)._meta)
                    ? (result as { _meta: object })._meta
                    : {}),
                  "io.modelcontextprotocol/serverInfo": serverInfo,
                },
              }
            : result,
        });
      const bodyVersion = record(params._meta)
        ? params._meta["io.modelcontextprotocol/protocolVersion"]
        : undefined;
      if (modern || bodyVersion !== undefined) {
        check(
          modern && bodyVersion === modernVersion,
          "Protocol header mismatch",
        );
        check(
          req.headers.has("Mcp-Method") &&
            (method !== "tools/call" || req.headers.has("Mcp-Name")),
          "Missing routing headers",
        );
        check(method !== "initialize", "Use server/discover");
      }
      if (modern && method === "server/discover") {
        check(
          req.headers.get("Mcp-Method") === method &&
            !req.headers.has("Mcp-Name"),
          "Routing header mismatch",
        );
        return reply({
          supportedVersions: [modernVersion],
          ttlMs: 0,
          cacheScope: "private",
          capabilities: { tools: {} },
        });
      }

      for (const [h, v] of [
        ["Mcp-Method", method],
        ["Mcp-Name", method === "tools/call" ? params.name : null],
      ] as const)
        check(
          !req.headers.has(h) || req.headers.get(h) === v,
          "Routing header mismatch",
        );
      const protocol = req.headers.get("MCP-Protocol-Version");
      const versions = [version, "2025-06-18", "2025-03-26"];
      check(
        modern || !protocol || versions.includes(protocol),
        "Unsupported protocol version",
      );
      switch (method) {
        case "initialize":
          return reply({
            protocolVersion:
              versions.find((v) => v === params.protocolVersion) ?? version,
            capabilities: { tools: {} },
            serverInfo,
          });
        case "ping":
          return reply({});
        case "tools/list": {
          return reply({
            ...(modern ? { ttlMs: 0, cacheScope: "private" } : {}),
            tools: slim(
              await list(destination, id),
              names,
              mode,
              limitKiB,
              paths,
            ),
          });
        }
        case "tools/call": {
          check(
            typeof params.name === "string" && names.includes(params.name),
            "Tool not enabled",
            200,
            -32602,
          );
          check(
            params.arguments === undefined || record(params.arguments),
            "Invalid arguments",
            200,
          );
          const { result, wireBytes } = await upstream(destination, id, method, {
            name: params.name,
            arguments: params.arguments ?? {},
          });
          const filtered = project(result, paths);
          const limit = (limitKiB ?? 0) * 1024;
          return reply(
            limit
              ? limitOutput(
                  filtered,
                  limit,
                  filtered === result ? wireBytes : undefined,
                )
              : filtered,
          );
        }
        default:
          throw new Failure("Method not supported", 200, -32601);
      }
    } catch (e) {
      const f =
        e instanceof Failure
          ? e
          : new Failure(
              "Upstream unavailable or invalid response",
              502,
              -32000,
            );
      if (
        proxy &&
        toolCall &&
        id !== null &&
        f.status === 413 &&
        f.message.startsWith("Upstream response exceeds")
      ) {
        const modern = req.headers.get("MCP-Protocol-Version") === modernVersion;
        return json({
          jsonrpc: "2.0",
          id,
          result: modern
            ? {
                content: [{ type: "text", text: f.message }],
                isError: true,
                resultType: "complete",
                _meta: {
                  "io.modelcontextprotocol/serverInfo": serverInfo,
                },
              }
            : {
                content: [{ type: "text", text: f.message }],
                isError: true,
              },
        });
      }
      return proxy
        ? json(
            { jsonrpc: "2.0", id, error: { code: f.code, message: f.message } },
            f.status === 502 ? 200 : f.status,
          )
        : json({ error: f.message }, f.status);
    }
  },
};
