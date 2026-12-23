/**
 * Checks a downloaded source archive against the SHA-256 recorded in source-hashes.json, before anything opens it.
 * The first run records the hash, so commit the file with the output. A different hash later stops the script: check
 * why the source changed, then delete its line and run again.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const RECORD = new URL("./source-hashes.json", import.meta.url);

export function checkSource(url, bytes, record = RECORD) {
  const known = existsSync(record) ? JSON.parse(readFileSync(record, "utf8")) : {};
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (known[url] && known[url] !== hash) throw new Error(`${url} has changed: expected SHA-256 ${known[url]}, got ${hash}`);
  if (known[url]) return;
  writeFileSync(record, `${JSON.stringify({ ...known, [url]: hash }, null, 2)}\n`);
  console.log(`Recorded the SHA-256 of ${url}: ${hash}`);
}
