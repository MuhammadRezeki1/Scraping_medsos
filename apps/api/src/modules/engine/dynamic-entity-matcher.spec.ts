import { buildDynamicEntityProfile, scoreDynamicEntityCandidate } from "./dynamic-entity-matcher";

describe("dynamic entity matcher", () => {
  it("keeps a whitespace-separated person name as one dynamic entity", () => {
    const profile = buildDynamicEntityProfile("Luhut Binsar Panjaitan");

    expect(profile).toMatchObject({
      primaryPhrase: "luhut binsar panjaitan",
      tokens: ["luhut", "binsar", "panjaitan"],
      entityType: "person",
    });
    expect(profile?.aliases).toEqual(
      expect.arrayContaining(["lbp", "pak luhut", "menko luhut", "luhut binsar"]),
    );
  });

  it("classifies organization and program phrases without a named-entity allowlist", () => {
    expect(buildDynamicEntityProfile("Danantara Indonesia")?.entityType).toBe("organization");
    expect(buildDynamicEntityProfile("Makan Bergizi Gratis")?.entityType).toBe("program");
  });

  it("accepts exact, near, and alias matches while rejecting unrelated single-token noise", () => {
    const profile = buildDynamicEntityProfile("Luhut Binsar Panjaitan")!;

    expect(
      scoreDynamicEntityCandidate("Luhut Binsar Panjaitan menghadiri rapat", profile).accepted,
    ).toBe(true);
    expect(
      scoreDynamicEntityCandidate("Luhut hari ini bertemu Binsar dalam rapat", profile).accepted,
    ).toBe(true);
    expect(scoreDynamicEntityCandidate("Pak Luhut membuka rapat kabinet", profile).accepted).toBe(
      true,
    );
    expect(scoreDynamicEntityCandidate("Panjaitan Wedding", profile).accepted).toBe(false);
    expect(scoreDynamicEntityCandidate("Luhut", profile).accepted).toBe(false);
  });

  it("allows a single-token candidate only with a strong upstream semantic signal", () => {
    const profile = buildDynamicEntityProfile("Luhut Binsar Panjaitan")!;
    const score = scoreDynamicEntityCandidate("Luhut membahas kebijakan", profile, 20, 92);

    expect(score.accepted).toBe(true);
    expect(score.matchType).toBe("semantic_context");
  });
});
