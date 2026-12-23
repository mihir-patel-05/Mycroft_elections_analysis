import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it("no stylesheet of ours depends on another site's", () => {
  const sheets = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".css"));
  expect(sheets.length).toBeGreaterThan(5);
  for (const name of sheets) expect(readFileSync(join("src", name), "utf8"), name).not.toMatch(/@import\s+(url\()?\s*['"]?(https?:)?\/\//);
});
