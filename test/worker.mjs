import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";
import { project, limitOutput } from "../src/output.js";
import { servers, slim, upstreamBodyLimit } from "../core.js";
const env = {};
const url = Object.values(servers)[0];
const tool = {
  name: "search",
  description: "x".repeat(600),
  inputSchema: {
    type: "object",
    properties: { description: { type: "string" } },
    required: ["description"],
  },
};
const config = { url, names: ["search"], mode: "Compact" };
const hosted = { SELF_HOSTED: "true", UPSTREAM_URL: "https://internal.example/mcp", FORWARD_AUTH: "true" };
const bearer = { Authorization: "Bearer test-token" };
test("projection keeps nested array fields and never restores excluded values", () => {
  const rows = [
    { title: "Hi", author: { name: "A", secret: true } },
    { title: "B" },
  ];
  const result = project(
    {
      structuredContent: { rows },
      content: [{ type: "text", text: "secret" }],
      _meta: { secret: true },
    },
    ["rows.title", "rows.author.name"],
  );
  assert.deepEqual(JSON.parse(result.content[0].text), {
    rows: [{ title: "Hi", author: { name: "A" } }, { title: "B" }],
  });
  assert.ok(!JSON.stringify(result).includes("secret"));
  const filtered = project(
    {
      content: [
        { type: "text", text: JSON.stringify(rows) },
        { type: "text", text: "secret" },
      ],
    },
    ["title"],
  );
  assert.deepEqual(JSON.parse(filtered.content[0].text), [
    { title: "Hi" },
    { title: "B" },
  ]);
  assert.equal(filtered.content.length, 1);
  assert.equal(
    project({ content: [{ type: "text", text: "secret" }] }, ["title"]).isError,
    true,
  );
});
test("projection preserves upstream failures and retry advice", () => {
  const error = { isError: true, content: [{ type: "text", text: "Rate limited, retry in 60s" }] };
  assert.deepEqual(project(error, ["rows.title"]), error);
  const large = { ...error, structuredContent: { trace: "x".repeat(10000) } };
  const preview = limitOutput(project(large, ["rows.title"]), 4096);
  assert.equal(preview.isError, true);
  assert.deepEqual(preview.content[0], error.content[0]);
});

test("compaction keeps empty results, nulls and domain fields", () => {
  const fields = { rows: [], missing: null, metadata: {}, coordinates: [1, 2], style: "plain", inlineStyle: "bold", auditTimestamps: [42] };
  const data = { ...fields, log: "x".repeat(9000) };
  const preview = limitOutput({ structuredContent: data }, 4096);
  const { log, ...kept } = JSON.parse(preview.content[0].text);
  assert.deepEqual(kept, fields);
  assert.ok(Buffer.byteLength(JSON.stringify(preview)) <= 4096);
});

test("image omissions are visible in compressed and projected previews", () => {
  const image = { type: "image", data: "A".repeat(9000) };
  const mixed = { content: [image, { type: "text", text: '{"rows":[]}' }] };
  const projected = project({ ...mixed, structuredContent: { log: "x".repeat(9000) } }, ["log"]);
  for (const result of [
    limitOutput(mixed, 4096), limitOutput({ content: [image] }, 4096),
    project(mixed, ["rows"]), limitOutput(projected, 4096),
  ]) {
    assert.match(result.content.at(-1).text, /non-text.*omitted/i);
    assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 4096);
  }
});

test("large JSON and SSE results above 48 KiB reach the compactor", async () => {
  const result = { content: [{ type: "text", text: "start " + "x".repeat(96000) + " end" }] };
  const json = JSON.stringify({ jsonrpc: "2.0", id: 0, result });
  for (const sse of [false, true]) {
    globalThis.fetch = async () => sse
      ? new Response("data: " + json + "\n\n", { headers: { "Content-Type": "text/event-stream" } })
      : Response.json(JSON.parse(json));
    const call = rpc("tools/call", { name: "search" });
    const preview = (await post("/firewall/self/strict/mcp", call, {}, hosted)).result;
    assert.match(preview.content[0].text, /^start .* end$/s);
    assert.ok(Buffer.byteLength(JSON.stringify(preview)) <= 4096);
    for (const [slug, bindings] of [
      ["cloudflare", { MAX_UPSTREAM_BYTES: "1048576" }],
      ["self", { ...hosted, MAX_UPSTREAM_BYTES: "65536" }],
    ]) {
      const { result } = await post("/firewall/" + slug + "/strict/mcp", call, {}, bindings);
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /byte limit/);
    }
  }
});

