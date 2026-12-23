import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { webLink } from "@/lib/webLink";
import { WebLink } from "./WebLink";

describe("links from the API", () => {
  it("open web addresses in a new tab", () => {
    expect(renderToStaticMarkup(<WebLink className="lnk" href="https://www.fec.gov/x" aria-label="FEC">Filing</WebLink>))
      .toBe('<a class="lnk" aria-label="FEC" href="https://www.fec.gov/x" target="_blank" rel="noopener noreferrer">Filing</a>');
  });
  it("show anything else as plain text", () => {
    for (const href of ["javascript:alert(1)", " javascript:alert(1)", "data:text/html,x", "//evil.example", "/local", "", null, undefined]) {
      expect(webLink(href), String(href)).toBeNull();
      expect(renderToStaticMarkup(<WebLink className="lnk" href={href}>Filing</WebLink>), String(href)).toBe('<span class="lnk">Filing</span>');
    }
  });
});
