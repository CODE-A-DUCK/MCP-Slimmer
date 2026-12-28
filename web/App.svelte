<script lang="ts">
  import { Checkbox, RadioGroup, Select } from "bits-ui";
  import { onDestroy, onMount, tick } from "svelte";
  import {
    bytes,
    modes,
    outputLimits,
    slim,
    upstreamBodyLimit,
  } from "../core.js";
  import { providerCatalog } from "../servers.js";
  import CopyField from "./CopyField.svelte";
  import ProviderIcon from "./ProviderIcon.svelte";
  type Tool = {
    name: string;
    description?: string;
    annotations?: { destructiveHint?: boolean };
  };
  const visibleLimits = outputLimits;
  let policy = $state({ self: false, forwardAuth: false, max: upstreamBodyLimit });
  let token = $state("");
  const hints = [
    "Selected tools only.",
    "Drops examples. Descriptions up to 360 characters.",
    "Drops output schemas. Descriptions up to 100 characters.",
  ];
  let url = $state(providerCatalog[0].url);
  let provider = $derived(providerCatalog.find((item) => item.url === url));
  let tools = $state.raw<Tool[]>([]);
  let names = $state<string[]>([]);
  let mode = $state(modes[0]);
  let limitKiB = $state(16);
  let fields = $state("");
  let paths = $derived(
    fields
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean),
  );
  let endpoint = $state("");
  let prompt = $derived(`Add remote MCP server "slimmer" to the current harness.
Transport: Streamable HTTP
URL: ${endpoint}${policy.forwardAuth ? "\nConfigure the upstream Bearer token separately in your client." : ""}

Keep existing MCP servers and verify the connection. If you can't edit setup, return the exact config and file path.`);
  let status = $state("");
  let pending = $state("");
  let toast = $state<{
    message: string;
    kind: "loading" | "error";
  } | null>(null);
  let output = $state<HTMLElement>();
  let request: AbortController | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let all = $derived(tools.map((t) => t.name));
  let risky = $derived(
    tools
      .filter(
        (t) =>
          t.annotations?.destructiveHint ||
          /^(delete|remove|destroy|drop|purge)_/i.test(t.name),
      )
      .map((t) => t.name),
  );
  let filtered = $derived(slim(tools, names, mode, limitKiB, paths));
  let before = $derived(bytes(tools));
  let after = $derived(bytes(filtered));
  let removed = $derived(tools.length - names.length);
  function clearToast() {
    clearTimeout(toastTimer);
    toast = null;
  }
  function showToast(message: string, kind: "loading" | "error") {
    clearTimeout(toastTimer);
    toast = { message, kind };
    if (kind === "error") {
      toastTimer = setTimeout(() => (toast = null), 4800);
    }
  }
  function invalidate() {
    request?.abort();
    endpoint = status = pending = "";
    clearToast();
  }
  function reset() {
    invalidate();
    fields = "";
    tools = [];
    names = [];
  }
  function select(next: string[]) {
    invalidate();
    names = next;
  }
  async function run(action: "inspect" | "create") {
    if (action === "inspect") reset();
    else invalidate();
    request = new AbortController();
    const { signal } = request;
    pending = action;
    status = action === "inspect" ? "Loading tools…" : "";
    if (action === "create") showToast("Verifying selection…", "loading");
    try {
      const response = await fetch("/api/" + action, {
        signal,
        method: "POST",
        credentials: "omit",
        headers: {
          "Content-Type": "application/json",
          ...(policy.forwardAuth && token ? { Authorization: "Bearer " + token } : {}),
        },
        body: JSON.stringify({ url: policy.self ? "self" : url, names, mode, limitKiB, paths }),
      });
      const data = await response.json();
      if (signal.aborted) return;
      if (!response.ok) throw Error(data.error);
      status = "";
      if (action === "inspect") {
        tools = data.tools;
        names = all;
        if (!tools.length) status = "No tools available.";
      } else {
        clearToast();
        endpoint = data.endpoint;
        await tick();
        output?.scrollIntoView({ block: "nearest" });
      }
    } catch (e) {
      if (!signal.aborted) {
        status = "";
        showToast(e instanceof Error ? e.message : "Request failed", "error");
      }
    } finally {
      if (!signal.aborted) pending = "";
    }
  }
  onMount(() => {
    fetch("/api/config", { credentials: "omit" })
      .then(async r => {
        if (!r.ok) throw Error();
        policy = await r.json();
      })
      .catch(() => showToast("Could not load server settings.", "error"));
    const combobox = document.querySelector<HTMLElement>("#server");
    if (!combobox) return;
    const updateActionHeight = () => {
      document.documentElement.style.setProperty(
        "--button-height",
        `${combobox.getBoundingClientRect().height * 0.86}px`,
      );
    };
    const observer = new ResizeObserver(updateActionHeight);
    observer.observe(combobox);
    updateActionHeight();
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--button-height");
    };
  });
  onDestroy(() => clearTimeout(toastTimer));