test("output limits preserve small calls and bound JSON, text and binary previews", async () => {
  const schemaTool = { ...tool, outputSchema: { type: "object" } };
  let result = { content: [{ type: "text", text: "ok" }] };
  globalThis.fetch = async (_, options) => {
    const { id, method } = JSON.parse(options.body);
    return Response.json({
      jsonrpc: "2.0",
      id,
      result: method === "tools/list" ? { tools: [schemaTool] } : result,
    });
  };
  const create = (limitKiB) => post("/api/create", { ...config, limitKiB });
  assert.equal((await create(5)).status, 400);
  const capped = (await create(4)).endpoint;
  const call = rpc("tools/call", { name: "search" });
  assert.equal(
    (await post(capped, rpc("tools/list"))).result.tools[0].outputSchema,
    undefined,
  );
  const configPart = new URL(capped).pathname.match(/^\/p\/([\w-]+)\/mcp$/)[1];
  assert.equal(
    (await post(`/p/${configPart}.${"a".repeat(43)}/mcp`, rpc("tools/list")))
      .status,
    200,
  );
  assert.deepEqual((await post(capped, call)).result, result);
  const rows = Array(1000).fill({ title: "你好🍵", value: '"\n' });
  result = {
    structuredContent: { rows },
    content: [{ type: "text", text: "duplicate" }],
  };
  for (const limit of [undefined, 0]) {
    const full = (await create(limit)).endpoint;
    assert.deepEqual((await post(full, call)).result, result);
  }
  for (const data of [
    result,
    { content: [{ type: "text", text: JSON.stringify(rows) }] },
    { content: [{ type: "text", text: "logs ".repeat(2000) }], isError: true },
    { content: [{ type: "image", data: "a".repeat(10000) }] },
  ]) {
    result = data;
    const preview = (await post(capped, call)).result;
    assert.ok(Buffer.byteLength(JSON.stringify(preview)) <= 4096);
    assert.match(preview.content.at(-1).text, /Output trimmed/);
    assert.ok(preview.content.every((block) => block.text.isWellFormed()));
    if (data.isError) assert.equal(preview.isError, true);
  }
});
const rpc = (method, params = {}) => ({
  jsonrpc: "2.0",
  id: 0,
  method,
  params,
});
async function post(path, data, headers = {}, bindings = env) {
  const response = await worker.fetch(
    new Request(new URL(path, "https://unit.test"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(data),
    }),
    bindings,
  );
  return { status: response.status, ...(await response.json()) };
}
test("only explicit self-hosting enables a fixed upstream and opt-in Bearer forwarding", async () => {
  const seen = [];
  globalThis.fetch = async (target, options) => {
    const { id, method } = JSON.parse(options.body);
    seen.push([target, method, new Headers(options.headers).get("Authorization"), options.redirect]);
    const result = method === "tools/list" ? { tools: [tool] } : { content: [] };
    return Response.json({ jsonrpc: "2.0", id, result });
  };
  const { endpoint } = await post("/api/create", { ...config, url: "self" }, bearer, hosted);
  const decoded = Buffer.from(new URL(endpoint).pathname.split("/")[2], "base64url").toString();
  assert.equal(JSON.parse(decoded).url, "self");
  assert.doesNotMatch(decoded, /internal|test-token/);
  const call = rpc("tools/call", { name: "search" });
  await post(endpoint, rpc("tools/list"), bearer, hosted);
  await post(endpoint, call, bearer, hosted);
  await post("/firewall/self/strict/mcp", call, bearer, hosted);
  assert.deepEqual(seen, ["tools/list", "tools/list", "tools/call", "tools/call"].map(
    method => [hosted.UPSTREAM_URL, method, bearer.Authorization, "manual"],
  ));
  await post("/api/inspect", {}, {}, hosted);
  assert.deepEqual(seen.at(-1), [hosted.UPSTREAM_URL, "tools/list", null, "manual"]);
  for (const [path, data, headers, bindings] of [
    ["/api/inspect", { url }, bearer, hosted],
    ["/api/inspect", { url }, bearer, { FORWARD_AUTH: "true" }],
    ["/firewall/cloudflare/strict/mcp", call, bearer, hosted],
    [endpoint, call, {}, {}],
    [endpoint, call, bearer, { ...hosted, FORWARD_AUTH: "false" }],
    [endpoint, call, { Authorization: "Basic abc" }, hosted],
    [endpoint, call, { Cookie: "private" }, hosted],
    [endpoint, call, bearer, { ...hosted, UPSTREAM_URL: "http://internal.example" }],
    [endpoint, call, bearer, { ...hosted, UPSTREAM_URL: "https://user:pass@example.com" }],
    [endpoint, call, bearer, { ...hosted, MAX_UPSTREAM_BYTES: "-1" }],
  ]) assert.ok((await post(path, data, headers, bindings)).error);
  assert.equal(seen.length, 5);
});

