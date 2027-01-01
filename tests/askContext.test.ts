// The ask worker (proxy/) answers only from its own copy of the site's facts.
// This fails the deploy when that copy is stale; refresh it with `npm run ask:context`
// and redeploy the worker (cd proxy && npx wrangler deploy).
import { describe, expect, it, vi } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";

vi.mock("@/terminal/commands", async () => {
  // the command list only; the demos need a browser
  const src = readFileSync("client/src/terminal/commands.ts", "utf8");
  const m = src.match(/export const COMMANDS = (\[[\s\S]*?\]);/);
  return { COMMANDS: JSON.parse(m![1].replace(/'/g, '"').replace(/,\s*\]/, "]")) };
});

describe("ask worker context", () => {
  it("matches the site's facts", async () => {
    const { askContext } = await import("@/terminal/ask");
    const want = JSON.stringify(askContext(), null, 1) + "\n";
    const file = "proxy/ask-context.json";
    if (process.env.UPDATE_ASK_CONTEXT) writeFileSync(file, want);
    expect(readFileSync(file, "utf8")).toBe(want);
  });
});
