import { servers, bytes, upstreamBodyLimit } from "./core.js";
import { providerCatalog } from "./servers.js";
import assert from "node:assert/strict";
const base = process.argv[2] || "http://localhost:8787";
const providerFilter = process.argv[3];
const probeProfiles = {
  "stremit-dev": {
    name: "lookup_package",
    arguments: { package: "lodash" },
  },
  "stremit-reader": {
    name: "read_webpage_markdown",
    arguments: { url: "https://developers.openai.com/learn/docs-mcp" },
  },
  "stremit-research": {
    name: "search_arxiv",
    arguments: { query: "model context protocol" },
  },
  "stremit-finance": {
    name: "get_exchange_rates",
    arguments: { from_currency: "MYR" },
  },
  "stremit-news": {
    name: "read_rss_feed",
    arguments: {
      feed_url: "https://feeds.bbci.co.uk/news/world/rss.xml",
      max_items: 2,
    },
  },
  "stremit-media": {
    name: "search_books",
    arguments: { query: "Model Context Protocol" },
  },
  "stremit-geo": {
    name: "geocode_place",
    arguments: { query: "Kuala Lumpur" },
  },
  twilio: {
    name: "twilio__search",
    arguments: { query: "send SMS" },
  },
  "stremit-imagine": {
    name: "list_image_models",
    arguments: {},
  },
  string: {
    name: "web_access_search",
    arguments: { query: "MCP Streamable HTTP" },
  },
};
async function post(url, data, headers = {}, allowUpstreamLimit = false) {
  const r = await fetch(url, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify(data),
  });
  if (r.status === 202) return;
  const b = await r.json();
  if (allowUpstreamLimit && r.status === 200 && b.result?.isError) {
    assert.equal(b.id, data.id);
    const limit = upstreamBodyLimit.toLocaleString("en-US");
    assert.ok(
      b.result.content?.[0]?.text.includes(
        limit + " byte limit. Narrow the query",
      ),
    );
    return b;
  }
  assert.ok(r.ok, JSON.stringify(b.error));
  return b;
}
const serverEntries = Object.entries(servers).filter(([serverName, url]) => {
  if (!providerFilter) return true;
  return (
    serverName === providerFilter ||
    providerCatalog.find((item) => item.url === url)?.slug === providerFilter
  );
});
assert.ok(serverEntries.length, `No configured server matches ${providerFilter}`);

for (const [serverName, url] of serverEntries) {
  const provider = providerCatalog.find((item) => item.url === url).slug;
  const { tools } = await post(base + "/api/inspect", { url });
  const profile = probeProfiles[provider];
  const selected = profile
    ? tools.find((tool) => tool.name === profile.name)
    : (tools.find(
        (tool) =>
          tool.name.includes("search") && !tool.name.includes("sample"),
      ) ??
      tools.find((tool) => tool.name === "read_wiki_structure") ??
      tools[0]);
  assert.ok(selected, `${serverName}: probe tool is missing`);
  const name = selected.name;
  const { endpoint } = await post(base + "/api/create", {
    url,
    names: [name],
    mode: "Compact",
  });

  const version = "2026-07-28";
  for (const method of ["server/discover", "tools/list"]) {
    const response = await post(
      endpoint,
      {
        jsonrpc: "2.0",
        id: 42,
        method,
        params: {
          _meta: {
            "io.modelcontextprotocol/protocolVersion": version,
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      },
      { "MCP-Protocol-Version": version, "Mcp-Method": method },
    );
    assert.equal(response.result.resultType, "complete");
    if (method === "tools/list")
      assert.deepEqual(
        response.result.tools.map((t) => t.name),
        [name],
      );
  }
  async function rpc(method, params = {}, allowUpstreamLimit = false) {
    const b = await post(
      endpoint,
      {
        jsonrpc: "2.0",
        id: "live",
        method,
        params,
      },
      {},
      allowUpstreamLimit,
    );
    assert.equal(b.id, "live");
    return b;
  }
  assert.ok(
    (
      await rpc("initialize", {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      })
    ).result.capabilities.tools,
  );
  await post(endpoint, { jsonrpc: "2.0", method: "notifications/initialized" });
  const { result } = await rpc("tools/list");
  assert.deepEqual(
    result.tools.map((t) => t.name),
    [name],
  );
  assert.equal(
    (await rpc("tools/call", { name: tools.find((t) => t.name !== name).name }))
      .error.message,
    "Tool not enabled",
  );
  const arguments_ = profile?.arguments ??
    (provider === "deepwiki"
      ? { repoName: "modelcontextprotocol/typescript-sdk" }
      : provider === "context7"
        ? { libraryName: "Svelte", query: "Svelte components and runes" }
        : {
            query: "getting started with serverless functions",
            ...(provider === "openai" ? { limit: 1 } : {}),
          });
  const params = {
    name,
    arguments: arguments_,
  };
  const call = await rpc("tools/call", params);
  if (call.result?.isError)
    console.log(provider, "endpoint returned the upstream limit");
  else assert.ok(call.result?.content?.length);

  const firewall = base + "/firewall/" + provider + "/strict/mcp";
  const preview = await post(
    firewall,
    { jsonrpc: "2.0", id: 12, method: "tools/call", params },
    {},
  );
  assert.equal(preview.id, 12);
  if (preview.result?.isError) {
    console.log(provider, "Firewall returned the upstream limit");
  } else {
    assert.ok(preview.result?.content?.length);
    const size = bytes(preview.result);
    assert.ok(size <= 4096);
    console.log(provider, "Firewall result bytes:", size);
  }
  console.log(
    serverName,
    tools.length,
    "-> 1",
    bytes(tools),
    "->",
    bytes(result.tools),
    name,
    "OK",
  );
}
