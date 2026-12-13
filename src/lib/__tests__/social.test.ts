import { describe, expect, it } from "vitest";
import { instagramLink } from "../social";

describe("instagramLink", () => {
  it("builds a profile URL from a plain handle", () => {
    expect(instagramLink("veloxprint")).toEqual({ url: "https://instagram.com/veloxprint", label: "@veloxprint" });
  });

  it("strips leading @ and whitespace", () => {
    expect(instagramLink("  @velox.print_shop  ")).toEqual({
      url: "https://instagram.com/velox.print_shop", label: "@velox.print_shop",
    });
  });

  it("prefers an explicit https URL", () => {
    expect(instagramLink("veloxprint", "https://instagram.com/other")).toEqual({
      url: "https://instagram.com/other", label: "@veloxprint",
    });
  });

  it("hides the link when nothing is configured", () => {
    expect(instagramLink().url).toBeNull();
    expect(instagramLink("", "  ").url).toBeNull();
  });

  it("rejects junk that isn't a handle or URL", () => {
    expect(instagramLink("not a handle!").url).toBeNull();
    expect(instagramLink(null, "instagram.com/shop").url).toBeNull();
  });
});
