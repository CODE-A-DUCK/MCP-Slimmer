import assert from "node:assert/strict";
import { bytes, slim } from "./core.js";
import { limitOutput, project } from "./src/output.js";

const LLMS_URL = "";
const LLMS_KEY = "";

const cases = Array.from({ length: 15 }, (_, i) => {
  const target = 10 + (i % 6);
  const answer = "answer-" + String(i + 1).padStart(2, "0") + "-verified";
  const records = Array.from({ length: 24 }, (_, row) => ({
    id: "record-" + String(row + 1).padStart(2, "0"),
    answer: row === target ? answer : "decoy-" + (i + 1) + "-" + (row + 1),
    noise: "deterministic fixture noise. ".repeat(30),
  }));
  const id = records[target].id;
  return {
    id,
    answer,
    question: "Return the answer for record " + id + " exactly.",
    result: { structuredContent: { records } },
  };
});

const tool = {
  name: "find_record",
  description: Array(24)
    .fill(
      "Search the record collection and return matching records with their identifiers and answer fields.",
    )
    .join(" "),
  inputSchema: {
    type: "object",
    properties: {
      id: { type: "string", description: "Identifier of the target record." },
    },
    required: ["id"],
    examples: [{ id: "record-12" }],
  },
  examples: [{ id: "record-12" }],
};
const compactTool = slim([tool], [tool.name], "Compact")[0];
const paths = ["records.id", "records.answer"];
const wireBytes = (result, id) => bytes({ jsonrpc: "2.0", id, result });

const measured = cases.map((item, i) => {
  const directBytes = wireBytes(item.result, i + 1);
  const balanced = limitOutput(item.result, 16 * 1024, directBytes);
  const strict = limitOutput(item.result, 4 * 1024, directBytes);
  const projected = project(item.result, paths);
  const keeps = (result) => JSON.stringify(result).includes(item.answer);
  assert.ok(directBytes > 16 * 1024, item.id + ": fixture is too small");
  assert.ok(
    wireBytes(balanced, i + 1) < directBytes,
    item.id + ": output did not shrink",
  );
  assert.ok(
    keeps(item.result) && keeps(balanced) && keeps(projected),
    item.id + ": answer was lost",
  );
  return {
    ...item,
    balanced,
    directBytes,
    balancedBytes: wireBytes(balanced, i + 1),
    projectedBytes: wireBytes(projected, i + 1),
    strictKeepsAnswer: keeps(strict),
  };
});

const total = (key) => measured.reduce((sum, item) => sum + item[key], 0);
const strictKept = measured.filter((item) => item.strictKeepsAnswer).length;
console.log(
  "Deterministic fixture eval · " + measured.length + " cases · no model",
);
console.log(
  "JSON-RPC payload bytes: " +
    total("directBytes") +
    " → " +
    total("balancedBytes") +
    " (balanced)",
);
console.log(
  "Selected-field payload bytes: " +
    total("projectedBytes") +
    " · answer anchors retained " +
    measured.length +
    "/" +
    measured.length,
);
console.log(
  "Strict answer anchors retained: " + strictKept + "/" + measured.length,
);
console.log(
  "Tool schema bytes: " +
    bytes([tool]) +
    " → " +
    bytes([compactTool]) +
    " (Compact)",
);
console.log("Model token usage: not run");

