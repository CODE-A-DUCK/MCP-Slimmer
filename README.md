# MCP Slimmer

MCP Slimmer is a stateless output firewall for Streamable HTTP MCP servers. It trims large tool results before they reach an agent harness. Request and response bodies are processed in memory and are not retained.

To turn an MCP tool catalog into a runnable agent skill with on-demand references, use [mcp2skills](https://github.com/CODE-A-DUCK/mcp2skills).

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

## Try it

The hosted endpoint exposes the public MCP servers listed in [`servers.js`](./servers.js). Its allowlist is an intentional SSRF boundary. To add a public upstream to a self-hosted deployment, add it to `servers.js`; the UI and proxy routes use the same catalog.

Create an endpoint in the UI, then add its URL to a harness that supports Streamable HTTP. The URL encodes the selected public server and tools; it is not signed or private. Anyone can change its settings or call the selected tools. The proxy only accepts the public servers in [`servers.js`](./servers.js), and rejects `Authorization`, `Cookie`, `Proxy-Authorization`, `X-API-Key`, and `X-Auth-Token` before contacting an upstream. Those request headers still reach Cloudflare and the Worker process first; this rejection does not prove an operator cannot inspect them. Local and hosted deployments both reject credentials. For authenticated tools, connect your client directly to the upstream server.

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

The upstream wire limit is 256 KiB, including the JSON-RPC envelope and SSE framing. On an oversized `tools/call` response, the Worker cancels the upstream stream and returns HTTP 200 with a valid JSON-RPC result containing `isError: true` and a short instruction to narrow the query, following the [MCP tool result error shape](https://modelcontextprotocol.io/specification/2025-11-25/server/tools). Oversized inbound requests still return HTTP 413. The 256 KiB ceiling applies to every mode, including `Off`.

JSON and SSE tool results are matched by JSON-RPC ID. Non-tool SSE responses are read as finite responses and remain subject to the 256 KiB cap and 15-second upstream timeout. Session headers are unsupported: incoming `Mcp-Session-Id` headers are rejected, and an upstream response containing one is rejected.

The transformation is deterministic. Kept fields come from the matched upstream result; the Worker adds only fixed receipt, summary, and error text. Upstream tool text is still untrusted content and may itself contain instruction-like text.

Optional JSON paths use dot notation, for example `rows.title`. Paths automatically traverse arrays, so there is no `[]` syntax. Fields that do not match any path are dropped. Tool errors bypass projection so the caller can read retry instructions. The output budget still applies to errors. Projection is not a redaction boundary.

Compaction preserves nulls, empty collections and field names such as `coordinates` in retained records. Sampling can still omit records and deeply nested data. A notice identifies omitted non-text blocks, including images.

Requests with an `Origin` header must use the same origin as the Worker. Cross-origin browser harnesses are not supported. Upstream URLs must match the HTTPS allowlist in `servers.js`.

## Edge measurements

These are recorded HTTPS runs through Workers Free using large synthetic JSON and SSE fixtures. They are observations from the CSV files in this repository, not estimates. A missing CPU value means Cloudflare did not report a CPU reading for that request; missing values are excluded, never counted as zero. These measurements predate the 256 KiB limit and the changes to field preservation. The HTTP 200 `isError` overflow response was added after these CPU sweeps and is covered by unit and local live tests, not by a new edge CPU sweep.

| Input size | Responses | CPU readings | Highest reported CPU |
| ---: | ---: | ---: | ---: |
| 48 KiB boundary sweep, JSON and SSE | 53/53 valid | 29 | 9 ms |
| 64 KiB sweep, JSON and SSE | 37/37 valid | 22 | 24 ms |
| 512 KiB sweep, JSON and SSE | 16/16 valid | 10 | 27 ms |
| About 1 MiB optimized fixtures, JSON and SSE | 81/81 valid | 23 | 29 ms |

The previous 48 KiB boundary stayed below 10 ms in every reported CPU reading. Larger inputs exceeded 10 ms in some runs. Check CPU headroom before deploying the higher limit to Workers Free. See [`edge-cpu-upstream-limit.csv`](./edge-cpu-upstream-limit.csv) and [`edge-cpu-benchmark-optimized.csv`](./edge-cpu-benchmark-optimized.csv) for the per-request records. Local `bench.mjs` timings are not edge CPU measurements.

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
