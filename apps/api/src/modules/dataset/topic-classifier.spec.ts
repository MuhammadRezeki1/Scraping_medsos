import { fallbackMasterTopicName, matchMasterTopic } from "./topic-classifier";

describe("matchMasterTopic", () => {
  const topics = [
    { id: "politik", name: "MBG", category: "Politik", priority: 5, trending: true },
    { id: "sosial", name: "Tukin", category: "Sosial", priority: 5, trending: true },
    { id: "hankam", name: "TNI", category: "Hankam", priority: 5, trending: true },
    { id: "siber", name: "Siber", category: "Hankam", priority: 3 },
  ];

  it("maps an expanded policy phrase to its master topic", () => {
    expect(
      matchMasterTopic("Evaluasi program Makan Bergizi Gratis di sekolah", topics)?.topic.id,
    ).toBe("politik");
  });

  it("prefers the more specific phrase in a mixed issue caption", () => {
    expect(matchMasterTopic("Pemerintah membahas tukin TNI terbaru", topics)?.topic.id).toBe(
      "sosial",
    );
  });

  it("leaves unrelated captions unmapped", () => {
    expect(matchMasterTopic("Jadwal pertandingan sepak bola malam ini", topics)).toBeNull();
  });

  it("maps Bjorka to the Siber master topic", () => {
    expect(matchMasterTopic("Bjorka", topics)?.topic.id).toBe("siber");
  });

  it("uses contextual fallbacks instead of an arbitrary priority topic", () => {
    expect(fallbackMasterTopicName("Bjorka membocorkan data")).toBe("Siber");
    expect(fallbackMasterTopicName("Gangguan Pertamina")).toBe("Energi");
    expect(fallbackMasterTopicName("Lembah Anai longsor")).toBe("Lingkungan");
    expect(fallbackMasterTopicName("topik baru tanpa taksonomi")).toBe("Sosial");
  });
});