if (process.argv.includes("--models")) {
  assert.ok(
    LLMS_URL && LLMS_KEY,
    "Fill LLMS_URL and LLMS_KEY at the top of eval.mjs.",
  );
  const modelArg = process.argv.find((arg) => arg.startsWith("--model="));
  assert.ok(modelArg, "Pass --model=<id>; model discovery is disabled.");
  const models = [
    ...new Set(
      modelArg
        .slice(8)
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ];
  const apiFormat =
    process.argv.find((arg) => arg.startsWith("--api="))?.slice(6) ||
    "anthropic";
  const formats = {
    anthropic: {
      path: "/messages",
      headers: { "x-api-key": LLMS_KEY, "anthropic-version": "2023-06-01" },
      body: (model, prompt) => ({
        model,
        max_tokens: 64,
        temperature: 0,
        messages: [{ role: "user", content: prompt }],
      }),
      tokens: (body) => body.usage?.input_tokens,
      text: (body) =>
        (body.content || [])
          .filter((part) => part.type === "text")
          .map((part) => part.text || "")
          .join(""),
    },
    openai: {
      path: "/chat/completions",
      headers: { Authorization: "Bearer " + LLMS_KEY },
      body: (model, prompt) => ({
        model,
        max_tokens: 64,
        temperature: 0,
        messages: [{ role: "user", content: prompt }],
      }),
      tokens: (body) => body.usage?.prompt_tokens,
      text: (body) => {
        const content = body.choices?.[0]?.message?.content;
        return typeof content === "string"
          ? content
          : (content || []).map((part) => part.text || "").join("");
      },
    },
    responses: {
      path: "/responses",
      headers: { Authorization: "Bearer " + LLMS_KEY },
      body: (model, prompt) => ({
        model,
        max_output_tokens: 64,
        temperature: 0,
        input: prompt,
      }),
      tokens: (body) => body.usage?.input_tokens,
      text: (body) =>
        body.output_text ||
        (body.output || [])
          .flatMap((step) => step.content || [])
          .filter((part) => part.type === "output_text")
          .map((part) => part.text || "")
          .join(""),
    },
  }[apiFormat];
  assert.ok(formats, "Use --api=anthropic, --api=openai, or --api=responses.");
  const baseUrl = LLMS_URL.replace(/\/$/, "");
  const headers = { "Content-Type": "application/json", ...formats.headers };

  async function ask(model, item, result, selectedTool) {
    const prompt = [
      "You are running a deterministic information-extraction evaluation.",
      item.question,
      "MCP tool definition JSON: " + JSON.stringify(selectedTool),
      "MCP tool result JSON: " + JSON.stringify(result),
      "Return only the answer value, with no explanation.",
    ].join("\n\n");
    const response = await fetch(baseUrl + formats.path, {
      method: "POST",
      headers,
      body: JSON.stringify(formats.body(model, prompt)),
      signal: AbortSignal.timeout(90_000),
    });
    const raw = await response.text();
    let body = {};
    try {
      body = JSON.parse(raw);
    } catch {}
    if (!response.ok) {
      const message =
        body.error?.message || body.message || raw || "request failed";
      throw new Error(
        "HTTP " +
          response.status +
          ": " +
          String(message).replaceAll(LLMS_KEY, "[redacted]").slice(0, 400),
      );
    }
    const inputTokens = formats.tokens(body);
    assert.ok(
      Number.isInteger(inputTokens),
      model + ": missing exact input-token usage",
    );
    return {
      inputTokens,
      correct: formats.text(body).trim().includes(item.answer),
    };
  }

  for (const model of models) {
    let directTokens = 0;
    let balancedTokens = 0;
    let directCorrect = 0;
    let balancedCorrect = 0;
    try {
      for (const item of measured) {
        const direct = await ask(model, item, item.result, tool);
        const balanced = await ask(model, item, item.balanced, compactTool);
        directTokens += direct.inputTokens;
        balancedTokens += balanced.inputTokens;
        directCorrect += Number(direct.correct);
        balancedCorrect += Number(balanced.correct);
      }
      console.log(
        model +
          ": input_tokens " +
          directTokens +
          " → " +
          balancedTokens +
          "; exact answers " +
          directCorrect +
          "/15 → " +
          balancedCorrect +
          "/15",
      );
    } catch (error) {
      console.log(
        model + ": incomplete; " + String(error.message).slice(0, 400),
      );
    }
  }
  console.log(apiFormat + " format; provider usage only, no token estimates.");
}
