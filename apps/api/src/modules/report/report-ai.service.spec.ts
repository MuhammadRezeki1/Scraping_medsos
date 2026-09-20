import { ReportAiService } from "./report-ai.service";

describe("ReportAiService", () => {
  const originalKey = process.env.AI_API_KEY;
  const originalModel = process.env.AI_MODEL;
  const originalRetryDelay = process.env.AI_RETRY_DELAY_MS;
  const originalReportTimeout = process.env.AI_REPORT_TIMEOUT_MS;
  const originalCommentStanceBatchSize = process.env.AI_COMMENT_STANCE_BATCH_SIZE;
  const originalRequestMaxAttempts = process.env.AI_REQUEST_MAX_ATTEMPTS;
  const originalInvalidOutputRetries = process.env.AI_INVALID_OUTPUT_RETRIES;
  const originalCircuitThreshold = process.env.AI_CIRCUIT_BREAKER_THRESHOLD;

  afterEach(() => {
    process.env.AI_API_KEY = originalKey;
    process.env.AI_MODEL = originalModel;
    process.env.AI_RETRY_DELAY_MS = originalRetryDelay;
    process.env.AI_REPORT_TIMEOUT_MS = originalReportTimeout;
    process.env.AI_COMMENT_STANCE_BATCH_SIZE = originalCommentStanceBatchSize;
    process.env.AI_REQUEST_MAX_ATTEMPTS = originalRequestMaxAttempts;
    process.env.AI_INVALID_OUTPUT_RETRIES = originalInvalidOutputRetries;
    process.env.AI_CIRCUIT_BREAKER_THRESHOLD = originalCircuitThreshold;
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

  it("parses a valid provider JSON object even when trailing text is appended", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: [
                  JSON.stringify({
                    pro: ["comment-1"],
                    kontra: [],
                    netral: ["comment-2"],
                  }),
                  "Catatan: semua commentId sudah diklasifikasikan.",
                ].join("\n"),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await new ReportAiService().analyzeCommentStance({
      context: "Dukungan terhadap kebijakan",
      comments: [
        { id: "comment-1", text: "Saya dukung", authorUsername: "alpha" },
        { id: "comment-2", text: "Perlu dilihat dulu", authorUsername: "beta" },
      ],
    });

    expect(result.degraded).toBe(false);
    expect(result.model).toBe("test-model");
    expect(result.pro).toHaveLength(1);
    expect(result.netral).toHaveLength(1);
    expect(result.providerWarning).toBeNull();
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

  it("repairs incomplete AI analysis cards before returning a live result", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary:
                      "Penilaian: isu sekolah di Jaksel dibingkai melalui klaim senjata dan respons warganet. Dasar SOURCE 1 dan SOURCE 2, confidence sedang, keterbatasan data hanya batch terpilih.",
                    sourceOverview: ["Platform yang terwakili: twitter (1), news (1)."],
                    issues: ["dataset OSINT Indonesia", "sekolah", "senjata"],
                    findings: ["20 entri analisis terstruktur tersedia."],
                    sentiment: "campuran",
                    recommendations: ["Validasi silang narasi utama pada twitter dan news."],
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
                    summary:
                      "Penilaian: isu sekolah di Jaksel berkembang dari klaim senjata menuju kritik transparansi penegakan hukum. Dasar SOURCE 1 dan SOURCE 2, confidence sedang, keterbatasan komentar hanya sampel teratas.",
                    sourceOverview: [
                      "Twitter/X: SOURCE 1 memuat percakapan warganet soal klaim senjata di sekolah Jaksel; confidence sedang, terbatas pada komentar yang tersedia.",
                      "News: SOURCE 2 menjadi pembanding faktual tentang pernyataan aparat; confidence sedang, terbatas pada satu artikel.",
                    ],
                    controversialCommentInsights: [
                      "SOURCE 1 https://x.test/post/1: komentar mempertanyakan transparansi klaim senjata; confidence sedang, keterbatasan jumlah komentar.",
                    ],
                    issues: [
                      "Validitas klaim senjata di lingkungan sekolah Jaksel menjadi isu utama berdasarkan SOURCE 1 dan SOURCE 2.",
                      "Kepercayaan publik terhadap transparansi aparat melemah dalam komentar SOURCE 1.",
                      "Narasi pengalihan isu muncul sebagai hipotesis dari perbandingan komentar SOURCE 1 dan berita SOURCE 2.",
                    ],
                    findings: [
                      "SOURCE 1 menunjukkan komentar kritis lebih menonjol daripada dukungan eksplisit; confidence sedang, terbatas pada komentar teratas.",
                      "SOURCE 2 menyediakan framing faktual aparat tentang objek yang disebut senjata; confidence sedang, terbatas pada artikel tunggal.",
                      "Perbandingan SOURCE 1 dan SOURCE 2 menunjukkan jarak antara framing berita dan respons publik; confidence sedang.",
                    ],
                    sentiment: "kritis-campuran",
                    recommendations: [
                      "Bandingkan klaim pada SOURCE 2 dengan sumber primer aparat sebelum dipakai dalam laporan keputusan.",
                      "Pantau komentar lanjutan pada SOURCE 1 untuk melihat apakah narasi pengalihan isu menguat.",
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    const result = await new ReportAiService().summarize({
      context: "Analisis isu sekolah Jaksel",
      sourceText: [
        "[SOURCE_COVERAGE platform=twitter | query=sekolah Jaksel senjata | posts=1 | articles=0 | commentGroups=1 | comments=5]",
        "[SOURCE_COVERAGE platform=news | query=sekolah Jaksel senjata | posts=0 | articles=1 | commentGroups=0 | comments=0]",
        "SOURCE 1 [TWITTER]\nURL: https://x.test/post/1\nContent: Unggahan membahas klaim senjata di sekolah Jaksel.\nSOCIAL_COMMENT @warga: Ini seperti pengalihan isu, mana bukti transparannya?",
        "SOURCE 2 [NEWS]\nURL: https://news.test/1\nContent: Aparat menjelaskan benda yang disebut senjata dalam kasus sekolah Jaksel.",
      ].join("\n\n"),
      sourceCount: 2,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.degraded).toBe(false);
    expect(result.model).toBe("test-model");
    expect(result.issues.join(" ")).toContain("Validitas klaim senjata");
    expect(JSON.stringify(result)).not.toContain("dataset OSINT Indonesia");
    expect(JSON.stringify(result)).not.toContain("entri analisis terstruktur tersedia");
  });

  it("accepts a substantive provider draft for an intermediate platform chunk without a repair round trip", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary:
                    "Penilaian AI menunjukkan kritik transparansi pada percakapan TikTok berdasarkan SOURCE 1.",
                  sourceOverview: [],
                  issues: [],
                  findings: [],
                  sentiment: "kritis",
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
      context: "Analisis platform TikTok",
      sourceText: [
        "[SOURCE_COVERAGE platform=tiktok | posts=1 | articles=0 | commentGroups=1 | comments=4]",
        "SOURCE 1 [TIKTOK]",
        "URL: https://tiktok.test/video/1",
        "Content: Warga membahas transparansi pelaksanaan kebijakan.",
      ].join("\n"),
      sourceCount: 5,
      repairIncomplete: false,
      acceptIncompleteIntermediate: true,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.degraded).toBe(false);
    expect(result.model).toBe("test-model");
    expect(result.summary).toContain("transparansi");
  });

  it("keeps a live AI-assisted synthesis when the combo truncates both JSON envelopes", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    const response = new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
    jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(response)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    const result = await new ReportAiService().summarize({
      context: "Issue: Makanan Bergizi Gratis",
      sourceText: [
        "[SOURCE_COVERAGE platform=instagram | posts=1 | articles=0 | commentGroups=1 | comments=5]",
        "[SOURCE_COVERAGE platform=tiktok | posts=1 | articles=0 | commentGroups=1 | comments=5]",
        "ANALISIS PLATFORM 1: instagram",
        "Ringkasan: Respons publik membahas pelaksanaan Makanan Bergizi Gratis.",
        "ANALISIS PLATFORM 2: tiktok",
        "Ringkasan: Percakapan menyoroti kualitas pelaksanaan Makanan Bergizi Gratis.",
      ].join("\n\n"),
      sourceCount: 10,
      acceptAiAssistedCompletion: true,
    });

    expect(result.degraded).toBe(false);
    expect(result.model).toBe("test-model");
    expect(result.sourceOverview).toHaveLength(2);
    expect(result.issues.length).toBeGreaterThanOrEqual(3);
    expect(result.findings.length).toBeGreaterThanOrEqual(3);
    expect(result.recommendations.length).toBeGreaterThanOrEqual(2);
  });

  it("repairs incomplete executive intelligence before returning a live result", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    executiveSummary: "Isu sekolah Jaksel perlu perhatian pimpinan.",
                    situationOverview: "Gambaran situasi tidak tersedia.",
                    impactAssessment: "Penilaian dampak tidak tersedia.",
                    outlook: "Outlook belum dapat ditentukan.",
                    keyJudgments: ["20 entri analisis terstruktur tersedia."],
                    threatAssessment: "Penilaian ancaman tidak tersedia.",
                    actorsAndNarratives: ["topik laporan"],
                    indicators: ["Tersedia 20 entri analisis terstruktur."],
                    intelligenceGaps: ["Perubahan narasi lintas waktu memerlukan pembandingan."],
                    recommendations: ["Validasi sumber dengan engagement tertinggi."],
                    priorityActions: ["Tinjau posting dengan engagement tertinggi."],
                    confidence: "rendah-sedang (fallback ekstraktif)",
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
                    executiveSummary:
                      "Penilaian eksekutif: isu sekolah Jaksel berisiko mengikis kepercayaan publik bila bukti klaim senjata tidak segera jelas. Dasar SOURCE 1 dan SOURCE 2, confidence sedang.",
                    situationOverview:
                      "Situasi saat ini didorong oleh jarak antara komentar kritis SOURCE 1 dan framing faktual SOURCE 2; confidence sedang, keterbatasan pada batch sumber.",
                    impactAssessment:
                      "Dampak utama adalah risiko reputasi dan kepercayaan terhadap transparansi aparat, bukan ancaman fisik terverifikasi; dasar SOURCE 1, confidence sedang.",
                    outlook:
                      "Jika klarifikasi primer tidak muncul, narasi pengalihan isu berpeluang bertahan dalam percakapan berikutnya; dasar SOURCE 1, confidence rendah-sedang.",
                    keyJudgments: [
                      "SOURCE 1 menunjukkan kritik transparansi menjadi sinyal utama respons publik; confidence sedang.",
                      "SOURCE 2 belum cukup menutup celah bukti yang dipertanyakan komentar; confidence sedang.",
                      "Narasi pengalihan isu perlu diperlakukan sebagai hipotesis, bukan fakta koordinasi; confidence rendah-sedang.",
                    ],
                    threatAssessment:
                      "Risiko teridentifikasi berupa eskalasi narasi dan penurunan kepercayaan, belum ada dasar SOURCE untuk menyatakan ancaman terkoordinasi.",
                    actorsAndNarratives: [
                      "Publik/komentator SOURCE 1 mendorong narasi transparansi dan pengalihan isu.",
                      "Aparat dalam SOURCE 2 membawa narasi klarifikasi faktual atas objek yang dipersoalkan.",
                    ],
                    indicators: [
                      "Meningkatnya komentar yang meminta bukti pada SOURCE 1.",
                      "Munculnya artikel pembanding baru yang mengonfirmasi atau membantah klaim SOURCE 2.",
                    ],
                    intelligenceGaps: [
                      "Belum ada dokumen atau pernyataan primer yang dapat memverifikasi objek klaim senjata.",
                      "Belum tersedia tren lintas waktu untuk mengukur apakah narasi pengalihan isu menguat.",
                    ],
                    recommendations: [
                      "Verifikasi klaim utama ke sumber primer sebelum brief keputusan disebarkan.",
                      "Pantau ulang komentar SOURCE 1 dan artikel lanjutan untuk perubahan narasi.",
                    ],
                    priorityActions: [
                      "Tandai SOURCE 1 sebagai percakapan prioritas untuk monitoring lanjutan.",
                      "Cari sumber primer yang menjelaskan objek senjata yang dibahas SOURCE 2.",
                    ],
                    confidence: "sedang, terbatas pada sumber terbuka dan komentar teratas",
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    const result = await new ReportAiService().generateIntelligence({
      context: "Brief eksekutif isu sekolah Jaksel",
      sourceText: [
        "[SOURCE_COVERAGE platform=twitter | query=sekolah Jaksel senjata | posts=1 | articles=0 | commentGroups=1 | comments=5]",
        "SOURCE 1 [TWITTER]\nURL: https://x.test/post/1\nContent: Komentar mempertanyakan transparansi klaim senjata.",
        "SOURCE 2 [NEWS]\nURL: https://news.test/1\nContent: Aparat memberi klarifikasi awal.",
        "RANGKUMAN_SEBELUMNYA",
        JSON.stringify({
          issues: ["Validitas klaim senjata di sekolah Jaksel menjadi isu utama."],
          findings: ["Komentar SOURCE 1 mempertanyakan transparansi."],
          recommendations: ["Verifikasi klaim ke sumber primer."],
        }),
      ].join("\n\n"),
      sourceCount: 2,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.degraded).toBe(false);
    expect(result.keyJudgments).toHaveLength(3);
    expect(result.priorityActions.join(" ")).toContain("sumber primer");
    expect(JSON.stringify(result)).not.toContain("fallback ekstraktif");
    expect(JSON.stringify(result)).not.toContain("entri analisis terstruktur tersedia");
  });

  it("completes an incomplete executive draft from the previous AI summary", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    const incomplete = {
      executiveSummary: "Aktivitas TNI memerlukan perhatian pimpinan.",
      situationOverview: "Gambaran situasi tidak tersedia.",
      impactAssessment: "Penilaian dampak tidak tersedia.",
      outlook: "Outlook belum dapat ditentukan.",
      keyJudgments: [],
      threatAssessment: "Penilaian ancaman tidak tersedia.",
      actorsAndNarratives: [],
      indicators: [],
      intelligenceGaps: [],
      recommendations: [],
      priorityActions: [],
      confidence: "tidak ditentukan",
    };
    const response = () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(incomplete) } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(response());

    const result = await new ReportAiService().generateIntelligence({
      context: "Brief eksekutif TNI",
      sourceText: [
        "[SOURCE_COVERAGE platform=instagram | posts=5 | articles=0 | commentGroups=1 | comments=5]",
        "[SOURCE_COVERAGE platform=tiktok | posts=5 | articles=0 | commentGroups=1 | comments=5]",
        "[SOURCE_COVERAGE platform=twitter | posts=5 | articles=0 | commentGroups=1 | comments=5]",
        "[SOURCE_COVERAGE platform=news | posts=0 | articles=5 | commentGroups=0 | comments=0]",
        "RANGKUMAN_SEBELUMNYA",
        JSON.stringify({
          summary:
            "Pembahasan TNI tersebar di empat platform dan memerlukan verifikasi sumber primer.",
          issues: [
            "Klarifikasi kebijakan TNI menjadi isu utama.",
            "Perbedaan framing antarplatform perlu diperiksa.",
            "Respons publik terhadap informasi TNI perlu dipantau.",
          ],
          findings: [
            "Instagram menampilkan respons publik terhadap kebijakan TNI.",
            "TikTok memperluas distribusi narasi terkait TNI.",
            "Twitter dan News membawa framing pembanding terkait TNI.",
          ],
          recommendations: [
            "Verifikasi klaim TNI melalui sumber primer.",
            "Pantau perubahan narasi TNI lintas platform.",
          ],
        }),
      ].join("\n\n"),
      sourceCount: 20,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.degraded).toBe(false);
    expect(result.keyJudgments.length).toBeGreaterThanOrEqual(3);
    expect(result.actorsAndNarratives.length).toBeGreaterThanOrEqual(2);
    expect(result.indicators.length).toBeGreaterThanOrEqual(2);
    expect(result.recommendations.length).toBeGreaterThanOrEqual(2);
    expect(result.priorityActions.length).toBeGreaterThanOrEqual(2);
  });

  it("repairs an executive draft that contradicts available comments and stance coverage", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    const complete = {
      executiveSummary: "Keselamatan penerima menjadi prioritas berdasarkan materi kejadian.",
      situationOverview: "Materi menghubungkan kondisi korban dengan pelaksanaan program.",
      impactAssessment: "Pimpinan perlu mendahulukan perlindungan penerima.",
      outlook: "Arah penilaian bergantung pada hasil pemeriksaan dan penanganan korban.",
      keyJudgments: ["Temuan satu.", "Temuan dua.", "Temuan tiga."],
      threatAssessment: "Risiko kesehatan dapat berkembang menjadi risiko kepercayaan.",
      actorsAndNarratives: ["Narasi korban.", "Narasi pertanggungjawaban."],
      indicators: ["Hasil pemeriksaan.", "Kondisi korban."],
      intelligenceGaps: ["Penyebab belum pasti.", "Jumlah korban perlu dikonfirmasi."],
      recommendations: ["Pastikan perawatan korban.", "Periksa kepatuhan pelaksana."],
      priorityActions: [
        "Pastikan perawatan korban | Alasan: kondisi korban menjadi perhatian utama.",
        "Periksa kepatuhan pelaksana | Alasan: materi memuat risiko keselamatan.",
      ],
      confidence: "sedang",
    };
    const generic = {
      ...complete,
      executiveSummary: "Percakapan didominasi netral dan komentar belum tersedia.",
    };
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify(generic) } }] }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify(complete) } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    const result = await new ReportAiService().generateIntelligence({
      context: "Brief eksekutif program pangan",
      sourceText: [
        "[SOURCE_COVERAGE platform=tiktok | posts=10 | articles=0 | commentGroups=2 | comments=10]",
        "SOURCE 1 [TIKTOK] stance=BELUM DINILAI\nContent: Materi memuat kondisi korban.",
        "SOCIAL_COMMENT komentar penerima tersedia.",
      ].join("\n\n"),
      sourceCount: 10,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.executiveSummary).toContain("Keselamatan penerima");
    expect(JSON.stringify(result)).not.toContain("komentar belum tersedia");
    expect(JSON.stringify(result)).not.toContain("didominasi netral");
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

  it("returns a clear authorization message when the provider responds with HTTP 401", async () => {
    process.env.AI_API_KEY = "invalid-test-key";
    process.env.AI_MODEL = "test-model";
    jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "invalid API key" } }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const result = await new ReportAiService().summarize({
      context: "Analisis kebijakan",
      sourceText: "caption=contoh",
      sourceCount: 1,
    });

    expect(result.degraded).toBe(true);
    expect(result.providerWarning).toBe(
      "AI tidak terhubung: API key atau otorisasi provider ditolak.",
    );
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

    expect(result.issues.some((issue) => issue.includes("TNI"))).toBe(true);
    expect(result.issues[0]).not.toContain("Bukti dari JSON:");
    expect(result.sourceOverview.join(" ")).toContain("INSTAGRAM");
    expect(result.controversialCommentInsights.join(" ")).toContain("Tukin TNI perlu diperhatikan");
  });

  it("balances local fallback findings across every available platform", async () => {
    delete process.env.AI_API_KEY;
    const result = await new ReportAiService().summarize({
      context: "Analisis Prabowo Subianto",
      sourceText: [
        "SOURCE 1 [INSTAGRAM]\nURL: https://instagram.test/1\nContent: Temuan Instagram.",
        "SOURCE 2 [INSTAGRAM]\nURL: https://instagram.test/2\nContent: Temuan Instagram kedua.",
        "SOURCE 3 [TIKTOK]\nURL: https://tiktok.test/3\nContent: Temuan TikTok.",
        "SOURCE 4 [TWITTER]\nURL: https://x.test/4\nContent: Temuan Twitter.",
        "SOURCE 5 [NEWS]\nURL: https://news.test/5\nContent: Temuan News.",
      ].join("\n\n"),
      sourceCount: 5,
    });

    const findings = result.findings.join(" ");
    expect(findings).toContain("INSTAGRAM menunjukkan");
    expect(findings).toContain("TIKTOK menunjukkan");
    expect(findings).toContain("TWITTER menunjukkan");
    expect(findings).toContain("NEWS menunjukkan");
    expect(findings).not.toContain("Instagram.. Dasar");
  });

  it("selects the most query-relevant fallback source from each platform", async () => {
    delete process.env.AI_API_KEY;
    const result = await new ReportAiService().summarize({
      context: "Analisis Prabowo Subianto",
      sourceText: [
        "[SOURCE_COVERAGE platform=instagram | query=Prabowo Subianto | posts=2 | articles=0 | commentGroups=0 | comments=0]",
        "SOURCE 1 [INSTAGRAM]\nURL: https://instagram.test/irrelevant\nContent: Informasi kebakaran kapal penumpang.",
        "SOURCE 2 [INSTAGRAM]\nURL: https://instagram.test/relevant\nContent: Presiden Prabowo Subianto menyampaikan kebijakan pemerintah.",
        "SOURCE 3 [TIKTOK]\nURL: https://tiktok.test/relevant\nContent: Prabowo Subianto bertemu masyarakat.",
      ].join("\n\n"),
      sourceCount: 3,
    });

    const instagramFinding = result.findings.find((finding) =>
      finding.includes("INSTAGRAM menunjukkan"),
    );
    expect(instagramFinding).toContain("Prabowo Subianto");
    expect(instagramFinding).toContain("https://instagram.test/relevant");
    expect(instagramFinding).not.toContain("kebakaran kapal");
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

  it("retries HTTP 429 only for the failed provider request", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    process.env.AI_RETRY_DELAY_MS = "0";
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: "Berhasil setelah rate limit",
                    sourceOverview: [],
                    controversialCommentInsights: [],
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

    expect(result.summary).toBe("Berhasil setelah rate limit");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("opens the provider circuit after repeated transient failures", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    process.env.AI_REQUEST_MAX_ATTEMPTS = "1";
    process.env.AI_CIRCUIT_BREAKER_THRESHOLD = "1";
    const fetchMock = jest.spyOn(global, "fetch").mockRejectedValue(new Error("socket closed"));
    const service = new ReportAiService();
    const input = {
      context: "Analisis kebijakan",
      sourceText: "caption=contoh",
      sourceCount: 1,
    };

    const first = await service.summarize(input);
    const second = await service.summarize(input);

    expect(first.degraded).toBe(true);
    expect(second.degraded).toBe(true);
    expect(second.providerWarning).toContain("Circuit AI");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not open the provider circuit for caller cancellation", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    process.env.AI_REQUEST_MAX_ATTEMPTS = "1";
    process.env.AI_CIRCUIT_BREAKER_THRESHOLD = "1";
    const validPayload = JSON.stringify({
      choices: [
        {
          message: {
            content: JSON.stringify({
              summary: "Provider tetap tersedia",
              sourceOverview: [],
              controversialCommentInsights: [],
              issues: [],
              findings: [],
              sentiment: "netral",
              recommendations: [],
            }),
          },
        },
      ],
    });
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockRejectedValueOnce(new Error("aborted"))
      .mockResolvedValueOnce(
        new Response(validPayload, {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    const service = new ReportAiService();
    const controller = new AbortController();
    controller.abort();
    const input = {
      context: "Analisis kebijakan",
      sourceText: "caption=contoh",
      sourceCount: 1,
    };

    const cancelled = await service.summarize({ ...input, signal: controller.signal });
    const retried = await service.summarize(input);

    expect(cancelled.degraded).toBe(true);
    expect(retried.degraded).toBe(false);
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
    expect(result.summary).toContain("Analisis untuk");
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
    expect(result.summary).toContain("Analisis untuk");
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
        priorityActions: [
          "Pastikan mutu makanan di wilayah prioritas | Alasan: keluhan penerima berulang.",
        ],
      },
    });

    expect(result.text).toContain("O.M.E.G.A. | EXECUTIVE INTELLIGENCE BRIEF");
    expect(result.text).toContain("Makanan Bergizi Gratis");
    expect(result.text).toContain("RISIKO UTAMA");
    expect(result.text).toContain("ARAH TINDAKAN");
    expect(result.text).toContain("BOTTOM LINE");
    expect(result.text).toContain("Alasan: keluhan penerima berulang.");
    expect(result.text).not.toContain("| Alasan:");
    expect(result.text).not.toContain("Generated Automatically");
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

    expect(result.text).toContain("O.M.E.G.A. | EXECUTIVE INTELLIGENCE BRIEF");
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

    expect(result.text).toContain("PENILAIAN UTAMA");
    expect(result.text).toContain("Percakapan meningkat tanpa bukti koordinasi.");
    expect(result.text).not.toContain("Data Diproses");
    expect(result.text).not.toContain("12 Postingan");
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
                  "🛡️ OMEGA | EXECUTIVE INTELLIGENCE ALERT\n📅 04 Agustus 2026 • 09.00 WIB\n🎯 Topik Pemantauan\nMBG\n━━━━━━━━━━━━━━━━━━\n📊 RINGKASAN EKSEKUTIF\n━━━━━━━━━━━━━━━━━━\nTemuan Utama\n• Distribusi program berjalan.\nRespons Publik\n• Framing konten cenderung netral.\nAssessment\n🟡 Perlu Review Analis\n━━━━━━━━━━━━━━━━━━\n🧠 EXECUTIVE SUMMARY\n━━━━━━━━━━━━━━━━━━\nDistribusi berjalan.\n━━━━━━━━━━━━━━━━━━\n📄 EXECUTIVE REPORT\n━━━━━━━━━━━━━━━━━━\nTersedia pada dashboard OMEGA\n🤖 Generated Automatically by OMEGA Intelligence Engine",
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

  it("formats an already validated live AI report deterministically", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    const fetchMock = jest.spyOn(global, "fetch");

    const result = await new ReportAiService().summarizeWhatsapp({
      title: "Issue: Jokowi dan Gibran",
      report: {
        executiveSummary: "Percakapan publik memuat dukungan dan kritik yang beragam.",
        findings: ["Narasi hubungan politik menjadi salah satu tema utama."],
        priorityActions: ["Siapkan klarifikasi berbasis fakta untuk klaim yang dominan."],
        sentiment: "Campuran",
        model: "ChatabotMini",
        degraded: false,
      },
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.degraded).toBe(false);
    expect(result.model).toBe("deterministic-whatsapp-formatter");
    expect(result.providerWarning).toBeNull();
    expect(result.text).toContain("Laporan lengkap:");
    expect(result.text).toContain("Narasi hubungan politik");
  });

  it("rejects a truncated live WhatsApp brief and returns the complete local fallback", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    jest.spyOn(global, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    "🛡️ OMEGA | EXECUTIVE INTELLIGENCE ALERT\n📅 23 Agustus 2026 • 23.24 WIB\n🎯 Topik Pemantauan\nHaji Isam Karhutla\n📊 RINGKASAN EKSEKUTIF\nData Diproses: 70 sumber\nSentimen Dominan: Netral\n🧠 EXECUTIVE SUMMARY\nRespons provider terpotong di tengah kalimat",
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    const result = await new ReportAiService().summarizeWhatsapp({
      title: "Haji Isam Karhutla",
      report: {
        executiveSummary: "Narasi lintas platform telah dianalisis.",
        sourceCount: 70,
        sentiment: "Netral",
        reportUrl: "https://asmorostudio.my.id/schedulers/scheduler-1",
      },
    });

    expect(result.degraded).toBe(true);
    expect(result.model).toBe("local-structured-fallback");
    expect(result.providerWarning).toContain("terpotong atau tidak lengkap");
    expect(result.text).toContain("Laporan lengkap:");
    expect(result.text).not.toContain("Generated Automatically");
  });

  it("retries an incomplete WhatsApp brief and records success only after validation", async () => {
    process.env.AI_RETRY_DELAY_MS = "0";
    process.env.AI_INVALID_OUTPUT_RETRIES = "1";
    const aiRouting = {
      candidates: jest.fn(async () => [
        {
          id: "primary",
          name: "Primary",
          baseUrl: "https://9router.netkrida.cloud/v1",
          model: "ChatabotMini",
          apiKey: "test-key",
        },
      ]),
      recordProviderFailure: jest.fn(async () => undefined),
      recordProviderSuccess: jest.fn(async () => undefined),
    };
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: "length",
                message: {
                  content:
                    "🛡️ OMEGA | EXECUTIVE INTELLIGENCE ALERT\n📊 RINGKASAN EKSEKUTIF\nRespons terpotong",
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
                finish_reason: "stop",
                message: {
                  content:
                    "🛡️ OMEGA | EXECUTIVE INTELLIGENCE ALERT\n🎯 Topik Pemantauan\nKarhutla\n📊 RINGKASAN EKSEKUTIF\nTemuan Utama\n• Penanganan karhutla menjadi pembahasan utama.\nRespons Publik\n• Framing konten beragam.\n🧠 EXECUTIVE SUMMARY\nPemantauan selesai.\n📄 EXECUTIVE REPORT\nTersedia pada dashboard OMEGA\n🤖 Generated Automatically by OMEGA Intelligence Engine",
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    const result = await new ReportAiService(aiRouting as never).summarizeWhatsapp({
      title: "Karhutla",
      report: { executiveSummary: "Pemantauan selesai.", sourceCount: 70 },
    });

    expect(result.degraded).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(aiRouting.recordProviderSuccess).toHaveBeenCalledTimes(1);
    expect(aiRouting.recordProviderFailure).not.toHaveBeenCalled();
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
    expect(result.keyDifferences).toHaveLength(3);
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

  it("normalizes provider stance aliases with complete comment coverage", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  SUPPORTING: [{ id: "comment-1" }],
                  OPPOSING: ["comment-2"],
                  NEUTRAL: ["comment-3"],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await new ReportAiService().analyzeCommentStance({
      context: "Opini publik terhadap kebijakan",
      comments: [
        { id: "comment-1", text: "Saya mendukung", authorUsername: "alpha" },
        { id: "comment-2", text: "Saya menolak", authorUsername: "beta" },
        { id: "comment-3", text: "Kapan dimulai?", authorUsername: "gamma" },
      ],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.degraded).toBe(false);
    expect(result.pro).toEqual([expect.objectContaining({ commentId: "comment-1" })]);
    expect(result.kontra).toEqual([expect.objectContaining({ commentId: "comment-2" })]);
    expect(result.netral).toEqual([expect.objectContaining({ commentId: "comment-3" })]);
  });

  it("normalizes wrapped flat stance classifications", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  result: {
                    classifications: [
                      { id: "comment-1", stance: "positive" },
                      { commentId: "comment-2", label: "negative" },
                      { commentId: "comment-3", category: "neutral" },
                    ],
                  },
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await new ReportAiService().analyzeCommentStance({
      context: "Opini publik terhadap kebijakan",
      comments: [
        { id: "comment-1", text: "Saya mendukung", authorUsername: "alpha" },
        { id: "comment-2", text: "Saya menolak", authorUsername: "beta" },
        { id: "comment-3", text: "Kapan dimulai?", authorUsername: "gamma" },
      ],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.degraded).toBe(false);
    expect(result.pro).toEqual([expect.objectContaining({ commentId: "comment-1" })]);
    expect(result.kontra).toEqual([expect.objectContaining({ commentId: "comment-2" })]);
    expect(result.netral).toEqual([expect.objectContaining({ commentId: "comment-3" })]);
  });

  it("tries the next route when a comment classification schema is invalid", async () => {
    const aiRouting = {
      candidates: jest.fn(async () => [
        {
          id: "primary",
          name: "Primary",
          baseUrl: "https://9router.netkrida.cloud/v1",
          model: "analyst",
          apiKey: "test-key",
        },
        {
          id: "secondary",
          name: "Secondary",
          baseUrl: "https://9router.netkrida.cloud/v1",
          model: "ChatabotMini",
          apiKey: "test-key",
        },
      ]),
      recordProviderFailure: jest.fn(async () => undefined),
      recordProviderSuccess: jest.fn(async () => undefined),
    };
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: '{"classification":[]}' } }] }),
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

    const result = await new ReportAiService(aiRouting as never).analyzeCommentStance({
      context: "Opini publik terhadap kebijakan",
      comments: [
        { id: "comment-1", text: "Saya mendukung", authorUsername: "alpha" },
        { id: "comment-2", text: "Saya menolak", authorUsername: "beta" },
      ],
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.degraded).toBe(false);
    expect(result.model).toBe("ChatabotMini");
    expect(result.pro).toEqual([expect.objectContaining({ commentId: "comment-1" })]);
    expect(result.kontra).toEqual([expect.objectContaining({ commentId: "comment-2" })]);
  });

  it("recursively splits an invalid stance response and preserves full coverage", async () => {
    const aiRouting = {
      candidates: jest.fn(async () => [
        {
          id: "primary",
          name: "Primary",
          baseUrl: "https://9router.netkrida.cloud/v1",
          model: "analyst",
          apiKey: "test-key",
        },
        {
          id: "secondary",
          name: "Secondary",
          baseUrl: "https://9router.netkrida.cloud/v1",
          model: "ChatabotMini",
          apiKey: "test-key",
        },
      ]),
      recordProviderFailure: jest.fn(async () => undefined),
      recordProviderSuccess: jest.fn(async () => undefined),
    };
    const response = (content: Record<string, unknown>) =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(response({ classification: [] }))
      .mockResolvedValueOnce(response({ classification: [] }))
      .mockResolvedValueOnce(
        response({
          pro: ["comment-1"],
          kontra: ["comment-2"],
          netral: ["comment-3"],
        }),
      )
      .mockResolvedValueOnce(
        response({
          pro: ["comment-4"],
          kontra: ["comment-5"],
          netral: ["comment-6"],
        }),
      );
    const comments = Array.from({ length: 6 }, (_, index) => ({
      id: `comment-${index + 1}`,
      text: `Komentar ${index + 1}`,
      authorUsername: `warga-${index + 1}`,
    }));

    const result = await new ReportAiService(aiRouting as never).analyzeCommentStance({
      context: "Opini publik terhadap kebijakan",
      comments,
    });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(result.degraded).toBe(false);
    expect(result.model).toBe("analyst");
    expect(
      new Set([...result.pro, ...result.kontra, ...result.netral].map((item) => item.commentId))
        .size,
    ).toBe(6);
  });

  it("classifies 210 comments in three compact serial requests without losing comments", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    process.env.AI_COMMENT_STANCE_BATCH_SIZE = "100";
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
    const comments = Array.from({ length: 210 }, (_, index) => ({
      id: `comment-${index + 1}`,
      text: `Komentar publik ${index + 1}`,
      authorUsername: `warga-${index + 1}`,
    }));

    const result = await new ReportAiService().analyzeCommentStance({
      context: "Opini publik terhadap kebijakan",
      comments,
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.degraded).toBe(false);
    expect(result.pro).toHaveLength(3);
    expect(result.netral).toHaveLength(207);
    expect(
      new Set([...result.pro, ...result.kontra, ...result.netral].map((item) => item.commentId))
        .size,
    ).toBe(210);
  });

  it("keeps scoped-analysis fallback terms grounded in the requested topic", async () => {
    delete process.env.AI_API_KEY;

    const result = await new ReportAiService().recommendSearchTerms({
      url: "sios://issue/MBG",
      title: "Makanan Bergizi Gratis",
      description: "Analisis isu Indonesia: Makanan Bergizi Gratis",
      content: "Pantau program pemerintah Makanan Bergizi Gratis dan singkatan MBG.",
    });
    const positiveTerms = JSON.stringify({
      queries: result.queries,
      requiredTermGroups: result.requiredTermGroups,
      platformQueries: result.platformQueries,
    });

    expect(result.degraded).toBe(true);
    expect(positiveTerms).toContain("Makanan Bergizi Gratis");
    expect(positiveTerms).not.toMatch(/pabrik gula|kebun tebu|produksi gula/i);
  });

  it("rejects AI search terms that are not grounded in the source", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: "Makanan Bergizi Gratis",
                  summary: "Pemantauan MBG",
                  queries: ["pabrik gula wajib memiliki kebun tebu"],
                  hashtags: ["pabrikgula"],
                  requiredTermGroups: [
                    ["pabrik gula"],
                    ["kebun tebu"],
                    ["wajib memiliki kebun tebu"],
                  ],
                  excludedTerms: [],
                  platformQueries: {
                    instagram: ["pabrik gula"],
                    tiktok: ["kebun tebu"],
                    twitter: ["pabrik gula kebun tebu -filter:retweets"],
                    news: ["pabrik gula kebun tebu"],
                  },
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await new ReportAiService().recommendSearchTerms({
      url: "sios://issue/MBG",
      title: "Makanan Bergizi Gratis",
      description: "Analisis isu Indonesia: Makanan Bergizi Gratis",
      content: "Pantau program pemerintah Makanan Bergizi Gratis dan singkatan MBG.",
    });
    const positiveTerms = JSON.stringify({
      queries: result.queries,
      requiredTermGroups: result.requiredTermGroups,
      platformQueries: result.platformQueries,
    });

    expect(result.degraded).toBe(false);
    expect(positiveTerms).toContain("Makanan Bergizi Gratis");
    expect(positiveTerms).not.toMatch(/pabrik gula|kebun tebu|produksi gula/i);
  });

  it("gives every configured route the full timeout budget", async () => {
    process.env.AI_REPORT_TIMEOUT_MS = "120000";
    const aiRouting = {
      candidates: jest.fn(async () => [
        {
          id: "primary",
          name: "Primary",
          baseUrl: "https://9router.netkrida.cloud/v1",
          model: "ChatabotMini",
          apiKey: "test-key",
        },
        {
          id: "secondary",
          name: "Secondary",
          baseUrl: "https://9router.netkrida.cloud/v1",
          model: "analyst",
          apiKey: "test-key",
        },
      ]),
      recordProviderFailure: jest.fn(async () => undefined),
      recordProviderSuccess: jest.fn(async () => undefined),
    };
    const timeoutSpy = jest
      .spyOn(AbortSignal, "timeout")
      .mockImplementation(() => new AbortController().signal);
    jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(new Response("unauthorized", { status: 401 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: "Analisis berhasil melalui rute cadangan.",
                    sourceOverview: ["Sumber tersedia."],
                    controversialCommentInsights: [],
                    issues: ["Isu utama teridentifikasi."],
                    findings: ["Temuan utama teridentifikasi."],
                    sentiment: "campuran",
                    recommendations: ["Lanjutkan pemantauan."],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    const result = await new ReportAiService(aiRouting as never).summarize({
      context: "Analisis kebijakan",
      sourceText: "caption=contoh",
      sourceCount: 1,
    });

    expect(result.degraded).toBe(false);
    expect(result.model).toBe("analyst");
    expect(timeoutSpy).toHaveBeenCalledTimes(2);
    expect(timeoutSpy.mock.calls[0]?.[0]).toBeGreaterThan(119_000);
    expect(timeoutSpy.mock.calls[1]?.[0]).toBeGreaterThan(119_000);
  });

  it("removes internal batch metadata while preserving substantive AI findings", async () => {
    process.env.AI_API_KEY = "test-key";
    process.env.AI_MODEL = "test-model";
    jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Karhutla Riau dibahas melalui penanganan kebakaran dan respons publik.",
                  sourceOverview: [
                    "Instagram memuat unggahan penanganan karhutla di Riau.",
                    "batchId=instagram-1 status=success",
                  ],
                  controversialCommentInsights: [
                    "Komentar mempertanyakan kecepatan penanganan titik api.",
                    "Executing the JSON DRAFT_ANALYSIS",
                  ],
                  issues: [
                    "Efektivitas penanganan kebakaran lahan di Riau.",
                    '{"summary":"raw internal payload"}',
                  ],
                  findings: [
                    "Unggahan publik menyoroti operasi pemadaman di sejumlah wilayah Riau.",
                    "INTERMEDIATE status=degraded",
                    "Bukti dari JSON menunjukkan klaim internal yang tidak boleh tampil.",
                  ],
                  sentiment: "campuran",
                  recommendations: [
                    "Pantau pembaruan operasi pemadaman dari sumber resmi dan warga terdampak.",
                    "SOURCE_TEXT batchId=twitter-1",
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await new ReportAiService().summarize({
      context: "Karhutla Riau",
      sourceText: "caption=Operasi pemadaman karhutla Riau terus berlangsung",
      sourceCount: 1,
    });
    const serialized = JSON.stringify(result);

    expect(result.sourceOverview).toEqual([
      "Instagram memuat unggahan penanganan karhutla di Riau.",
    ]);
    expect(result.findings).toEqual([
      "Unggahan publik menyoroti operasi pemadaman di sejumlah wilayah Riau.",
    ]);
    expect(serialized).not.toMatch(
      /batchId|status=success|INTERMEDIATE|SOURCE_TEXT|raw internal|Bukti dari JSON/,
    );
  });
});
