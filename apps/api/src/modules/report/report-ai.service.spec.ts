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
});