test("mode metadata exposes limits but never the private URL", async () => {
  const policy = async env => (await worker.fetch(new Request("https://unit.test/api/config"), env)).json();
  assert.deepEqual(await policy({}), { self: false, forwardAuth: false, max: 49152 });
  assert.deepEqual(await policy(hosted), { self: true, forwardAuth: true, max: 1048576 });
  assert.deepEqual(await policy({ SELF_HOSTED: true, MAX_UPSTREAM_BYTES: 200000 }),
    { self: true, forwardAuth: false, max: 200000 });
});

test("public MCP endpoints reject credentials before upstream fetch", async () => {
  globalThis.fetch = async (_, options) => {
    const { id, method } = JSON.parse(options.body);
    return Response.json({
      jsonrpc: "2.0",
      id,
      result: method === "tools/list" ? { tools: [tool] } : { content: [] },
    });
  };
  const { endpoint } = await post("/api/create", { ...config, limitKiB: 0 });
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls++;
    throw new Error("Credential request reached the upstream");
  };
  const credentialHeaders = [
    { Authorization: "Bearer secret" },
    { Cookie: "session=secret" },
    { "Proxy-Authorization": "Bearer secret" },
    { "X-API-Key": "secret" },
    { "X-Auth-Token": "secret" },
  ];
  for (const headers of credentialHeaders) {
    const blocked = await post(
      endpoint,
      rpc("tools/call", { name: "search" }),
      headers,
    );
    assert.equal(blocked.status, 400);
    assert.match(blocked.error.message, /do not accept credentials|unsupported/);
    const named = await post(
      "/firewall/cloudflare/strict/mcp",
      rpc("ping"),
      headers,
    );
    assert.equal(named.status, 400);
  }
  assert.equal(upstreamCalls, 0);
});
let endpoint,
  calls = [];
test("bounded output is deterministic and structured samples remain JSON", () => {
  const rows = Array.from({ length: 300 }, (_, index) => ({
    title: "Title " + index,
    style: "a".repeat(240),
    details: { text: "log".repeat(150) },
  }));
  const result = {
    content: [{ type: "text", text: JSON.stringify({ rows }) }],
  };
  const output = limitOutput(result, 4096);
  assert.deepEqual(output, limitOutput(result, 4096));
  assert.ok(Buffer.byteLength(JSON.stringify(output)) <= 4096);
  const summary = JSON.parse(output.content[0].text).rows;
  assert.equal(summary.totalItems, 300);
  assert.equal(summary.sample[0].title, "Title 0");
  assert.ok(summary.sample[0].style.startsWith("aaa"));
  assert.doesNotMatch(JSON.stringify(output), /slimmer_read/);
  assert.match(
    output.content.at(-1).text,
    /^\[Output trimmed · .+\. Narrow the query for more detail\.\]$/,
  );
});

test("firewall reads a split SSE result without forwarding credentials", async () => {
  const received = [];
  globalThis.fetch = async (target, options) => {
    received.push(target);
    assert.equal(new Headers(options.headers).has("authorization"), false);
    const { id, method } = JSON.parse(options.body);
    if (method === "ping")
      return new Response('{ "jsonrpc": "2.0", "id": 0, "result": {} }', {
        headers: { "Content-Type": "application/json" },
      });
    const data = JSON.stringify({
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: "x".repeat(8000) }] },
    });
    const body = new ReadableStream({
      start(controller) {
        for (const part of [
          "event: message\r",
          "\ndata: " + data + "\r\n",
          "\r",
          "\n",
        ])
          controller.enqueue(new TextEncoder().encode(part));
      },
    });
    return new Response(body, {
      headers: { "Content-Type": "text/event-stream" },
    });
  };
  const path = "/firewall/cloudflare/strict/mcp";
  const denied = {
    ...env,
    LIMITER: { limit: async () => ({ success: false }) },
  };
  assert.equal((await post(path, rpc("ping"), {}, denied)).status, 429);
  assert.equal(received.length, 0);
  const ping = await post(path, rpc("ping"));
  assert.deepEqual(ping.result, {});
  const output = await post(
    path,
    rpc("tools/call", { name: "search" }),
  );
  assert.equal(output.id, 0);
  assert.match(output.result.content.at(-1).text, /Output trimmed/);
  assert.deepEqual(received, [url, url]);
});
test("SSE handles multiline JSON and split UTF-8 and cancels after the matching frame", async () => {
  const text = "sample: \u{1f375}";
  const payload = [
    ": ping\r\n\r\n",
    'data: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\n',
    'data: {"jsonrpc":"2.0","id":0,\r\n',
    'data: "result":{"content":[{"type":"text","text":' +
      JSON.stringify(text) +
      "}]}}\r\n\r\n",
  ].join("");
  const input = new TextEncoder().encode(payload);
  let canceled = false;
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          for (let i = 0; i < input.length; i++)
            controller.enqueue(input.subarray(i, i + 1));
        },
        cancel() {
          canceled = true;
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    );
  const response = await post(
    "/firewall/cloudflare/strict/mcp",
    rpc("tools/call", { name: "search" }),
  );
  assert.equal(response.result?.content[0].text, text);
  assert.equal(canceled, true);
});

