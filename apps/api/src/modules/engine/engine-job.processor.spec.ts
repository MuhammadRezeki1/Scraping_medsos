import { EngineJobProcessor } from "./engine-job.processor";

describe("EngineJobProcessor", () => {
  it("ingests an already-completed job when scheduler polling wins the terminal race", async () => {
    const completed = {
      id: "completed-by-scheduler",
      status: "COMPLETED",
      input: { actor: "keyword_search", params: { keyword: "Bahlil" } },
      output: { status: "completed", records: 1, result: [{ caption: "Bahlil" }] },
    };
    const repository = { getJob: jest.fn(async () => completed) };
    const dataset = { ingestCompleted: jest.fn(async () => undefined) };
    const processor = new EngineJobProcessor(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      dataset as never,
    );

    await processor.process({
      registryJobId: completed.id,
      workspaceId: "workspace-1",
      userId: "user-1",
      platform: "instagram",
      request: {
        actor: "keyword_search",
        mode: "async",
        params: { keyword: "Bahlil" },
      },
    });

    expect(dataset.ingestCompleted).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      platform: "instagram",
      jobInput: completed.input,
      output: completed.output,
    });
  });

  it.each(["SESSION_REQUIRED", "RATE_LIMITED", "PROVIDER_COOLDOWN"])(
    "raises an action alert from completed diagnostics: %s",
    async (errorCode) => {
      const completed = {
        id: `diagnostic-${errorCode}`,
        status: "COMPLETED",
        input: { actor: "keyword_search", params: { keyword: "Krakatau" } },
        output: {
          status: "completed",
          result: { diagnostics: { error_code: errorCode, error_message: "provider blocked" } },
        },
      };
      const alerts = { notifyEngineAction: jest.fn(async () => undefined) };
      const processor = new EngineJobProcessor(
        { getJob: jest.fn(async () => completed) } as never,
        {} as never,
        {} as never,
        alerts as never,
      );

      await processor.process({
        registryJobId: completed.id,
        workspaceId: "workspace-1",
        userId: "user-1",
        platform: "twitter",
        request: { actor: "keyword_search", mode: "async", params: { keyword: "Krakatau" } },
      });

      expect(alerts.notifyEngineAction).toHaveBeenCalledTimes(1);
    },
  );

  it("raises an action alert when terminal polling preserved cooldown only in errorMessage", async () => {
    const completed = {
      id: "cooldown-preserved-in-error-message",
      status: "COMPLETED",
      input: { actor: "keyword_search", params: { keyword: "Bencana Alam" } },
      output: { status: "completed", records: 25, result: [] },
      errorMessage:
        "Twitter discovery PROVIDER_COOLDOWN; partial results preserved; cooldown until 2026-09-09T13:08:52Z",
    };
    const alerts = { notifyEngineAction: jest.fn(async () => undefined) };
    const processor = new EngineJobProcessor(
      { getJob: jest.fn(async () => completed) } as never,
      {} as never,
      {} as never,
      alerts as never,
    );

    await processor.process({
      registryJobId: completed.id,
      workspaceId: "workspace-1",
      userId: "user-1",
      platform: "twitter",
      request: {
        actor: "keyword_search",
        mode: "async",
        params: { keyword: "Bencana Alam" },
      },
    });

    expect(alerts.notifyEngineAction).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "workspace-1",
        platform: "twitter",
        rateLimited: true,
      }),
    );
  });

  it("does not treat an ordinary completed timeout diagnostic as a broken session", async () => {
    const completed = {
      id: "ordinary-timeout",
      status: "COMPLETED",
      input: { actor: "video_comments", params: { post_url: "https://example.com/video" } },
      output: {
        status: "completed",
        result: { diagnostics: { error_code: "TIMEOUT", error_message: "Page.goto timeout" } },
      },
    };
    const alerts = { notifyEngineAction: jest.fn(async () => undefined) };
    const processor = new EngineJobProcessor(
      { getJob: jest.fn(async () => completed) } as never,
      {} as never,
      {} as never,
      alerts as never,
    );

    await processor.process({
      registryJobId: completed.id,
      workspaceId: "workspace-1",
      userId: "user-1",
      platform: "tiktok",
      request: {
        actor: "video_comments",
        mode: "async",
        params: { post_url: "https://example.com/video" },
      },
    });

    expect(alerts.notifyEngineAction).not.toHaveBeenCalled();
  });

  it("does not impose a global processor lock; queue limiters own concurrency", async () => {
    let active = 0;
    let maximumActive = 0;
    const repository = {
      getJob: jest.fn(async (id: string) => ({
        id,
        status: "QUEUED",
        startedAt: null,
        input: {
          actor: "keyword_search",
          params: { keyword: "prabowo", max_posts: 5 },
        },
      })),
      updateJob: jest.fn(async () => undefined),
      markJobFailed: jest.fn(async () => undefined),
    };
    const orchestrator = {
      crawl: jest.fn(async () => {
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        return {
          jobId: `external-${Date.now()}-${active}`,
          status: "queued",
          records: 0,
        };
      }),
      status: jest.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        active -= 1;
        return {
          jobId: `external-${Date.now()}`,
          status: "completed",
          records: 1,
        };
      }),
      result: jest.fn(async () => ({
        status: "completed",
        records: 1,
        result: [{ caption: "hasil prabowo" }],
      })),
    };
    const audit = { record: jest.fn(async () => undefined) };
    const alerts = { notifyEngineAction: jest.fn(async () => undefined) };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      audit as never,
      alerts as never,
    );

    await Promise.all(
      ["report-job", "scheduler-job", "second-report-job"].map((registryJobId) =>
        processor.process({
          registryJobId,
          workspaceId: "workspace-1",
          userId: "user-1",
          platform: "facebook",
          request: {
            actor: "keyword_search",
            mode: "async",
            params: { keyword: "prabowo", max_posts: 5 },
          },
        }),
      ),
    );

    expect(maximumActive).toBe(3);
    expect(orchestrator.crawl).toHaveBeenCalledTimes(3);
    expect(orchestrator.result).toHaveBeenCalledTimes(3);
  });

  it("allows different platform jobs to progress independently", async () => {
    let active = 0;
    let maximumActive = 0;
    const startedPlatforms: string[] = [];
    const repository = {
      getJob: jest.fn(async (id: string) => ({
        id,
        status: "QUEUED",
        startedAt: null,
        input: {
          actor: "keyword_search",
          params: { keyword: "bjorka", priority_keyword: true },
        },
      })),
      updateJob: jest.fn(async () => undefined),
      markJobFailed: jest.fn(async () => undefined),
    };
    const orchestrator = {
      crawl: jest.fn(async (platform: string) => {
        startedPlatforms.push(platform);
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        return { jobId: `external-${platform}`, status: "queued", records: 0 };
      }),
      status: jest.fn(async (platform: string) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        active -= 1;
        return { jobId: `external-${platform}`, status: "completed", records: 0 };
      }),
      result: jest.fn(async () => ({ status: "completed", records: 0, result: [] })),
    };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      { record: jest.fn(async () => undefined) } as never,
      { notifyEngineAction: jest.fn(async () => undefined) } as never,
    );

    await Promise.all(
      ["instagram", "tiktok", "twitter", "news"].map((platform) =>
        processor.process({
          registryJobId: `${platform}-job`,
          workspaceId: "workspace-1",
          userId: "user-1",
          platform,
          request: {
            actor: platform === "twitter" ? "twitter_search_tweets" : "keyword_search",
            mode: "async",
            params: { keyword: "bjorka", priority_keyword: true },
          },
        }),
      ),
    );

    expect(maximumActive).toBe(4);
    expect(startedPlatforms).toEqual(
      expect.arrayContaining(["instagram", "tiktok", "twitter", "news"]),
    );
  });

  it("completes a date-bounded search when the selected range has no results", async () => {
    const repository = {
      getJob: jest.fn(async () => ({
        id: "bounded-job",
        status: "QUEUED",
        startedAt: null,
        input: {
          actor: "keyword_search",
          params: {
            keyword: "prabowo",
            max_posts: 5,
            lookback_days: 7,
          },
        },
      })),
      updateJob: jest.fn(async () => undefined),
      markJobFailed: jest.fn(async () => undefined),
    };
    const orchestrator = {
      crawl: jest.fn(async () => ({
        jobId: "external-bounded-job",
        status: "completed",
        records: 0,
      })),
      result: jest.fn(async () => ({
        status: "completed",
        records: 0,
        result: [],
      })),
    };
    const audit = { record: jest.fn(async () => undefined) };
    const alerts = { notifyEngineAction: jest.fn(async () => undefined) };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      audit as never,
      alerts as never,
    );

    await processor.process({
      registryJobId: "bounded-job",
      workspaceId: "workspace-1",
      userId: "user-1",
      platform: "twitter",
      request: {
        actor: "keyword_search",
        mode: "async",
        params: {
          keyword: "prabowo",
          max_posts: 5,
          lookback_days: 7,
        },
      },
    });

    expect(repository.updateJob).toHaveBeenLastCalledWith(
      "bounded-job",
      expect.objectContaining({
        status: "COMPLETED",
        errorMessage: null,
      }),
    );
    expect(alerts.notifyEngineAction).not.toHaveBeenCalled();
  });

  it("ignores redelivered queue messages for terminal registry jobs", async () => {
    const repository = {
      getJob: jest.fn(async () => ({
        id: "completed-job",
        status: "COMPLETED",
        input: { actor: "post_comments", params: { post_url: "https://example.com/post" } },
      })),
      updateJob: jest.fn(async () => undefined),
      markJobFailed: jest.fn(async () => undefined),
    };
    const orchestrator = {
      crawl: jest.fn(),
      status: jest.fn(),
      result: jest.fn(),
    };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      { record: jest.fn() } as never,
      { notifyEngineAction: jest.fn() } as never,
    );

    await processor.process({
      registryJobId: "completed-job",
      workspaceId: "workspace-1",
      userId: "user-1",
      platform: "instagram",
      request: {
        actor: "post_comments",
        mode: "async",
        params: { post_url: "https://example.com/post", max_comments: 10 },
      },
    });

    expect(orchestrator.crawl).not.toHaveBeenCalled();
    expect(orchestrator.status).not.toHaveBeenCalled();
  });

  it.each(["COMPLETED", "FAILED", "CANCELLED"] as const)(
    "ignores queued engine messages from a %s scheduler execution",
    async (schedulerStatus) => {
      const repository = {
        getJob: jest.fn(async () => ({
          id: "orphaned-scheduler-job",
          status: "QUEUED",
          externalJobId: "upstream-orphaned-job",
          schedulerExecution: { status: schedulerStatus },
          input: { actor: "keyword_search", params: { keyword: "prabowo" } },
        })),
        updateJob: jest.fn(async () => undefined),
        markJobFailed: jest.fn(async () => undefined),
      };
      const orchestrator = {
        crawl: jest.fn(),
        status: jest.fn(),
        result: jest.fn(),
        cancel: jest.fn(async () => ({
          jobId: "upstream-orphaned-job",
          status: "cancelled",
          records: 0,
        })),
      };
      const processor = new EngineJobProcessor(
        repository as never,
        orchestrator as never,
        { record: jest.fn() } as never,
        { notifyEngineAction: jest.fn() } as never,
      );

      await processor.process({
        registryJobId: "orphaned-scheduler-job",
        workspaceId: "workspace-1",
        userId: "user-1",
        platform: "tiktok",
        request: {
          actor: "keyword_search",
          mode: "async",
          params: { keyword: "prabowo" },
        },
      });

      expect(orchestrator.crawl).not.toHaveBeenCalled();
      expect(orchestrator.cancel).toHaveBeenCalledWith("tiktok", "upstream-orphaned-job");
      expect(repository.updateJob).toHaveBeenCalledWith(
        "orphaned-scheduler-job",
        expect.objectContaining({
          status: "CANCELLED",
          errorMessage: "Eksekusi scheduler induk sudah berakhir",
          finishedAt: expect.any(Date),
        }),
      );
    },
  );

  it("resumes a persisted upstream job after queue redelivery instead of duplicating it", async () => {
    const repository = {
      getJob: jest.fn(async () => ({
        id: "running-job",
        status: "RUNNING",
        externalJobId: "upstream-job",
        startedAt: new Date(),
        input: {
          actor: "twitter_tweet_replies",
          params: { tweet_id: "123", limit: 10 },
        },
      })),
      updateJob: jest.fn(async () => undefined),
      markJobFailed: jest.fn(async () => undefined),
    };
    const orchestrator = {
      crawl: jest.fn(),
      status: jest.fn(async () => ({
        jobId: "upstream-job",
        status: "completed",
        records: 10,
      })),
      result: jest.fn(async () => ({
        jobId: "upstream-job",
        status: "completed",
        records: 10,
        result: [{ content: "reply" }],
      })),
    };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      { record: jest.fn(async () => undefined) } as never,
      { notifyEngineAction: jest.fn(async () => undefined) } as never,
    );

    await processor.process({
      registryJobId: "running-job",
      workspaceId: "workspace-1",
      userId: "user-1",
      platform: "twitter",
      request: {
        actor: "twitter_tweet_replies",
        mode: "async",
        params: { tweet_id: "123", limit: 10 },
      },
    });

    expect(orchestrator.crawl).not.toHaveBeenCalled();
    expect(orchestrator.status).toHaveBeenCalledWith("twitter", "upstream-job");
    expect(orchestrator.result).toHaveBeenCalledWith("twitter", "upstream-job");
  });

  it("retries a transient status transport failure without discarding the upstream job", async () => {
    const repository = {
      getJob: jest.fn(async () => ({
        id: "transient-status-job",
        status: "RUNNING",
        externalJobId: "tiktok-upstream-job",
        startedAt: new Date(),
        input: { actor: "keyword_search", params: { keyword: "karhutla riau" } },
      })),
      updateJob: jest.fn(async () => undefined),
      markJobFailed: jest.fn(async () => undefined),
    };
    const orchestrator = {
      crawl: jest.fn(),
      status: jest
        .fn()
        .mockRejectedValueOnce(new Error("Engine Orchestrator is unavailable"))
        .mockResolvedValue({
          jobId: "tiktok-upstream-job",
          status: "completed",
          records: 2,
        }),
      result: jest.fn(async () => ({
        jobId: "tiktok-upstream-job",
        status: "completed",
        records: 2,
        result: [{ caption: "karhutla riau" }, { caption: "asap riau" }],
      })),
    };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      { record: jest.fn(async () => undefined) } as never,
      { notifyEngineAction: jest.fn(async () => undefined) } as never,
    );

    await processor.process({
      registryJobId: "transient-status-job",
      workspaceId: "workspace-1",
      userId: "user-1",
      platform: "tiktok",
      request: {
        actor: "keyword_search",
        mode: "async",
        params: { keyword: "karhutla riau" },
      },
    });

    expect(orchestrator.status).toHaveBeenCalledTimes(2);
    expect(orchestrator.crawl).not.toHaveBeenCalled();
    expect(orchestrator.result).toHaveBeenCalledWith("tiktok", "tiktok-upstream-job");
  });

  it("stops polling and cancels upstream when the registry job is cancelled", async () => {
    let reads = 0;
    const repository = {
      getJob: jest.fn(async () => {
        reads += 1;
        return {
          id: "cancelled-during-poll",
          status: reads >= 4 ? "CANCELLED" : "RUNNING",
          externalJobId: "ig-upstream-job",
          startedAt: new Date(),
          input: {
            actor: "keyword_search",
            params: { keyword: "tukin tni" },
          },
        };
      }),
      updateJob: jest.fn(async () => undefined),
      markJobFailed: jest.fn(async () => undefined),
    };
    const orchestrator = {
      crawl: jest.fn(),
      status: jest.fn(async () => ({
        jobId: "ig-upstream-job",
        status: "running",
        records: 0,
        startedAt: new Date().toISOString(),
      })),
      cancel: jest.fn(async () => ({
        jobId: "ig-upstream-job",
        status: "cancelled",
        records: 0,
      })),
      result: jest.fn(),
    };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      { record: jest.fn(async () => undefined) } as never,
      { notifyEngineAction: jest.fn(async () => undefined) } as never,
    );

    await processor.process({
      registryJobId: "cancelled-during-poll",
      workspaceId: "workspace-1",
      userId: "user-1",
      platform: "instagram",
      request: {
        actor: "keyword_search",
        mode: "async",
        params: { keyword: "tukin tni" },
      },
    });

    expect(orchestrator.cancel).toHaveBeenCalledWith("instagram", "ig-upstream-job");
    expect(orchestrator.result).not.toHaveBeenCalled();
  });

  it("cancels an upstream job when cancellation wins the dispatch race", async () => {
    const job = {
      id: "cancelled-during-dispatch",
      status: "QUEUED",
      externalJobId: null,
      startedAt: null,
      input: { actor: "keyword_search", params: { keyword: "prabowo" } },
    };
    const updateActiveJob = jest
      .fn()
      .mockResolvedValueOnce({ count: 1 })
      .mockImplementationOnce(async () => {
        job.status = "CANCELLED";
        return { count: 0 };
      });
    const repository = {
      getJob: jest.fn(async () => job),
      updateActiveJob,
      updateJob: jest.fn(async () => undefined),
    };
    const orchestrator = {
      crawl: jest.fn(async () => ({
        jobId: "late-instagram-job",
        status: "queued",
        records: 0,
      })),
      cancel: jest.fn(async () => ({
        jobId: "late-instagram-job",
        status: "cancelled",
        records: 0,
      })),
    };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      { record: jest.fn() } as never,
      { notifyEngineAction: jest.fn() } as never,
    );

    await processor.process({
      registryJobId: job.id,
      workspaceId: "workspace-1",
      userId: "user-1",
      platform: "instagram",
      request: {
        actor: "keyword_search",
        mode: "async",
        params: { keyword: "prabowo" },
      },
    });

    expect(orchestrator.cancel).toHaveBeenCalledWith("instagram", "late-instagram-job");
    expect(repository.updateJob).not.toHaveBeenCalled();
  });

  it("treats an expired upstream job as terminal instead of polling forever", async () => {
    const repository = {
      getJob: jest.fn(async () => ({
        id: "expired-twitter-job",
        status: "QUEUED",
        externalJobId: null,
        startedAt: null,
        input: { actor: "twitter_search_tweets", params: { keyword: "prabowo" } },
      })),
      updateJob: jest.fn(async () => undefined),
    };
    const orchestrator = {
      crawl: jest.fn(async () => ({
        jobId: "expired-upstream-job",
        status: "expired",
        records: 0,
        errorMessage: "Job lease expired",
      })),
      status: jest.fn(),
      result: jest.fn(),
    };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      { record: jest.fn(async () => undefined) } as never,
      { notifyEngineAction: jest.fn(async () => undefined) } as never,
    );

    await processor.process({
      registryJobId: "expired-twitter-job",
      workspaceId: "workspace-1",
      userId: "user-1",
      platform: "twitter",
      request: {
        actor: "twitter_search_tweets",
        mode: "async",
        params: { keyword: "prabowo" },
      },
    });

    expect(orchestrator.status).not.toHaveBeenCalled();
    expect(orchestrator.result).not.toHaveBeenCalled();
    expect(repository.updateJob).toHaveBeenLastCalledWith(
      "expired-twitter-job",
      expect.objectContaining({ status: "FAILED" }),
    );
  });

  it("redispatches an upstream job that stayed queued and never started", async () => {
    const repository = {
      getJob: jest.fn(async () => ({
        id: "stalled-job",
        status: "RUNNING",
        externalJobId: "stale-upstream-job",
        startedAt: new Date(),
        input: {
          actor: "keyword_search",
          params: { keyword: "Mentan Amran", max_posts: 10 },
        },
      })),
      updateJob: jest.fn(async () => undefined),
      markJobFailed: jest.fn(async () => undefined),
    };
    const orchestrator = {
      status: jest.fn(async () => ({
        jobId: "stale-upstream-job",
        status: "queued",
        records: 0,
        createdAt: "2026-07-28T00:00:00.000Z",
      })),
      cancel: jest.fn(async () => ({
        jobId: "stale-upstream-job",
        status: "cancelled",
        records: 0,
      })),
      crawl: jest.fn(async () => ({
        jobId: "replacement-upstream-job",
        status: "completed",
        records: 10,
      })),
      result: jest.fn(async () => ({
        jobId: "replacement-upstream-job",
        status: "completed",
        records: 10,
        result: [{ caption: "Mentan Amran dan kebun tebu" }],
      })),
    };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      { record: jest.fn(async () => undefined) } as never,
      { notifyEngineAction: jest.fn(async () => undefined) } as never,
    );

    await processor.process({
      registryJobId: "stalled-job",
      workspaceId: "workspace-1",
      userId: "user-1",
      platform: "instagram",
      request: {
        actor: "keyword_search",
        mode: "async",
        params: { keyword: "Mentan Amran", max_posts: 10 },
      },
    });

    expect(orchestrator.cancel).toHaveBeenCalledWith("instagram", "stale-upstream-job");
    expect(orchestrator.crawl).toHaveBeenCalledTimes(1);
    expect(repository.updateJob).toHaveBeenCalledWith(
      "stalled-job",
      expect.objectContaining({ externalJobId: "replacement-upstream-job" }),
    );
    expect(orchestrator.result).toHaveBeenCalledWith("instagram", "replacement-upstream-job");
  });

  it("retries a transient Instagram comment failure once before marking the registry job terminal", async () => {
    const repository = {
      getJob: jest.fn(async () => ({
        id: "instagram-comment-job",
        status: "RUNNING",
        externalJobId: "instagram-comment-upstream-1",
        startedAt: new Date(),
        input: {
          actor: "post_comments_only",
          params: { post_url: "https://www.instagram.com/p/Example123/" },
        },
      })),
      updateJob: jest.fn(async () => undefined),
      markJobFailed: jest.fn(async () => undefined),
    };
    const transientMessage =
      "Endpoint komentar Instagram tidak mengembalikan data dan jumlah komentar posting tidak terverifikasi nol; hasil parsial tidak diterima";
    const orchestrator = {
      status: jest
        .fn()
        .mockResolvedValueOnce({
          jobId: "instagram-comment-upstream-1",
          status: "queued",
          records: 0,
          createdAt: new Date().toISOString(),
        })
        .mockResolvedValueOnce({
          jobId: "instagram-comment-upstream-1",
          status: "failed",
          records: 0,
          errorMessage: transientMessage,
        })
        .mockResolvedValueOnce({
          jobId: "instagram-comment-upstream-2",
          status: "completed",
          records: 5,
        }),
      crawl: jest.fn().mockResolvedValueOnce({
        jobId: "instagram-comment-upstream-2",
        status: "queued",
        records: 0,
        createdAt: new Date().toISOString(),
      }),
      result: jest.fn(async () => ({
        jobId: "instagram-comment-upstream-2",
        status: "completed",
        records: 5,
        result: { comments: [{ id: "comment-1", text: "Komentar berhasil" }] },
      })),
    };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      { record: jest.fn(async () => undefined) } as never,
      { notifyEngineAction: jest.fn(async () => undefined) } as never,
    );
    (processor as unknown as { delay(milliseconds: number): Promise<void> }).delay = jest.fn(
      async () => undefined,
    );

    await processor.process({
      registryJobId: "instagram-comment-job",
      workspaceId: "workspace-1",
      userId: "user-1",
      platform: "instagram",
      request: {
        actor: "post_comments_only",
        mode: "async",
        params: { post_url: "https://www.instagram.com/p/Example123/" },
      },
    });

    expect(orchestrator.crawl).toHaveBeenCalledTimes(1);
    const updateCalls = repository.updateJob.mock.calls as unknown as Array<
      [string, { status?: string; externalJobId?: string }]
    >;
    const retryMarkerCall = updateCalls.find(([, update]) => update.status === "RETRYING");
    const replacementCall = updateCalls.find(
      ([, update]) => update.externalJobId === "instagram-comment-upstream-2",
    );
    expect(retryMarkerCall).toBeDefined();
    expect(replacementCall).toBeDefined();
    expect(updateCalls.indexOf(retryMarkerCall!)).toBeLessThan(updateCalls.indexOf(replacementCall!));
    expect(orchestrator.result).toHaveBeenCalledWith("instagram", "instagram-comment-upstream-2");
    expect(repository.updateJob).toHaveBeenLastCalledWith(
      "instagram-comment-job",
      expect.objectContaining({ status: "COMPLETED", errorMessage: null }),
    );
  });

  it("does not count Instagram session wait time as scraping time", async () => {
    const repository = {
      getJob: jest.fn(async () => ({
        id: "instagram-waiting-session",
        status: "RUNNING",
        startedAt: new Date(Date.now() - 600_000),
      })),
      updateJob: jest.fn(async () => undefined),
    };
    const orchestrator = {
      status: jest.fn(async () => ({
        jobId: "instagram-upstream-waiting",
        status: "completed",
        records: 3,
      })),
      cancel: jest.fn(async () => undefined),
    };
    const processor = new EngineJobProcessor(
      repository as never,
      orchestrator as never,
      {} as never,
      {} as never,
    );

    const terminal = await (
      processor as unknown as {
        waitForTerminal(
          message: {
            registryJobId: string;
            workspaceId: string;
            userId: string;
            platform: string;
            request: { actor: string; mode: "async"; params: Record<string, unknown> };
          },
          registryJobId: string,
          initial: {
            jobId: string;
            status: "running";
            records: number;
            executionStage: "waiting_session";
          },
        ): Promise<{ status: string } | null>;
      }
    ).waitForTerminal(
      {
        registryJobId: "instagram-waiting-session",
        workspaceId: "workspace-1",
        userId: "user-1",
        platform: "instagram",
        request: { actor: "post_comments_only", mode: "async", params: {} },
      },
      "instagram-waiting-session",
      {
        jobId: "instagram-upstream-waiting",
        status: "running",
        records: 0,
        executionStage: "waiting_session",
      },
    );

    expect(terminal?.status).toBe("completed");
    expect(orchestrator.cancel).not.toHaveBeenCalled();
  });

  it("cancels and fails a running Twitter comment job after its hard deadline", async () => {
    const originalTimeout = process.env.ENGINE_TWITTER_COMMENT_JOB_TIMEOUT_MS;
    const originalRetries = process.env.ENGINE_COMMENT_TERMINAL_RETRIES;
    process.env.ENGINE_TWITTER_COMMENT_JOB_TIMEOUT_MS = "30000";
    process.env.ENGINE_COMMENT_TERMINAL_RETRIES = "0";
    try {
      const repository = {
        getJob: jest.fn(async () => ({
          id: "stuck-twitter-comment",
          status: "RUNNING",
          startedAt: new Date(Date.now() - 31_000),
        })),
        updateJob: jest.fn(async () => undefined),
      };
      const orchestrator = {
        status: jest.fn(),
        cancel: jest.fn(async () => ({
          jobId: "twitter-comment-upstream",
          status: "cancelled",
          records: 0,
        })),
      };
      const processor = new EngineJobProcessor(
        repository as never,
        orchestrator as never,
        { record: jest.fn() } as never,
        { notifyEngineAction: jest.fn() } as never,
      );
      const terminal = await (
        processor as unknown as {
          waitForTerminal(
            message: {
              registryJobId: string;
              workspaceId: string;
              userId: string;
              platform: string;
              request: { actor: string; mode: "async"; params: Record<string, unknown> };
            },
            registryJobId: string,
            initial: {
              jobId: string;
              status: "running";
              records: number;
              startedAt: string;
            },
          ): Promise<{ status: string; errorCode?: string; errorMessage?: string }>;
        }
      ).waitForTerminal(
        {
          registryJobId: "stuck-twitter-comment",
          workspaceId: "workspace-1",
          userId: "user-1",
          platform: "twitter",
          request: {
            actor: "twitter_tweet_replies",
            mode: "async",
            params: { tweet_id: "123" },
          },
        },
        "stuck-twitter-comment",
        {
          jobId: "twitter-comment-upstream",
          status: "running",
          records: 0,
          startedAt: new Date(Date.now() - 31_000).toISOString(),
        },
      );

      expect(orchestrator.cancel).toHaveBeenCalledWith("twitter", "twitter-comment-upstream");
      expect(orchestrator.status).not.toHaveBeenCalled();
      expect(terminal).toEqual(
        expect.objectContaining({
          status: "failed",
          errorCode: "TIME_BUDGET_EXCEEDED",
          errorMessage: expect.stringContaining("timed out after 30 seconds"),
        }),
      );
    } finally {
      if (originalTimeout === undefined) {
        delete process.env.ENGINE_TWITTER_COMMENT_JOB_TIMEOUT_MS;
      } else {
        process.env.ENGINE_TWITTER_COMMENT_JOB_TIMEOUT_MS = originalTimeout;
      }
      if (originalRetries === undefined) {
        delete process.env.ENGINE_COMMENT_TERMINAL_RETRIES;
      } else {
        process.env.ENGINE_COMMENT_TERMINAL_RETRIES = originalRetries;
      }
    }
  });
});
