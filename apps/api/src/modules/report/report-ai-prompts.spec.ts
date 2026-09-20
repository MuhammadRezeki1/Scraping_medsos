import {
  DEEP_ANALYSIS_PROMPT_VERSION,
  DEEP_ANALYSIS_SYSTEM_PROMPT,
  EXECUTIVE_OSINT_REPORT_PROMPT_VERSION,
  EXECUTIVE_OSINT_REPORT_SYSTEM_PROMPT,
  WHATSAPP_EXECUTIVE_BRIEF_PROMPT_VERSION,
  WHATSAPP_EXECUTIVE_BRIEF_SYSTEM_PROMPT,
} from "./report-ai-prompts";

describe("O.M.E.G.A. report prompt templates", () => {
  it("requires grounded, non-generic deep analysis without percentages or confidence", () => {
    expect(DEEP_ANALYSIS_PROMPT_VERSION).toBe("omega-deep-analysis-v4");
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain("Temuan â†’ Bukti â†’ Makna â†’ Tindakan/pantau");
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain("dilarang menyebut JSON");
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain(
      "Komentar yang belum diklasifikasikan tidak boleh dianggap netral",
    );
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain("Jangan memakai persentase");
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain("Jangan memakai confidence");
  });

  it("locks the PDF content contract to evidence-first executive analysis", () => {
    expect(EXECUTIVE_OSINT_REPORT_PROMPT_VERSION).toBe("omega-executive-osint-v2");
    expect(EXECUTIVE_OSINT_REPORT_SYSTEM_PROMPT).toContain("PDF existing adalah template terkunci");
    expect(EXECUTIVE_OSINT_REPORT_SYSTEM_PROMPT).toContain("SOURCE OF TRUTH");
    expect(EXECUTIVE_OSINT_REPORT_SYSTEM_PROMPT).toContain("PUBLIC OPINION SAFETY");
    expect(EXECUTIVE_OSINT_REPORT_SYSTEM_PROMPT).toContain("BOTTOM LINE:");
    expect(EXECUTIVE_OSINT_REPORT_SYSTEM_PROMPT).toContain("Jawab hanya JSON valid");
  });

  it("defines the complete dynamic WhatsApp decision brief", () => {
    expect(WHATSAPP_EXECUTIVE_BRIEF_PROMPT_VERSION).toBe("omega-whatsapp-brief-v2");
    for (const section of [
      "EXECUTIVE INTELLIGENCE BRIEF",
      "SITUASI",
      "PENILAIAN UTAMA",
      "RESPONS PUBLIK",
      "RISIKO UTAMA",
      "ARAH TINDAKAN",
      "BOTTOM LINE",
      "Laporan lengkap:",
    ]) {
      expect(WHATSAPP_EXECUTIVE_BRIEF_SYSTEM_PROMPT).toContain(section);
    }
    expect(WHATSAPP_EXECUTIVE_BRIEF_SYSTEM_PROMPT).toContain(
      "Jangan hardcode jenis risiko, narasi, aktor, sentimen, rekomendasi, atau kesimpulan",
    );
  });
});
