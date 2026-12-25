import { describe, expect, it } from "vitest";
import { safeHttpUrl } from "./safe-url";

describe("safeHttpUrl", () => {
  it("accepts http and https only", () => {
    expect(safeHttpUrl("https://github.com/acme/api/pull/1")).toBe("https://github.com/acme/api/pull/1");
    expect(safeHttpUrl("http://example.com/x")).toBe("http://example.com/x");
  });

  it("rejects other schemes, relative paths, garbage and empty values", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,hi", "ftp://x.y/z", "/relative/path", "not a url", "", null, undefined]) {
      expect(safeHttpUrl(bad)).toBeNull();
    }
  });
});
