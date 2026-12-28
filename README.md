# MCP Slimmer

A stateless MCP output firewall for agents without shell or filesystem access.

MCP Slimmer sits between your agent and a Streamable HTTP MCP server. Choose which tools to expose, keep specific JSON fields, and cap result sizes before they reach the agent’s context window. The proxy processes requests and responses in memory without retaining their bodies.

Use the public demo for supported public servers, or self-host on Cloudflare Workers to connect to a private upstream. If your agent has shell access and supports Skills, [mcp2skills](https://github.com/CODE-A-DUCK/mcp2skills) turns a large, stateless MCP catalog into a portable Agent Skill with a zero-dependency Node runner.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/CODE-A-DUCK/MCP-Slimmer)

### Live schema samples

Measured through the local proxy by `npm run test:live`. Values are exact serialized schema byte counts after selecting one tool, not token estimates. Pass a server slug after the optional base URL to run a targeted check when an upstream rate-limits requests.

| Server | Tools exposed | Schema bytes before → after |
| --- | ---: | ---: |
| Cloudflare Docs | 2 → 1 | 1,734 B → 1,233 B |
| OpenAI Docs | 5 → 1 | 3,069 B → 702 B |
| DeepWiki | 3 → 1 | 1,709 B → 507 B |
| Context7 | 2 → 1 | 5,895 B → 1,402 B |
| Stremit Dev & Security | 4 → 1 | 1,542 B → 325 B |
| Stremit Reader & Transcripts | 3 → 1 | 1,153 B → 357 B |

The catalog also includes Stremit Research, Finance & Macro, News & Trends, Media & Culture, Geo & Places, Imagine, Twilio Docs, and String Web Access. Each additional endpoint returned a successful real `tools/call` through the local firewall. These endpoints are checked for actual availability separately from the schema byte samples above.

## Deployment modes

| Setting | Public (default) | Self-hosted |
| --- | --- | --- |
| Destination | HTTPS servers in [servers.js](./servers.js) | One operator-configured HTTPS URL |
| Authorization | Rejected | Bearer only when explicitly enabled |
| Upstream response limit | 48 KiB | 1 MiB by default, configurable up to 8 MiB |
| Output presets | 4, 16, 32 KiB | 4, 16, 32 KiB |

The [public demo](https://mcp-slimmer.codeaduck.uk/) needs no configuration. Running locally also defaults to public mode. Never send private credentials to the demo.

For self-hosting, use a separate Worker under your control. Set the following variables in its Wrangler `vars` object, or in a local ignored `.dev.vars` file using the syntax below:

```dotenv
SELF_HOSTED=true
UPSTREAM_URL=https://mcp.internal.example/mcp
FORWARD_AUTH=true
MAX_UPSTREAM_BYTES=1048576
```

Use an upstream reachable from the Worker. Private network connectivity and access controls on the Worker must be configured separately. The URL must have no userinfo or fragment. Redirects are never followed. The byte limit counts the entire response including JSON-RPC and SSE framing. Set a positive integer, at most 8388608. Public mode ignores overrides.

Connect directly to `/firewall/self/balanced/mcp`, replacing `balanced` with `strict` or `relaxed` as needed. In self-hosted mode public provider routes are disabled. The setup UI uses the fixed destination. For API setup, omit `url` or use `"url":"self"` in `/api/inspect` and `/api/create`. Endpoint URLs contain the alias, tool names and settings, never the configured destination or authorization header.

Bearer forwarding defaults to off. When enabled, the caller supplies `Authorization: Bearer <token>` on each request. The UI can send a token for inspection and setup. Configure the MCP client separately. No OAuth flow or token storage is provided. The upstream must enforce permissions. Cookie, Proxy-Authorization, X-API-Key and X-Auth-Token are rejected in both modes.

### Client setup

Create an endpoint in the UI and add it to a Streamable HTTP client. The URL is unsigned and editable. Tool selection and projection do not enforce access control.

```json
{
  "mcpServers": {
    "slimmer": {
      "type": "http",
      "url": "https://<your-worker>.workers.dev/p/<encoded-config>/mcp"
    }
  }
}
```

Harness configuration formats vary. The UI's **Copy Prompt** gives setup instructions for the selected harness.

## Limits and behavior

The UI offers `Off`, `4 KiB`, `16 KiB`, and `32 KiB`. Named routes offer these fixed presets:

| Route preset | Result limit |
| --- | ---: |
| `strict` | 4 KiB |
| `balanced` | 16 KiB |
| `relaxed` | 32 KiB |

Result limits apply to the serialized tool result, including the trim receipt, and exclude the JSON-RPC envelope. `Off` disables result reduction; it does not disable the separate upstream wire limit.

The public upstream wire limit is 48 KiB, including the JSON-RPC envelope and SSE framing. On an oversized `tools/call` response, the Worker cancels the upstream stream and returns HTTP 200 with a valid JSON-RPC result containing `isError: true` and a short instruction to narrow the query, following the [MCP tool result error shape](https://modelcontextprotocol.io/specification/2025-11-25/server/tools). Oversized inbound requests still return HTTP 413. The configured ceiling applies to every mode, including `Off`.

JSON and SSE tool results are matched by JSON-RPC ID. Non-tool SSE responses are read as finite responses and remain subject to the configured cap and 15-second upstream timeout. Session headers are unsupported: incoming `Mcp-Session-Id` headers are rejected, and an upstream response containing one is rejected.

The transformation is deterministic. Kept fields come from the matched upstream result; the Worker adds only fixed receipt, summary, and error text. Upstream tool text is still untrusted content and may itself contain instruction-like text.

Optional JSON paths use dot notation, for example `rows.title`. Paths automatically traverse arrays, so there is no `[]` syntax. Fields that do not match any path are dropped. Tool errors bypass projection so the caller can read retry instructions. The output budget still applies to errors. Projection is not a redaction boundary.

Compaction preserves nulls, empty collections and field names such as `coordinates` in retained records. Sampling can still omit records and deeply nested data. A notice identifies omitted non-text blocks, including images.

Requests with an `Origin` header must use the same origin as the Worker. Cross-origin browser harnesses are not supported. The deployment determines which upstream URLs are allowed.

## Edge measurements

These are recorded HTTPS runs through Workers Free using large synthetic JSON and SSE fixtures. They are observations from the CSV files in this repository, not estimates. A missing CPU value means Cloudflare did not report a CPU reading for that request; missing values are excluded, never counted as zero. These measurements predate the changes to field preservation. The HTTP 200 `isError` overflow response was added after these CPU sweeps and is covered by unit and local live tests, not by a new edge CPU sweep.

| Input size | Responses | CPU readings | Highest reported CPU |
| ---: | ---: | ---: | ---: |
| 48 KiB boundary sweep, JSON and SSE | 53/53 valid | 29 | 9 ms |
| 64 KiB sweep, JSON and SSE | 37/37 valid | 22 | 24 ms |
| 512 KiB sweep, JSON and SSE | 16/16 valid | 10 | 27 ms |
| About 1 MiB optimized fixtures, JSON and SSE | 81/81 valid | 23 | 29 ms |

The previous 48 KiB boundary stayed below 10 ms in every reported CPU reading. Larger inputs exceeded 10 ms in some runs. Check CPU headroom before increasing the self-hosted limit to Workers Free. See [`edge-cpu-upstream-limit.csv`](./edge-cpu-upstream-limit.csv) and [`edge-cpu-benchmark-optimized.csv`](./edge-cpu-benchmark-optimized.csv) for the per-request records. Local `bench.mjs` timings are not edge CPU measurements.

Cloudflare documents a 10 ms CPU limit per invocation for the Workers Free plan. The actual limit and other plan quotas can change; check the current [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) before deployment.

## Run and deploy

```sh
npm ci
npm run dev
```

Open [http://localhost:8787](http://localhost:8787).

For the Deploy to Cloudflare button, keep the default commands. No secrets or environment variables are required.

To deploy locally using the default `workers.dev` domain:

```sh
npx wrangler login
npm run build
npx wrangler deploy
```

Sign in with Wrangler once. Future deployments use the same two commands.

## Verify

```sh
npm run check
npm run test:browser
npm run test:live
npm run test:live -- http://localhost:8787 stremit-research
node bench.mjs
npm run eval
```

`npm run check` builds the app, generates Worker types, runs TypeScript and Svelte checks, executes unit tests, and performs a Wrangler dry run. `test:browser` exercises the local Worker in Chrome. `test:live` calls the configured public MCP servers through the local Worker. `bench.mjs` measures synthetic fixtures locally.

`npm run eval` runs 15 deterministic synthetic extraction fixtures against the real compaction and JSON-path projection functions. It reports exact serialized payload bytes and answer-anchor retention; it does not run a model or estimate tokens. These fixtures validate transformation behavior, not real-world MCP task success.

These fixtures put the requested record in the middle of a long array. Balanced and explicit field selection each retained 15/15 answers. Strict retained 0/15 because its preview sampled only the first records. Use field selection or narrow the upstream query when a specific record matters.

For optional cloud-model task checks, fill `LLMS_URL` and `LLMS_KEY` at the top of `eval.mjs`, then pass the model ID directly. Use `npm run eval:models -- --model=<id>` for Anthropic Messages, `npm run eval:openai -- --model=<id>` for OpenAI Chat Completions, or `npm run eval:responses -- --model=<id>` for OpenAI Responses. Multiple model IDs can be comma-separated. It compares direct and compacted payloads with temperature 0 and reads exact provider input-token usage (`input_tokens` or `prompt_tokens`). This is a prompt-only extraction check, not a native MCP harness test. It makes 30 requests per model, does not retry, and prints only aggregate input usage and exact-answer counts.

Historical model run before the compaction changes (2026-12-28, 15 deterministic fixtures):

| Model | Provider input tokens, direct → balanced | Exact answers, direct → balanced |
| --- | ---: | ---: |
| `gpt-6.3-astra` | 57,885 → 37,155 (−35.81%) | 15/15 → 15/15 |

This is one prompt-only run against the configured endpoint. It records the API's reported input-token usage and exact-answer checks; it is not a native MCP harness success-rate result.

## License

[MIT](./LICENSE)
