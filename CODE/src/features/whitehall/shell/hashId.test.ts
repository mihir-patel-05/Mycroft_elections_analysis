import { expect, it } from "vitest";
import { hashId } from "./hashId";

it("reads the element a hash names, and survives a malformed one", () => {
  expect(hashId("#polls")).toBe("polls");
  expect(hashId("#a%20b")).toBe("a b");
  for (const hash of ["", "#", "#%", "#%E0%A4%A"]) expect(hashId(hash), hash).toBeNull();
});
