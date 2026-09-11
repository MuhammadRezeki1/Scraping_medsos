import { databaseUrlWithPoolSettings } from "./database-url";

describe("databaseUrlWithPoolSettings", () => {
  it("applies explicit API pool settings without dropping existing query parameters", () => {
    expect(
      databaseUrlWithPoolSettings(
        "postgresql://sios:secret@postgres:5432/sios?schema=public&connection_limit=9",
        "15",
        "30",
      ),
    ).toBe(
      "postgresql://sios:secret@postgres:5432/sios?schema=public&connection_limit=15&pool_timeout=30",
    );
  });

  it("leaves the datasource unchanged when settings are absent or invalid", () => {
    const url = "postgresql://sios:secret@postgres:5432/sios?schema=public&connection_limit=9";
    expect(databaseUrlWithPoolSettings(url, undefined, undefined)).toBe(url);
    expect(databaseUrlWithPoolSettings(url, "0", "invalid")).toBe(url);
  });
});
