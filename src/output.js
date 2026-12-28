import { mediaNotice } from "./compress.js";

export function project(result, paths) {
  if (!paths.length || result.isError === true) return result;
  const tree = Object.create(null);
  for (const path of paths) {
    let node = tree;
    for (const key of path.split(".")) node = node[key] ??= Object.create(null);
    node[""] = true;
  }
  function pick(value, node) {
    if (node[""]) return value;
    if (Array.isArray(value))
      return value
        .map((item) => pick(item, node))
        .filter((item) => item !== undefined);
    if (!value || typeof value !== "object") return;
    const out = Object.create(null);
    for (const key of Object.keys(node)) {
      if (!Object.hasOwn(value, key)) continue;
      const v = pick(value[key], node[key]);
      if (v !== undefined) out[key] = v;
    }
    return Object.keys(out).length ? out : undefined;
  }
  const content = [];
  function add(value) {
    const kept = pick(value, tree);
    if (kept !== undefined)
      content.push({ type: "text", text: JSON.stringify(kept) });
  }
  if (result.structuredContent != null) add(result.structuredContent);
  else if (Array.isArray(result.content)) {
    for (const block of result.content) {
      if (block?.type !== "text" || typeof block.text !== "string") continue;
      let data;
      try {
        data = JSON.parse(block.text);
      } catch {
        continue;
      }
      add(data);
    }
  }
  const isError = !content.length;
  if (isError)
    content.push({ type: "text", text: "No matching JSON fields. Check the endpoint field paths." });
  if (Array.isArray(result.content) && result.content.some(b => b?.type !== "text"))
    content.push(mediaNotice);
  return { content, isError };
}

export { limitOutput } from "./compress.js";
