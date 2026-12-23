import { describe, expect, it } from "vitest";
import { looksLikeAddress, mayBeAddress } from "./addressText";

describe("text that may be an address", () => {
  it("is kept out of the candidate search from its first number", () => {
    for (const text of ["500", "500 Con", "500 Congress Ave Austin", "78701", "78701-1234", "Apt 5, Main Street"]) expect(mayBeAddress(text), text).toBe(true);
  });
  it("is not a name or a district", () => {
    for (const text of ["Smith", "Van Hollen", "O'Rourke", "MI-7", "TX 22"]) expect(mayBeAddress(text), text).toBe(false);
  });
  it("offers the paid lookup only for a whole ZIP or address", () => {
    expect(looksLikeAddress("500 Con")).toBe(false);
    expect(looksLikeAddress("78701")).toBe(true);
  });
});