</script>

<header class="mx-auto flex w-[min(94%,980px)] items-center justify-between">
  <strong>MCP Slimmer</strong>
</header>
<main class="mx-auto w-[min(94%,980px)]">
  <h1 class="text-4xl font-semibold tracking-tight">
    Fewer tools. <em>More focus.</em>
  </h1>
  <p>Choose your tools and limit how much they return.</p>
  <form
    class="rounded-2xl bg-panel p-6"
    onsubmit={(e) => {
      e.preventDefault();
      run("inspect");
    }}
  >
    <label for="server">Server</label>
    <div class="row">
      <Select.Root
        type="single"
        disabled={policy.self}
        value={url}
        onValueChange={(v) => {
          if (v && v !== url) {
            reset();
            url = v;
          }
        }}
      >
        <Select.Trigger id="server">
          <span class="server-mark" aria-hidden="true">
            <ProviderIcon src={policy.self ? undefined : provider?.favicon} />
          </span>
          <span class="server-copy">
            {policy.self ? "Self-hosted" : provider?.name}<small>{policy.self ? "Configured upstream" : new URL(url).host}</small>
          </span>
          <span class="server-chevron" aria-hidden="true">
            <i class="ri-arrow-down-s-line"></i>
          </span>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content class="options" sideOffset={6}>
            <Select.Viewport class="option-list">
              {#each providerCatalog as item}
                <Select.Item
                  value={item.url}
                  label={item.name}
                  aria-label={item.name}
                  class="server-option"
                >
                  <span class="server-option-mark" aria-hidden="true">
                    <ProviderIcon src={item.favicon} />
                  </span>
                  <span class="server-option-copy">
                    {item.name}<small>{new URL(item.url).host}</small>
                  </span>
                  {#if item.url === url}<i
                      class="ri-check-line"
                      aria-hidden="true"
                    ></i>{/if}
                </Select.Item>
              {/each}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
      <button
        id="inspect"
        class="inline-flex items-center justify-center gap-2 server-action"
        disabled={pending === "inspect"}
      >
        <i class="ri-search-line" aria-hidden="true"></i>Inspect tools
      </button>
    </div>
    {#if policy.forwardAuth}
      <label for="token">Bearer token (optional)</label>
      <input id="token" type="password" autocomplete="off" bind:value={token} oninput={reset} />
      <p>Used for inspection and setup only. Configure your MCP client separately.</p>
    {/if}
  </form>
  <div
    id="status"
    class={{ loading: pending === "inspect" }}
    role={pending === "inspect" ? "progressbar" : "status"}
    aria-label={pending === "inspect" ? "Loading tools" : undefined}
  >
    {#if pending === "inspect"}
      <span class="loading-mark" aria-hidden="true">
        <i class="ri-loader-4-line"></i>
      </span>
      <span>{status}</span>
    {:else}
      {status}
    {/if}
  </div>
  {#if toast}
    <div
      id="toast"
      class={`toast${toast.kind === "error" ? " error" : ""}`}
      role={toast.kind === "error" ? "alert" : "status"}
      aria-live={toast.kind === "error" ? "assertive" : "polite"}
      aria-atomic="true"
    >
      <i
        class={toast.kind === "loading"
          ? "ri-loader-4-line toast-icon"
          : "ri-close-circle-line toast-icon"}
        aria-hidden="true"
      ></i>
      <span>{toast.message}</span>
    </div>
  {/if}
  {#if tools.length}
    <section>
      <article class="rounded-2xl bg-panel p-6">
        <div class="row">
          <h2>Tools <small>{names.length} / {tools.length}</small></h2>
          <button class="link" id="all" onclick={() => select(all)}>All</button>
          <button class="link" id="none" onclick={() => select([])}>
            None
          </button>
        </div>
        {#if risky.length}<button
            class="link"
            onclick={() => select(names.filter((n) => !risky.includes(n)))}
          >
            Exclude likely destructive tools
          </button>{/if}
        <div id="tools">
          {#each tools as tool, i (tool.name)}
            <label for={"tool-" + i}>
              <Checkbox.Root
                id={"tool-" + i}
                class="check"
                aria-label={tool.name}
                checked={names.includes(tool.name)}
                onCheckedChange={(checked) =>
                  select(
                    checked
                      ? [...names, tool.name]
                      : names.filter((n) => n !== tool.name),
                  )}
              >
                {#if names.includes(tool.name)}<i
                    class="ri-check-line"
                    aria-hidden="true"
                  ></i>{/if}
              </Checkbox.Root>
              <span>{tool.name}<small>{tool.description ?? ""}</small></span>
            </label>
          {/each}
        </div>
      </article>
      <aside class="rounded-2xl bg-panel p-6">
        <h2>Output limit</h2>
        <RadioGroup.Root
          class="segments"
          style={`--count: ${visibleLimits.length}; --index: ${visibleLimits.indexOf(limitKiB)}`}
          aria-label="Output limit"
          value={String(limitKiB)}
          onValueChange={(v) => {
            invalidate();
            limitKiB = Number(v);
          }}
        >
          {#each visibleLimits as size}
            <RadioGroup.Item value={String(size)}>
              <span>{size ? size + " KiB" : "Off"}</span>
            </RadioGroup.Item>
          {/each}
        </RadioGroup.Root>
        <p>
          Upstream limit · {policy.max / 1024} KiB
        </p>
        <label for="fields" class="block text-sm font-semibold">
          Keep JSON fields
        </label>
        <input
          id="fields"
          placeholder="rows.title, rows.url"
          maxlength="512"
          value={fields}
          oninput={(event) => {
            invalidate();
            fields = event.currentTarget.value;
          }}
          aria-describedby="fields-help"
        />
        <p id="fields-help">
          Optional. Applies to all tools. Unmatched text is dropped.
        </p>
        <h2>Compression</h2>
        <RadioGroup.Root
          id="modes"
          class={`segments mode-${mode.toLowerCase()}`}
          style={`--count: 3; --index: ${modes.indexOf(mode)}`}
          aria-label="Compression"
          value={mode}
          onValueChange={(v) => {
            invalidate();
            mode = v;
          }}
        >
          {#each modes as value}
            <RadioGroup.Item {value}><span>{value}</span></RadioGroup.Item>
          {/each}
        </RadioGroup.Root>
        <p>{hints[modes.indexOf(mode)]}</p>
        <h2>Tool definition size</h2>
        <div class="metric">Before <b>{before.toLocaleString()} B</b></div>
        <progress id="full" aria-label="Before" value="1" max="1"></progress>
        <div class="metric">After <b>{after.toLocaleString()} B</b></div>
        <progress aria-label="After" value={after} max={before}></progress>
        <strong id="delta">
          {Math.abs(after - before).toLocaleString()} B {after > before
            ? "added"
            : "saved"} · {removed} fewer upstream {removed === 1
            ? "tool"
            : "tools"}
        </strong>
        <button
          id="generate"
          class="inline-flex items-center justify-center gap-2"
          disabled={!names.length || !!pending}
          onclick={() => run("create")}
        >
          <i class="ri-link-m" aria-hidden="true"></i>Create endpoint
        </button>
      </aside>
    </section>
  {/if}
  {#if endpoint}
    <article id="output" class="rounded-2xl bg-panel p-6" bind:this={output}>
      <h2>MCP endpoint</h2>
      <CopyField id="endpoint" button="copy" label="URL" value={endpoint} />
      <CopyField
        id="prompt-value"
        button="setup"
        label="Prompt"
        value={prompt}
      />
      <p>Anyone with this link can use the selected tools.</p>
    </article>
  {/if}
</main>
