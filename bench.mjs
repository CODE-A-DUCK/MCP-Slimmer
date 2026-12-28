import { limitOutput } from "./src/compress.js";
import { bytes } from "./core.js";

const row = {
  title: "Deployment",
  status: "ready",
  style: "x".repeat(360),
  notes: "description ".repeat(30),
};
const nested = Array.from({ length: 36 }).reduce(
  (value, _, index) => ({ level: index, nested: value }),
  row,
);
const fixtures = {
  "Nested dashboard": {
    structuredContent: {
      sections: Array(40).fill({ nested, widgets: Array(16).fill(row) }),
    },
  },
  "Large list": { structuredContent: { rows: Array(1000).fill(row) } },
  "Embedded JSON": {
    content: [{ type: "text", text: JSON.stringify(Array(650).fill(row)) }],
  },
  "Unicode error log": {
    isError: true,
    content: [{ type: "text", text: "WARN request failed {}\n".repeat(18000) }],
  },
  "Wide dictionary": {
    structuredContent: Object.fromEntries(
      Array.from({ length: 4000 }, (_, i) => [
        "field_" + i,
        row.notes.slice(0, 90),
      ]),
    ),
  },
};

for (const [name, input] of Object.entries(fixtures)) {
  const runs = [];
  let output;
  for (let i = 0; i < 30; i++) {
    const start = performance.now();
    output = limitOutput(input, 4096);
    runs.push(performance.now() - start);
  }
  runs.sort((a, b) => a - b);
  console.log(
    name,
    bytes(input),
    "B",
    "->",
    bytes(output),
    "B",
    "p95",
    runs[Math.ceil(runs.length * 0.95) - 1].toFixed(2),
    "ms",
  );
}
