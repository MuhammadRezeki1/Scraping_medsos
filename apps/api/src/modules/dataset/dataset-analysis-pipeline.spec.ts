import { DatasetService } from "./dataset.service";

describe("DatasetService integrated AI reanalysis", () => {
  it("regenerates summary before executive report and WA for Search Issue", async () => {
    const service = Object.create(DatasetService.prototype) as DatasetService;
    jest.spyOn(service, "analysis").mockResolvedValue({
      id: "analysis-1",
      datasetFilter: {
        kind: "issue",
        summaryContext: "Fokus pada isu utama dan implikasi.",
      },
      sentimentStep: { overview: "Pro dan kontra tersedia" },
    } as never);
    const steps: string[] = [];
    jest.spyOn(service, "runAnalysisStep").mockImplementation(async (_workspaceId, _id, step) => {
      steps.push(step);
      return { step } as never;
    });

    const result = await service.reanalyzeIssueIntelligence("workspace-1", "analysis-1");

    expect(steps).toEqual(["summary", "final"]);
    expect(service.runAnalysisStep).toHaveBeenNthCalledWith(
      1,
      "workspace-1",
      "analysis-1",
      "summary",
      "Fokus pada isu utama dan implikasi.",
      true,
    );
    expect(service.runAnalysisStep).toHaveBeenNthCalledWith(
      2,
      "workspace-1",
      "analysis-1",
      "final",
      undefined,
      true,
    );
    expect(result).toEqual({ step: "final" });
  });

  it("copies the WA brief stored with the current final report without regenerating it", async () => {
    const summarizeWhatsapp = jest.fn();
    const update = jest.fn();
    const service = Object.create(DatasetService.prototype) as DatasetService;
    Object.assign(service as object, {
      ai: { summarizeWhatsapp },
      prisma: { datasetAnalysis: { update } },
    });
    jest.spyOn(service, "analysis").mockResolvedValue({
      finalStep: {
        whatsappSummary: "Brief WA versi terbaru",
        whatsappModel: "analyst",
        whatsappDegraded: false,
      },
    } as never);

    const result = await service.whatsappSummary("workspace-1", "analysis-1");

    expect(result).toEqual({
      text: "Brief WA versi terbaru",
      model: "analyst",
      degraded: false,
      providerWarning: null,
    });
    expect(summarizeWhatsapp).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("generates and persists the WA brief together with a new executive report", async () => {
    const update = jest
      .fn()
      .mockResolvedValueOnce({})
      .mockImplementationOnce(async ({ data }) => ({ id: "analysis-1", ...data }))
      .mockResolvedValueOnce({ id: "analysis-1" });
    const generateIntelligence = jest.fn().mockResolvedValue({
      executiveSummary: "Ringkasan eksekutif baru",
      model: "intelligence-model",
      generatedAt: "2026-08-09T01:00:00.000Z",
      degraded: false,
      providerWarning: null,
    });
    const summarizeWhatsapp = jest.fn().mockResolvedValue({
      text: "Brief WA baru",
      model: "whatsapp-model",
      degraded: false,
      providerWarning: null,
    });
    const createReport = jest.fn().mockResolvedValue({ id: "report-1" });
    const service = Object.create(DatasetService.prototype) as DatasetService;
    Object.assign(service as object, {
      prisma: {
        datasetAnalysis: { update },
        datasetPost: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: "post-1",
              platform: "news",
              title: "Sumber utama",
              sourceUrl: "https://example.test/source",
              comments: [],
            },
          ]),
        },
      },
      ai: { generateIntelligence, summarizeWhatsapp },
      reports: { create: createReport },
      collectorInvestigation: jest.fn().mockResolvedValue({ id: "investigation-1" }),
    });
    jest.spyOn(service, "analysis").mockResolvedValue({
      id: "analysis-1",
      title: "Issue: Program Publik",
      createdBy: "user-1",
      updatedAt: new Date("2026-08-09T00:00:00.000Z"),
      datasetFilter: {
        kind: "issue",
        issueKeyword: "Program Publik",
        summaryContext: "Fokus pada isu utama.",
      },
      datasetStep: { postIds: ["post-1"] },
      sentimentStep: { overview: "Pro dan kontra tersedia" },
      summaryStep: {
        summary: "Rangkuman terbaru",
        issues: ["Isu utama"],
        model: "summary-model",
        degraded: false,
      },
      finalStep: null,
    } as never);

    await service.runAnalysisStep("workspace-1", "analysis-1", "final");

    expect(generateIntelligence).toHaveBeenCalledTimes(1);
    expect(summarizeWhatsapp).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Issue: Program Publik",
        report: expect.objectContaining({
          summary: "Rangkuman terbaru",
          executiveSummary: "Ringkasan eksekutif baru",
        }),
      }),
    );
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          finalStep: expect.objectContaining({
            whatsappSummary: "Brief WA baru",
            whatsappModel: "whatsapp-model",
          }),
        }),
      }),
    );
    expect(createReport).toHaveBeenCalledWith(
      "workspace-1",
      "user-1",
      expect.objectContaining({
        content: expect.objectContaining({ whatsappSummary: "Brief WA baru" }),
      }),
    );
  });

  it("runs Search Issue reanalysis as a background job and returns fresh analysis when polled", async () => {
    const service = new DatasetService({} as never, {} as never, {} as never, {} as never);
    const updatedAnalysis = { id: "analysis-1", finalStep: { executiveSummary: "Versi baru" } };
    jest.spyOn(service, "analysis").mockResolvedValue(updatedAnalysis as never);
    jest.spyOn(service, "reanalyzeIssueIntelligence").mockResolvedValue(updatedAnalysis as never);

    const ticket = await service.startIssueReanalysis("workspace-1", "analysis-1");
    expect(ticket).toMatchObject({ status: "PROCESSING", errorMessage: null });

    await new Promise<void>((resolve) => setImmediate(resolve));
    const completed = await service.issueReanalysisStatus("workspace-1", "analysis-1", ticket.id);

    expect(completed).toMatchObject({
      status: "COMPLETED",
      analysis: updatedAnalysis,
    });
  });

  it("runs an individual analysis step as a background job", async () => {
    const service = new DatasetService({} as never, {} as never, {} as never, {} as never);
    const updatedAnalysis = { id: "analysis-1", sentimentStep: { model: "analyst" } };
    jest.spyOn(service, "analysis").mockResolvedValue(updatedAnalysis as never);
    jest.spyOn(service, "runAnalysisStep").mockResolvedValue(updatedAnalysis as never);

    const ticket = await service.startAnalysisStepJob(
      "workspace-1",
      "analysis-1",
      "sentiment",
      "Konteks pro kontra",
    );
    expect(ticket).toMatchObject({ status: "PROCESSING", step: "sentiment" });

    await new Promise<void>((resolve) => setImmediate(resolve));
    const completed = await service.analysisStepJobStatus("workspace-1", "analysis-1", ticket.id);

    expect(service.runAnalysisStep).toHaveBeenCalledWith(
      "workspace-1",
      "analysis-1",
      "sentiment",
      "Konteks pro kontra",
    );
    expect(completed).toMatchObject({
      status: "COMPLETED",
      step: "sentiment",
      analysis: updatedAnalysis,
    });
  });
});