test("large wire bodies can still contain small unchanged results", () => {
  const result = { structuredContent: { ok: true } };
  assert.equal(limitOutput(result, 4096, 1024 * 1024), result);
});
test("paged SSE and JSON with selected tools", async () => {
  globalThis.fetch = async (target, options) => {
    assert.equal(target, url);
    assert.equal(options.redirect, "manual");
    const { id, params, method } = JSON.parse(options.body);
    calls.push(method);
    if (method === "tools/call")
      return Response.json({ jsonrpc: "2.0", id, result: { content: [] } });
    if (params.cursor)
      return Response.json({ jsonrpc: "2.0", id, result: { tools: [tool] } });
    const data = JSON.stringify({
      jsonrpc: "2.0",
      id,
      result: { tools: [{ ...tool, name: "skip" }], nextCursor: "next" },
    });
    return new Response("event: message\r\ndata: " + data + "\r\n\r\n", {
      headers: { "content-type": "text/event-stream" },
    });
  };
  endpoint = (await post("/api/create", config)).endpoint;
  assert.ok(endpoint);
  const result = await post(endpoint, rpc("tools/list"));
  assert.equal(result.id, 0);
  assert.deepEqual(result.result.tools, slim([tool], ["search"], "Compact"));
  assert.equal(calls.length, 4);
  for (const mode of ["Safe", "Compact", "Aggressive"]) {
    const [t] = slim([tool], ["search"], mode);
    assert.deepEqual(t.inputSchema, tool.inputSchema);
    assert.equal(
      t.description.length,
      { Safe: 600, Compact: 360, Aggressive: 100 }[mode],
    );
  }
});
test("deny before fetch, including header conflicts, modified tokens and foreign origins", async () => {
  const count = calls.length;
  const call = rpc("tools/call", { name: "skip" });
  assert.equal((await post(endpoint, call)).error.code, -32602);
  assert.equal(
    (await post(endpoint, call, { "Mcp-Name": "search" })).status,
    400,
  );
  const configPart = new URL(endpoint).pathname.match(/^\/p\/([\w-]+)\/mcp$/)[1];
  const decoded = JSON.parse(
    Buffer.from(configPart, "base64url").toString("utf8"),
  );
  decoded.url = "https://example.org/mcp";
  const modified = Buffer.from(JSON.stringify(decoded)).toString("base64url");
  assert.equal((await post(`/p/${modified}/mcp`, call)).status, 400);
  assert.equal(
    (await post(endpoint, call, { Origin: "https://example.org" })).status,
    403,
  );
  assert.equal((await post("/api/inspect", { url: url + "?x" })).status, 400);
  assert.equal(
    (await post(endpoint, rpc("resources/list"))).error.code,
    -32601,
  );
  assert.equal((await post(endpoint, [call])).status, 400);
  assert.equal((await post(endpoint, { a: "a".repeat(65536) })).status, 413);
  assert.equal(calls.length, count);
});
test("modern discovery and call require matching metadata", async () => {
  const version = "2026-07-28",
    headers = {
      "Mcp-Method": "server/discover",
      "MCP-Protocol-Version": version,
    };
  const _meta = {
    "io.modelcontextprotocol/protocolVersion": version,
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  assert.equal(
    (await post(endpoint, rpc("server/discover"), headers)).status,
    400,
  );
  assert.deepEqual(
    (await post(endpoint, rpc("server/discover", { _meta }), headers)).result
      .supportedVersions,
    [version],
  );
  const call = rpc("tools/call", { _meta, name: "search" });
  const h = { ...headers, "Mcp-Method": "tools/call", "Mcp-Name": "search" };
  assert.equal((await post(endpoint, call, h)).result.resultType, "complete");
});
test("reject unknown names, session servers, redirects, oversized and mismatched responses", async () => {
  assert.equal(
    (await post("/api/create", { ...config, names: ["other"] })).status,
    400,
  );
  for (const r of [
    new Response("", { headers: { "mcp-session-id": "a" } }),
    Response.redirect(url),
    Response.json({ jsonrpc: "2.0", id: 2, result: { tools: [] } }),
    new Response("a".repeat(upstreamBodyLimit + 1)),
    new Response("", { status: 401 }),
  ]) {
    globalThis.fetch = async () => r;
    assert.ok((await post("/api/inspect", { url })).error);
  }
});
test("upstream cap accepts the last byte and cancels oversized JSON and SSE", async () => {
  const path = "/firewall/cloudflare/strict/mcp";
  const call = rpc("tools/call", { name: "search" });
  globalThis.fetch = async (_, options) => {
    const { id } = JSON.parse(options.body);
    return Response.json({ jsonrpc: "2.0", id, result: { tools: [tool] } });
  };
  const off = (await post("/api/create", { ...config, limitKiB: 0 })).endpoint;
  const json = JSON.stringify({
    jsonrpc: "2.0",
    id: 0,
    result: { content: [] },
  });
  const encode = new TextEncoder();
  for (const format of ["application/json", "text/event-stream"]) {
    const sse = format === "text/event-stream";
    const prefix = (sse ? "data: " : "") + json;
    const suffix = sse ? "\r\n\r\n" : "";
    const exact =
      prefix +
      " ".repeat(upstreamBodyLimit - prefix.length - suffix.length) +
      suffix;
    globalThis.fetch = async () =>
      new Response(exact, { headers: { "Content-Type": format } });
    assert.deepEqual((await post(path, call)).result, { content: [] });

    for (const known of [true, false]) {
      const chunks = [
        encode.encode(exact.slice(0, -8)),
        encode.encode(" ".repeat(9)),
      ];
      let reads = 0;
      let canceled = false;
      globalThis.fetch = async () =>
        new Response(
          new ReadableStream(
            {
              pull(controller) {
                assert.ok(
                  reads < chunks.length,
                  "Must stop before requesting the next chunk",
                );
                controller.enqueue(chunks[reads++]);
              },
              cancel() {
                canceled = true;
              },
            },
            { highWaterMark: 0 },
          ),
          {
            headers: {
              "Content-Type": format,
              ...(known
                ? { "Content-Length": String(upstreamBodyLimit + 1) }
                : {}),
            },
          },
        );
      const response = await post(path, call);
      assert.equal(response.status, 200);
      assert.equal(response.id, 0);
      assert.equal(response.result.isError, true);
      assert.match(
        response.result.content[0].text,
        /Narrow the query or request fewer results/,
      );
      assert.equal(reads, known ? 0 : 2);
      assert.ok(canceled);
    }
  }
  globalThis.fetch = async () =>
    new Response(" ".repeat(upstreamBodyLimit + 1), {
      headers: { "Content-Type": "application/json" },
    });
  const offResponse = await post(off, call);
  assert.equal(offResponse.status, 200);
  assert.equal(offResponse.result.isError, true);
  assert.match(
    offResponse.result.content[0].text,
    /Narrow the query or request fewer results/,
  );
  const modern = await post(
    off,
    {
      jsonrpc: "2.0",
      id: "modern",
      method: "tools/call",
      params: {
        name: "search",
        arguments: {},
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    },
    {
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/call",
      "Mcp-Name": "search",
    },
  );
  assert.equal(modern.status, 200);
  assert.equal(modern.result.isError, true);
  assert.equal(modern.result.resultType, "complete");
  assert.equal(
    modern.result._meta["io.modelcontextprotocol/serverInfo"].name,
    "mcp-slimmer",
  );
  const oversizedRequest = await post(path, {
    ...call,
    params: { name: "search", padding: "x".repeat(65536) },
  });
  assert.equal(oversizedRequest.status, 413);
});
test("compression keeps fields named examples and schema constraints", () => {
  const t = {
    ...tool,
    inputSchema: {
      properties: {
        examples: { type: "string", enum: ["ok"], examples: ["ok"] },
      },
      required: ["examples"],
    },
    outputSchema: { type: "object" },
  };
  const [compact] = slim([t], ["search"], "Compact");
  assert.deepEqual(compact.inputSchema, {
    properties: { examples: { type: "string", enum: ["ok"] } },
    required: ["examples"],
  });
  assert.ok(compact.outputSchema);
  assert.ok(!slim([t], ["search"], "Aggressive")[0].outputSchema);
  assert.ok(t.inputSchema.properties.examples.examples);
});
