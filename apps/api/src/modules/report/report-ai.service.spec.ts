import { ReportAiService } from "./report-ai.service";

describe("ReportAiService", () => {
  const originalKey = process.env.AI_API_KEY;
  const originalModel = process.env.AI_MODEL;
  const originalRetryDelay = process.env.AI_RETRY_DELAY_MS;

  afterEach(() => {
    process.env.AI_API_KEY = originalKey;
    process.env.AI_MODEL = originalModel;
    process.env.AI_RETRY_DELAY_MS = originalRetryDelay;
    jest.restoreAllMocks();
  });

  it("keeps the provider key server-side and parses structured analysis", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Ringkasan",
                  issues: ["Isu A"],
                  findings: ["Temuan A"],
                  sentiment: "netral",
                  recommendations: ["Pantau"],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await new ReportAiService().summarize({
      context: "Analisis kebijakan",
      sourceText: "caption=contoh",
      sourceCount: 1,
    });

    expect(result.summary).toBe("Ringkasan");
    expect(result.issues).toEqual(["Isu A"]);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/chat/completions"),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer test-key",
        }),
      }),
    );
  });

  it("normalizes provider arrays used for scalar report fields", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: ["Paragraf pertama", "Paragraf kedua"],
                    sourceOverview: "News dan media sosial terwakili.",
                    issues: ["Isu A"],
                    findings: ["Temuan A"],
                    sentiment: ["campuran"],
                    recommendations: ["Pantau"],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    executiveSummary: ["Situasi utama", "Implikasi pimpinan"],
                    situationOverview: ["Situasi terkini"],
                    impactAssessment: "Dampak strategis",
                    outlook: "Perlu dipantau",
                    priorityActions: "Validasi lapangan",
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    const service = new ReportAiService();

    const analysis = await service.summarize({
      context: "Analisis kebijakan",
      sourceText: "caption=contoh",
      sourceCount: 1,
    });
    const intelligence = await service.generateIntelligence({
      context: "Analisis kebijakan",
      sourceText: "caption=contoh",
      sourceCount: 1,
    });

    expect(analysis.summary).toBe("Paragraf pertama\n\nParagraf kedua");
    expect(analysis.sourceOverview).toEqual(["News dan media sosial terwakili."]);
    expect(analysis.sentiment).toBe("campuran");
    expect(intelligence.executiveSummary).toBe("Situasi utama\n\nImplikasi pimpinan");
    expect(intelligence.situationOverview).toBe("Situasi terkini");
    expect(intelligence.priorityActions).toEqual(["Validasi lapangan"]);
  });

  it("returns a local fallback when the API key is not configured", async () => {
    delete process.env.AI_API_KEY;
    const result = await new ReportAiService().summarize({
      context: "Analisis kebijakan",
      sourceText: "caption=contoh",
      sourceCount: 1,
    });

    expect(result.degraded).toBe(true);
    expect(result.model).toBe("local-extractive-fallback");
    expect(result.providerWarning).toContain("AI_API_KEY belum dikonfigurasi");
  });

  it("does not leak source envelopes or raw comment JSON into the local fallback", async () => {
    delete process.env.AI_API_KEY;
    const result = await new ReportAiService().summarize({
      context: "Issue: tukin TNI",
      sourceText: [
        "[SOCIAL_POST platform=twitter | source=kompascom | url=https://x.com/kompascom/1]",
        "text=Pemerintah membahas tunjangan kinerja prajurit TNI.",
        "[SOCIAL_COMMENT platform=twitter | author=warga | likes=4 | sourceUrl=https://x.com/kompascom/1 | text=Kebijakan ini perlu diawasi.]",
      ].join("\n"),
      sourceCount: 1,
    });
    const display = JSON.stringify(result);

    expect(result.summary).toContain("tunjangan");
    expect(display).not.toContain("SOCIAL_COMMENT");
    expect(display).not.toContain('{"id"');
    expect(display).not.toContain("sourceUrl=");
  });

  it("derives issues and comments from database source envelopes in local fallback", async () => {
    delete process.env.AI_API_KEY;
    const result = await new ReportAiService().summarize({
      context: "Analisa otomatis dari pantauan issue harian untuk TNI.",
      sourceText: [
        "SOURCE 1 [INSTAGRAM]",
        "Author: detikcom",
        "URL: https://www.instagram.com/p/Example123/",
        "Content: Pemerintah membahas tunjangan kinerja TNI.",
        "SOCIAL_COMMENT @warga: Tukin TNI perlu diperhatikan.",
      ].join("\n"),
      sourceCount: 1,
    });

    expect(result.issues).toContain("TNI");
    expect(result.sourceOverview.join(" ")).toContain("INSTAGRAM");
    expect(result.controversialCommentInsights.join(" ")).toContain(
      "Tukin TNI perlu diperhatikan",
    );
  });

  it("retries a transient provider failure and returns the analysis", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    process.env.AI_RETRY_DELAY_MS = "0";
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(new Response("temporary failure", { status: 500 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: "Berhasil setelah retry",
                    issues: [],
                    findings: [],
                    sentiment: "netral",
                    recommendations: [],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    const result = await new ReportAiService().summarize({
      context: "Analisis kebijakan",
      sourceText: "caption=contoh",
      sourceCount: 1,
    });

    expect(result.summary).toBe("Berhasil setelah retry");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns a structured local fallback without retrying provider code 441", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "441",
            message: "Detected high-frequency non-compliant requests",
          },
        }),
        { status: 500 },
      ),
    );

    const result = await new ReportAiService().summarize({
      context: "Analisis tren politik",
      sourceText: "[instagram | politik] | author=akun | caption=dukungan kebijakan yang baik",
      sourceCount: 1,
    });

    expect(result.degraded).toBe(true);
    expect(result.model).toBe("local-extractive-fallback");
    expect(result.summary).toContain("Analisis sementara");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns a fallback instead of HTTP 500 for an unexpected provider exception", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    process.env.AI_RETRY_DELAY_MS = "0";
    jest.spyOn(global, "fetch").mockRejectedValue(new TypeError("provider socket closed"));

    const result = await new ReportAiService().summarize({
      context: "Analisis tren politik",
      sourceText: "[twitter | politik] | author=akun | caption=narasi kebijakan publik",
      sourceCount: 1,
    });

    expect(result.degraded).toBe(true);
    expect(result.model).toBe("local-extractive-fallback");
    expect(result.providerWarning).toContain("provider socket closed");
    expect(result.summary).toContain("Analisis sementara");
  });

  it("returns a fallback when the provider response is empty", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ choices: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const result = await new ReportAiService().generateIntelligence({
      context: "Brief eksekutif",
      sourceText: "[news | kebijakan] | title=Kebijakan terbaru",
      sourceCount: 1,
    });

    expect(result.degraded).toBe(true);
    expect(result.model).toBe("local-extractive-fallback");
    expect(result.providerWarning).toContain("respons intelijen kosong");
  });

  it("builds a readable WhatsApp brief without echoing its instruction", async () => {
    delete process.env.AI_API_KEY;
    const result = await new ReportAiService().summarizeWhatsapp({
      title: "Issue: Makanan Bergizi Gratis",
      report: {
        executiveSummary: "Program MBG menjadi perhatian utama publik.",
        keyJudgments: ["Distribusi perlu diawasi", "Kualitas makanan menjadi perhatian"],
        threatAssessment: "Gangguan distribusi dapat menurunkan kepercayaan.",
        priorityActions: ["Validasi distribusi di wilayah prioritas"],
      },
    });

    expect(result.text).toContain("🛡️ OMEGA | EXECUTIVE INTELLIGENCE ALERT");
    expect(result.text).toContain("Makanan Bergizi Gratis");
    expect(result.text).toContain("Assessment\n🟡 Perlu Review Analis");
    expect(result.text).toContain("🤖 Generated Automatically by OMEGA Intelligence Engine");
    expect(result.text).not.toContain("Ringkas laporan eksekutif");
    expect(result.text.length).toBeLessThanOrEqual(1600);
  });

  it("removes legacy source envelopes and raw comment JSON from a WhatsApp brief", async () => {
    delete process.env.AI_API_KEY;
    const result = await new ReportAiService().summarizeWhatsapp({
      title: "Issue: MBG",
      report: {
        keyJudgments: [
          "30 posting tersedia sebagai sumber analisis.",
          "Query yang terwakili: topik laporan.",
          'Platform yang terwakili: twitter source=kompascom\nurl=https://x.com/kompascom/status/1\nSOCIAL_COMMENT {"id":"comment-1","datasetPostId":"post-1"}',
        ],
        indicators: ["Tersedia 30 sumber untuk pemantauan lanjutan."],
        situationOverview: "Situasi sementara berkaitan dengan pelaksanaan program MBG.",
        threatAssessment: "Validasi sumber dengan engagement tertinggi masih diperlukan.",
        priorityActions: ["Tinjau posting dengan engagement tertinggi pada setiap platform."],
      },
    });

    expect(result.text).toContain("🛡️ OMEGA | EXECUTIVE INTELLIGENCE ALERT");
    expect(result.text).not.toContain("SOCIAL_COMMENT");
    expect(result.text).not.toContain("datasetPostId");
    expect(result.text).not.toContain("source=");
    expect(result.text).not.toContain("https://");
    expect(result.text.length).toBeLessThanOrEqual(1600);
  });

  it("removes HTML and bidirectional control characters from report briefs", async () => {
    delete process.env.AI_API_KEY;
    const result = await new ReportAiService().summarizeWhatsapp({
      title: "Issue: Tukin",
      report: {
        executiveSummary:
          '<script>alert("xss")</script> Percakapan meningkat\u202E tanpa bukti koordinasi.',
        sourceCount: 12,
        sentiment: "Netral",
      },
    });

    expect(result.text).toContain("12 Postingan");
    expect(result.text).toContain("Percakapan meningkat tanpa bukti koordinasi.");
    expect(result.text).not.toContain("<script>");
    expect(result.text).not.toContain("alert");
    expect(result.text).not.toContain("\u202E");
  });

  it("uses the live provider response for the WhatsApp brief", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  "🛡️ OMEGA | EXECUTIVE INTELLIGENCE ALERT\n📅 04 Agustus 2026 • 09.00 WIB\n🎯 Topik Pemantauan\nMBG\n━━━━━━━━━━━━━━━━━━\n📊 RINGKASAN EKSEKUTIF\n━━━━━━━━━━━━━━━━━━\nData Diproses\n• 1 Postingan Media Sosial\n• 0 Artikel Berita\nSentimen Dominan\n⚪ Netral\nAssessment\n🟡 Perlu Review Analis\n━━━━━━━━━━━━━━━━━━\n🧠 EXECUTIVE SUMMARY\n━━━━━━━━━━━━━━━━━━\nDistribusi berjalan.\n━━━━━━━━━━━━━━━━━━\n📄 EXECUTIVE REPORT\n━━━━━━━━━━━━━━━━━━\nTersedia pada dashboard OMEGA\n🤖 Generated Automatically by OMEGA Intelligence Engine",
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await new ReportAiService().summarizeWhatsapp({
      title: "Issue: MBG",
      report: { executiveSummary: "Distribusi berjalan." },
    });

    expect(result.degraded).toBe(false);
    expect(result.model).toBe("test-model");
    expect(result.text).toContain("🛡️ OMEGA | EXECUTIVE INTELLIGENCE ALERT");
    expect(result.text).toContain("Distribusi berjalan.");
  });

  it("explains each stance group against the supplied context", async () => {
    delete process.env.AI_API_KEY;

    const result = await new ReportAiService().analyzeCommentStance({
      context: "Opini publik terhadap kenaikan tukin TNI",
      comments: [
        { id: "pro-1", text: "Saya setuju dan mendukung kebijakan ini", authorUsername: "warga1" },
        {
          id: "kontra-1",
          text: "Saya tidak setuju, kebijakan ini buruk",
          authorUsername: "warga2",
        },
        { id: "netral-1", text: "Kapan kebijakan ini mulai berlaku?", authorUsername: "warga3" },
      ],
    });

    expect(result.pro).toHaveLength(1);
    expect(result.kontra).toHaveLength(1);
    expect(result.netral).toHaveLength(1);
    expect(result.proAnalysis).toContain("1 komentar");
    expect(result.kontraAnalysis).toContain("1 komentar");
    expect(result.neutralAnalysis).toContain("1 komentar");
    expect(result.keyDifferences).toHaveLength(2);
  });

  it("uses AI assignments and hydrates the original comment data", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  overview: "Kritik mendominasi percakapan.",
                  proAnalysis: "Dukungan menilai kebijakan tepat.",
                  kontraAnalysis: "Kritik menolak pernyataan pemimpin.",
                  neutralAnalysis: "Tidak ada komentar netral.",
                  keyDifferences: ["Pro mendukung, kontra mengkritik."],
                  pro: ["comment-1"],
                  kontra: ["comment-2"],
                  netral: [],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await new ReportAiService().analyzeCommentStance({
      context: "Opini publik terhadap pernyataan pejabat",
      comments: [
        { id: "comment-1", text: "Saya tetap mendukung", authorUsername: "pendukung" },
        { id: "comment-2", text: "Ucapan itu tidak pantas", authorUsername: "pengkritik" },
      ],
    });

    expect(result.degraded).toBe(false);
    expect(result.pro).toEqual([
      expect.objectContaining({ commentId: "comment-1", text: "Saya tetap mendukung" }),
    ]);
    expect(result.kontra).toEqual([
      expect.objectContaining({ commentId: "comment-2", author: "pengkritik" }),
    ]);
    expect(result.netral).toHaveLength(0);
  });

  it("classifies large comment sets with compact ID-only output without losing comments", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    const fetchMock = jest.spyOn(global, "fetch").mockImplementation(async (_url, init) => {
      const request = JSON.parse(String(init?.body)) as {
        messages: Array<{ role: string; content: string }>;
      };
      const userMessage =
        request.messages.find((message) => message.role === "user")?.content ?? "";
      const compact = JSON.parse(userMessage.split("Komentar:\n")[1] ?? "[]") as Array<{
        commentId: string;
      }>;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  overview: "Batch komentar telah diklasifikasikan.",
                  proAnalysis: "Kelompok pro mendukung konteks.",
                  kontraAnalysis: "Belum ada kritik pada batch ini.",
                  neutralAnalysis: "Komentar lain belum menunjukkan sikap.",
                  keyDifferences: ["Dukungan eksplisit dibedakan dari komentar informasional."],
                  pro: compact.slice(0, 1).map((comment) => comment.commentId),
                  kontra: [],
                  netral: compact.slice(1).map((comment) => comment.commentId),
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const comments = Array.from({ length: 45 }, (_, index) => ({
      id: `comment-${index + 1}`,
      text: `Komentar publik ${index + 1}`,
      authorUsername: `warga-${index + 1}`,
    }));

    const result = await new ReportAiService().analyzeCommentStance({
      context: "Opini publik terhadap kebijakan",
      comments,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.degraded).toBe(false);
    expect(result.pro).toHaveLength(1);
    expect(result.netral).toHaveLength(44);
    expect(
      new Set([...result.pro, ...result.kontra, ...result.netral].map((item) => item.commentId))
        .size,
    ).toBe(45);
  });
});
