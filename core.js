import { servers } from "./servers.js";
export { servers };
export const modes = ["Safe", "Compact", "Aggressive"];
export const upstreamBodyLimit = 256 * 1024;
export const outputLimits = [0, 4, 16, 32];
// Walk schema keywords only. A user property named "examples" is data.
function clearExamples(schema) {
  if (!schema || typeof schema !== "object") return;
  delete schema.examples;
  for (const key of [
    "properties",
    "patternProperties",
    "$defs",
    "definitions",
    "dependentSchemas",
  ]) {
    for (const child of Object.values(schema[key] ?? {})) clearExamples(child);
  }
  for (const key of [
    "items",
    "additionalProperties",
    "contains",
    "if",
    "then",
    "else",
    "not",
    "oneOf",
    "anyOf",
    "allOf",
    "prefixItems",
  ]) {
    const child = schema[key];
    if (Array.isArray(child)) child.forEach(clearExamples);
    else clearExamples(child);
  }
}
export function slim(tools, names, mode, limitKiB = 0, paths = []) {
  const selected = tools
    .filter((t) => names.includes(t.name))
    .map((t) => {
      // A text preview cannot promise the original structured output schema.
      if (limitKiB || paths.length) {
        t = { ...t };
        delete t.outputSchema;
      }
      if (mode === "Safe") return t;
      t = structuredClone(t);
      delete t.examples;
      clearExamples(t.inputSchema);
      if (mode === "Aggressive") delete t.outputSchema;
      else clearExamples(t.outputSchema);
      if (!t.description) return t;
      const limit = mode === "Compact" ? 360 : 100;
      const d = t.description.trim().replace(/\s+/g, " ");
      return {
        ...t,
        description: d.length > limit ? d.slice(0, limit - 1) + "…" : d,
      };
    });
  return selected;
}
export function bytes(tools) {
  return new TextEncoder().encode(JSON.stringify(tools)).length;
}
