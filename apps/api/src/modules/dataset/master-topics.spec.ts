import {
  AUTOMATIC_FOCUS_KEYWORDS,
  DAILY_PRIORITY_KEYWORDS,
  deterministicExpansions,
  MASTER_TOPICS,
} from "./master-topics";

describe("dataset master topics", () => {
  it("runs current operational keywords before the remaining daily corpus", () => {
    expect(AUTOMATIC_FOCUS_KEYWORDS).toEqual(["bahlil", "tni", "prabowo subianto"]);
  });

  it("keeps the configured daily priority keywords in order", () => {
    expect(DAILY_PRIORITY_KEYWORDS.map((item) => item.keyword)).toEqual([
      "Bahlil",
      "Prabowo Subianto",
      "Prabowo",
      "Presiden Prabowo",
      "Tukin",
      "ASN",
      "TNI",
      "Polri",
      "Kemhan",
      "Korupsi",
      "KPK",
      "Pangan",
      "Beras",
      "Gula",
      "Tebu",
      "Inflasi",
      "PHK",
      "Investasi",
      "Hilirisasi",
      "Papua",
      "Makan Bergizi Gratis",
      "Efisiensi Anggaran",
    ]);
  });

  it("registers PHK and Papua as master topics", () => {
    expect(MASTER_TOPICS.some((topic) => topic.name === "PHK")).toBe(true);
    expect(MASTER_TOPICS.some((topic) => topic.name === "Papua")).toBe(true);
  });

  it("creates deterministic policy derivatives for priority topics", () => {
    expect(deterministicExpansions("Prabowo")).toContain("Presiden Prabowo");
    expect(deterministicExpansions("MBG")).toContain("Makan Bergizi Gratis");
    expect(deterministicExpansions("Tukin")).toContain("tunjangan kinerja");
    expect(deterministicExpansions("Siber")).toContain("Bjorka");
  });
});
