import {
  matchesSchedulerQuery,
  schedulerExpandedQueries,
  schedulerQueryDiscoveryTerms,
  schedulerRequiredTermGroups,
} from "./scheduler-query";

describe("scheduler query semantics", () => {
  it("treats natural multiword input as required concepts without a literal AND", () => {
    expect(schedulerRequiredTermGroups("demonstrasi jakarta", "all_terms")).toEqual([
      ["demonstrasi", "demo"],
      ["jakarta"],
    ]);
    expect(schedulerExpandedQueries("demonstrasi jakarta", "all_terms")).toEqual(["demo jakarta"]);
  });

  it("matches separated words and compact hashtags for every required concept", () => {
    expect(
      matchesSchedulerQuery(
        "Demonstrasi berlangsung di Jakarta",
        "demonstrasi jakarta",
        "all_terms",
      ),
    ).toBe(true);
    expect(
      matchesSchedulerQuery("Aksi #demojakarta hari ini", "demonstrasi jakarta", "all_terms"),
    ).toBe(true);
    expect(matchesSchedulerQuery("Dukungan #prabowombg", "prabowo mbg", "all_terms")).toBe(true);
    expect(
      matchesSchedulerQuery(
        "Demonstrasi berlangsung di Bandung",
        "demonstrasi jakarta",
        "all_terms",
      ),
    ).toBe(false);
  });

  it("includes alias and compact forms in Dataset Center discovery", () => {
    expect(schedulerQueryDiscoveryTerms("demonstrasi jakarta", "all_terms")).toEqual(
      expect.arrayContaining(["demonstrasi", "demo", "demojakarta", "demonstrasijakarta"]),
    );
  });
});
