import { bytes } from "../core.js";

const noise = new Set([
  "style",
  "inlineStyle",
  "coordinates",
  "auditTimestamps",
]);
const omitted = (kind, count) => `[${kind}: ${count}]`;

function clip(text, size) {
  if (text.length <= size) return text;
  const start = text
    .slice(0, Math.floor(size * 0.8))
    .replace(/[\uD800-\uDBFF]$/, "");
  const end = text
    .slice(-Math.floor(size * 0.2))
    .replace(/^[\uDC00-\uDFFF]/, "");
  return `${start}\n[… ${text.length - start.length - end.length} characters omitted …]\n${end}`;
}

function shape(value) {
  if (typeof value === "string") return omitted("characters", value.length);
  if (Array.isArray(value)) return { totalItems: value.length };
  if (value && typeof value === "object") {
    let totalFields = 0;
    const fields = [];
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue;
      totalFields++;
      if (fields.length < 12) fields.push(key.slice(0, 48));
    }
    return { totalFields, fields };
  }
  return value;
}

function shorten(value, stage, report, path = "$", depth = 0) {
  if (--report.work < 0) {
    report.paths.add("$");
    return "[Additional data omitted]";
  }
  const object = value !== null && typeof value === "object";
  if (object && depth >= [32, 32, 7, 4][stage]) {
    report.mark(path);
    return Array.isArray(value) ? shape(value) : "[Nested object omitted]";
  }
  if (typeof value === "string" && stage >= 2) {
    const text = clip(value, stage === 2 ? report.textLimit : 160);
    if (text !== value) report.mark(path);
    return text;
  }
  if (Array.isArray(value)) {
    const limit = stage === 0 ? 2048 : stage === 3 ? 3 : report.items;
    const sample = [];
    for (let i = 0; i < Math.min(limit, value.length) && report.work > 0; i++)
      sample.push(shorten(value[i], stage, report, path + "[]", depth + 1));
    if (value.length > sample.length) {
      report.mark(path);
      return {
        totalItems: value.length,
        keptItems: sample.length,
        fields: shape(value[0])?.fields ?? [],
        sample,
      };
    }
    return sample;
  }
  if (!object) return value;
  const out = Object.create(null);
  let fields = 0;
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    if (report.work <= 0 || ++fields > [512, 256, 96, 24][stage]) {
      report.mark(path);
      return { ...shape(value), sample: out };
    }
    const child = value[key];
    const childPath = path.length < 96 ? path + "." + key.slice(0, 32) : path;
    if (
      noise.has(key) ||
      child == null ||
      (Array.isArray(child) && !child.length)
    ) {
      report.mark(childPath);
      continue;
    }
    const next = shorten(child, stage, report, childPath, depth + 1);
    if (
      next &&
      typeof next === "object" &&
      !Array.isArray(next) &&
      !Object.keys(next).length
    ) {
      report.mark(childPath);
      continue;
    }
    out[key] = next;
  }
  return out;
}

function unpack(text) {
  if (/^\s*[\[{]/.test(text)) {
    try {
      return JSON.parse(text);
    } catch {
      // Non-JSON content is treated as text.
    }
  }
  return text;
}

// Stop as soon as a lower bound exceeds the budget. Exact serialization is
// only needed if a large wire response might contain a small result.
function mightFit(value, budget) {
  function count(node, depth = 0) {
    if (budget < 0) return;
    if (depth > 128 && node && typeof node === "object") {
      budget = -1;
      return;
    }
    if (typeof node === "string") {
      budget -= node.length + 2;
    } else if (Array.isArray(node)) {
      budget -= Math.max(2, node.length + 1);
      for (let i = 0; budget >= 0 && i < node.length; i++)
        count(node[i], depth + 1);
    } else if (node && typeof node === "object") {
      budget -= 2;
      for (const key in node) {
        if (!Object.hasOwn(node, key)) continue;
        budget -= key.length + 3;
        count(node[key], depth + 1);
        if (budget < 0) break;
      }
    } else {
      budget--;
    }
  }
  count(value);
  return budget >= 0;
}

// The budget includes JSON escaping and the receipt.
export function limitOutput(result, limit, wireBytes = 0) {
  const large = wireBytes > limit * 2;
  if ((!large || mightFit(result, limit)) && bytes(result) <= limit)
    return result;
  const blocks = Array.isArray(result.content) ? result.content : [];
  const values =
    result.structuredContent != null
      ? [result.structuredContent]
      : blocks
          .slice(0, 16)
          .filter(
            (block) => block?.type === "text" && typeof block.text === "string",
          )
          .map((block) => unpack(block.text));
  const response = {
    content: [],
    ...(result.isError === true ? { isError: true } : {}),
  };
  function candidate(data, paths) {
    response.content = data.map((value) => ({
      type: "text",
      text: typeof value === "string" ? value : JSON.stringify(value),
    }));
    if (
      response.content.reduce(
        (length, block) => length + block.text.length,
        0,
      ) > limit
    )
      return false;
    response.content.push({
      type: "text",
      text: `[Output trimmed · ${[...paths].join(", ") || "$"}. Narrow the query for more detail.]`,
    });
    return bytes(response) <= limit;
  }
  const firstStage =
    values.length === 1 &&
    typeof values[0] === "string" &&
    values[0].length > limit
      ? 2
      : 0;
  for (let stage = firstStage; stage < 4; stage++) {
    const report = {
      work: large ? 512 : 3072,
      paths: new Set(),
      items: limit <= 4096 ? 8 : 16,
      textLimit: Math.min(2400, Math.floor(limit / 3)),
      mark(path) {
        if (this.paths.size < 4) this.paths.add(path.slice(0, 100));
      },
    };
    if (
      candidate(
        values.map((value) => shorten(value, stage, report)),
        report.paths,
      )
    )
      return response;
  }
  if (candidate(values.slice(0, 2).map(shape), ["$"])) return response;
  candidate([], ["$"]);
  return response;
}
