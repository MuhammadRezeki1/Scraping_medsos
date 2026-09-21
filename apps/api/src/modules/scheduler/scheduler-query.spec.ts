import {
  matchesSchedulerQuery,
  schedulerExpandedQueries,
  schedulerQueryDiscoveryTerms,
  schedulerRequiredTermGroups,
} from "./scheduler-query";

describe("scheduler query semantics", () => {
  it("matches the requested Dataset Queue examples for Single, AND, and Separate", () => {
    expect(matchesSchedulerQuery("Presiden Prabowo menghadiri rapat", "Prabowo", "single")).toBe(
      true,
    );
    expect(
      matchesSchedulerQuery("Prabowo bertemu Gibran di Jakarta", "Prabowo Gibran", "all_terms"),
    ).toBe(true);
    expect(matchesSchedulerQuery("Pidato Prabowo terbaru", "Prabowo Gibran", "all_terms")).toBe(
      false,
    );

    const separated = ["Jokowi", "Prabowo"];
    expect(
      separated.filter((query) =>
        matchesSchedulerQuery("Jokowi berdiskusi dengan relawan", query, "separate"),
      ),
    ).toEqual(["Jokowi"]);
    expect(
      separated.filter((query) =>
        matchesSchedulerQuery("Prabowo memberikan arahan", query, "separate"),
      ),
    ).toEqual(["Prabowo"]);
  });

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

  it("treats MBG wording and Prabowo naming variants as the same required concepts", () => {
    expect(schedulerRequiredTermGroups("Prabowo MBG", "all_terms")).toEqual([
      ["prabowo", "presiden prabowo", "prabowo subianto"],
      ["mbg", "makan bergizi gratis"],
    ]);
    expect(
      matchesSchedulerQuery(
        "Presiden Prabowo membahas program Makan Bergizi Gratis",
        "Prabowo MBG",
        "all_terms",
      ),
    ).toBe(true);
  });

  it("validates Haji Isam aliases as one required entity concept", () => {
    expect(schedulerRequiredTermGroups("Haji Isam", "separate")).toEqual([
      ["haji isam", "andi syamsuddin arsyad"],
    ]);
    expect(
      matchesSchedulerQuery(
        "Andi Syamsuddin Arsyad melalui Jhonlin menandatangani transaksi",
        "Haji Isam",
        "separate",
      ),
    ).toBe(true);
    expect(matchesSchedulerQuery("Jhonlin menandatangani transaksi", "Haji Isam", "separate")).toBe(
      false,
    );
  });

  it("keeps both issue and location mandatory for Karhutla Riau", () => {
    expect(schedulerRequiredTermGroups("karhutla riau", "separate")).toEqual([
      ["karhutla", "kebakaran hutan dan lahan", "kebakaran hutan", "kebakaran lahan", "titik api"],
      ["riau", "pekanbaru", "dumai", "bengkalis", "kampar", "pelalawan", "siak", "rokan hilir"],
    ]);
    expect(
      matchesSchedulerQuery(
        "Titik api di Kabupaten Pelalawan terus dipadamkan",
        "karhutla riau",
        "separate",
      ),
    ).toBe(true);
    expect(
      matchesSchedulerQuery("Karhutla meluas di Kalimantan", "karhutla riau", "separate"),
    ).toBe(false);
    expect(matchesSchedulerQuery("Cuaca Riau cerah", "karhutla riau", "separate")).toBe(false);
  });

  it("treats the expanded KKB wording as the same required concept", () => {
    const query = "KKB Papua";
    expect(schedulerRequiredTermGroups(query, "all_terms")).toEqual([
      ["kkb", "kelompok kriminal bersenjata", "kelompok separatis bersenjata"],
      ["papua", "nduga", "yahukimo", "puncak"],
    ]);
    expect(
      matchesSchedulerQuery(
        "Kelompok kriminal bersenjata kembali beraksi di Papua Pegunungan",
        query,
        "all_terms",
      ),
    ).toBe(true);
    expect(
      matchesSchedulerQuery("Kelompok separatis bersenjata di wilayah Papua", query, "all_terms"),
    ).toBe(true);
    expect(matchesSchedulerQuery("Peristiwa keamanan di Papua", query, "all_terms")).toBe(false);
  });

  it("keeps flood and Demak mandatory while accepting curated subregions", () => {
    const query = "BANJIR DEMAK";
    expect(schedulerRequiredTermGroups(query, "all_terms")).toEqual([
      ["banjir", "banjir rob"],
      ["demak", "sayung", "karanganyar", "mranggen"],
    ]);
    expect(matchesSchedulerQuery("Banjir meluas di Kecamatan Sayung", query, "all_terms")).toBe(
      true,
    );
    expect(matchesSchedulerQuery("Banjir meluas di Semarang", query, "all_terms")).toBe(false);
    expect(matchesSchedulerQuery("Cuaca Demak cerah", query, "all_terms")).toBe(false);
  });

  it("keeps RUU mandatory while accepting validated perampas root variations", () => {
    const query = "ruu AND perampasan AND aset";
    expect(schedulerRequiredTermGroups(query, "all_terms")).toEqual([
      ["ruu"],
      ["perampasan aset", "perampasan", "perampas", "merampas", "dirampas", "rampas aset"],
    ]);
    expect(matchesSchedulerQuery("Draf RUU Perampas kembali dibahas", query, "all_terms")).toBe(
      true,
    );
    expect(matchesSchedulerQuery("Aset koruptor akan dirampas lewat RUU", query, "all_terms")).toBe(
      true,
    );
    expect(matchesSchedulerQuery("Dukungan untuk #ruuperampasanaset", query, "all_terms")).toBe(
      true,
    );
    expect(matchesSchedulerQuery("Perampasan aset negara", query, "all_terms")).toBe(false);
    expect(matchesSchedulerQuery("Rapat RUU kesehatan", query, "all_terms")).toBe(false);
  });
});
