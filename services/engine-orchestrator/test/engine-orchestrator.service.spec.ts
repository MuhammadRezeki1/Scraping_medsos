import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  EngineHealth,
  EngineIntegration,
  EngineJob,
  EngineJobResult,
  EngineSessionStatus,
} from "@sios/engine-contracts";
import type { EngineClient } from "../src/application/ports/engine-client.port";
import type { EngineRegistry } from "../src/application/ports/engine-registry.port";
import { EngineOrchestratorService } from "../src/application/services/engine-orchestrator.service";
import type { EngineDefinition } from "../src/domain/engine/engine-definition";
import { EngineCapabilityError, EngineRequestError } from "../src/domain/engine/engine.errors";
import { HttpEngineClient } from "../src/infrastructure/http/http-engine.client";

const definition: EngineDefinition = {
  platform: "instagram",
  displayName: "Instagram Engine",
  enabled: true,
  baseUrl: "http://instagram-engine",
  apiKey: "test-key",
  apiStyle: "actor-v1",
  auth: "bearer",
  healthPath: "/api/v1/health",
  sessionPath: "/api/v1/admin/instagram/session",
  integrationStatus: "api-ready",
  capabilities: { crawl: true, status: true, health: true, cancel: true },
};

class StubRegistry implements EngineRegistry {
  constructor(private readonly engineDefinition: EngineDefinition = definition) {}

  get(): EngineDefinition {
    return this.engineDefinition;
  }

  requireEnabled(): EngineDefinition {
    return this.engineDefinition;
  }

  list(): EngineIntegration[] {
    return [];
  }

  isConfigured(): boolean {
    return true;
  }
}

class StubClient implements EngineClient {
  async crawl(engine: EngineDefinition): Promise<EngineJob> {
    return {
      platform: engine.platform,
      jobId: "job-1",
      status: "queued",
      records: 0,
    };
  }

  async getStatus(engine: EngineDefinition): Promise<EngineJob> {
    return {
      platform: engine.platform,
      jobId: "job-1",
      status: "running",
      records: 0,
    };
  }

  async getResult(engine: EngineDefinition): Promise<EngineJobResult> {
    return {
      platform: engine.platform,
      jobId: "job-1",
      status: "completed",
      records: 1,
      result: [{ id: "result-1" }],
      retrievedAt: "2026-07-24T00:00:00.000Z",
    };
  }

  async getHealth(engine: EngineDefinition): Promise<EngineHealth> {
    return {
      platform: engine.platform,
      status: "healthy",
      configured: true,
      checkedAt: "2026-07-22T00:00:00.000Z",
    };
  }

  async getSessionStatus(engine: EngineDefinition): Promise<EngineSessionStatus> {
    return {
      platform: engine.platform,
      supported: true,
      required: true,
      kind: "cookies",
      configured: true,
      status: "ready",
      message: "Session ready",
    };
  }

  async updateSession(engine: EngineDefinition): Promise<EngineSessionStatus> {
    return {
      platform: engine.platform,
      supported: true,
      required: true,
      kind: "cookies",
      configured: true,
      status: "ready",
      message: "Session updated",
    };
  }

  async clearSession(engine: EngineDefinition): Promise<EngineSessionStatus> {
    return {
      platform: engine.platform,
      supported: true,
      required: true,
      kind: "cookies",
      configured: false,
      status: "missing",
      message: "Session cleared",
    };
  }

  async cancel(engine: EngineDefinition): Promise<EngineJob> {
    return {
      platform: engine.platform,
      jobId: "job-1",
      status: "cancelled",
      records: 0,
    };
  }
}

describe("EngineOrchestratorService", () => {
  const service = new EngineOrchestratorService(new StubRegistry(), new StubClient());

  it("delegates crawl jobs through the engine port", async () => {
    const job = await service.crawl("instagram", {
      actor: "hashtag_search",
    });

    assert.equal(job.platform, "instagram");
    assert.equal(job.jobId, "job-1");
    assert.equal(job.status, "queued");
  });

  it("delegates supported cancellation through the engine port", async () => {
    const job = await service.cancel("instagram", "job-1");

    assert.equal(job.status, "cancelled");
  });

  it("delegates completed job result retrieval through the engine port", async () => {
    const result = await service.getResult("instagram", "job-1");

    assert.equal(result.records, 1);
    assert.deepEqual(result.result, [{ id: "result-1" }]);
  });

  it("delegates session updates through the engine port", async () => {
    const result = await service.updateSession("instagram", {
      kind: "cookies",
      payload: { cookies: [{ name: "sessionid", value: "secret" }] },
    });

    assert.equal(result.status, "ready");
    assert.equal(result.kind, "cookies");
  });

  it("returns unsupported without fetching a disabled engine session", async () => {
    const disabledDefinition: EngineDefinition = {
      ...definition,
      platform: "linkedin",
      displayName: "LinkedIn Engine",
      enabled: false,
      baseUrl: "http://127.0.0.1:8200",
    };
    const client = new StubClient();
    client.getSessionStatus = async () => {
      throw new Error("disabled engine must not be fetched");
    };
    const disabledService = new EngineOrchestratorService(
      new StubRegistry(disabledDefinition),
      client,
    );

    const result = await disabledService.getSessionStatus("linkedin");

    assert.equal(result.status, "unsupported");
    assert.equal(result.supported, false);
    assert.equal(result.configured, false);
  });

  it("rejects unsupported cancellation before calling the engine", async () => {
    const unsupportedDefinition: EngineDefinition = {
      ...definition,
      capabilities: { ...definition.capabilities, cancel: false },
    };
    const unsupportedService = new EngineOrchestratorService(
      new StubRegistry(unsupportedDefinition),
      new StubClient(),
    );

    await assert.rejects(unsupportedService.cancel("instagram", "job-1"), EngineCapabilityError);
  });

  it("maps actor API job_uid responses and uses the public cancel route", async () => {
    const originalFetch = globalThis.fetch;
    let requestedUrl = "";
    globalThis.fetch = (async (input: string | URL | Request) => {
      requestedUrl = input.toString();
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            job_uid: "ig_job_123",
            status: "cancelled",
            execution_stage: "scraping",
            session_id: "ig-session-2",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const job = await new HttpEngineClient().cancel(definition, "ig_job_123");

      assert.equal(job.jobId, "ig_job_123");
      assert.equal(job.status, "cancelled");
      assert.equal(job.executionStage, "scraping");
      assert.equal(job.sessionId, "ig-session-2");
      assert.equal(
        requestedUrl,
        "http://instagram-engine/api/v1/public/instagram/jobs/ig_job_123/cancel",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("uses the Dokploy Twitter cancel route and X-API-Key contract", async () => {
    const originalFetch = globalThis.fetch;
    let requestedUrl = "";
    let requestedHeaders: Headers | undefined;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      requestedUrl = input.toString();
      requestedHeaders = new Headers(init?.headers);
      return new Response(
        JSON.stringify({
          success: true,
          data: { job_id: "tw_job_123", status: "cancelled" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const job = await new HttpEngineClient().cancel(
        {
          ...definition,
          platform: "twitter",
          displayName: "Twitter/X Engine",
          baseUrl: "http://twitter:8001",
          apiKey: "twitter-key",
          auth: "x-api-key",
          healthPath: "/health",
          sessionPath: "/session",
        },
        "tw_job_123",
      );

      assert.equal(job.jobId, "tw_job_123");
      assert.equal(job.status, "cancelled");
      assert.equal(
        requestedUrl,
        "http://twitter:8001/api/v1/public/twitter/jobs/tw_job_123/cancel",
      );
      assert.equal(requestedHeaders?.get("X-API-Key"), "twitter-key");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("uses the Instagram-specific API key header", async () => {
    const originalFetch = globalThis.fetch;
    let requestedHeaders: Headers | undefined;
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      requestedHeaders = new Headers(init?.headers);
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            job_uid: "ig_job_header",
            status: "queued",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      await new HttpEngineClient().crawl(
        {
          ...definition,
          auth: "custom-header",
          apiKeyHeader: "X-Instagram-API-Key",
        },
        { actor: "keyword_search", params: { keyword: "SIOS" } },
      );

      assert.equal(requestedHeaders?.get("X-Instagram-API-Key"), "test-key");
      assert.equal(requestedHeaders?.get("Authorization"), null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("uses the Instagram admin header for session updates", async () => {
    const originalFetch = globalThis.fetch;
    let requestedUrl = "";
    let requestedHeaders: Headers | undefined;
    let requestedBody = "";
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      requestedUrl = input.toString();
      requestedHeaders = new Headers(init?.headers);
      requestedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            session_active: true,
            cookie_count: 3,
          },
          message: "Instagram cookie session saved",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const session = await new HttpEngineClient().updateSession(
        {
          ...definition,
          auth: "custom-header",
          apiKeyHeader: "X-Instagram-API-Key",
          adminKey: "admin-key",
          adminKeyHeader: "X-Instagram-Admin-Key",
          sessionUpdatePath: "/api/v1/admin/instagram/session/cookies",
        },
        {
          kind: "cookies",
          payload: {
            cookies: [
              { domain: ".instagram.com", name: "sessionid", value: "secret" },
              { domain: ".instagram.com", name: "ds_user_id", value: "123456" },
              { domain: ".instagram.com", name: "csrftoken", value: "csrf" },
            ],
          },
        },
      );

      assert.equal(session.status, "ready");
      assert.equal(requestedUrl, "http://instagram-engine/api/v1/admin/instagram/session/cookies");
      assert.equal(requestedHeaders?.get("X-Instagram-Admin-Key"), "admin-key");
      assert.equal(requestedHeaders?.get("X-Instagram-API-Key"), "test-key");
      assert.match(requestedBody, /sessionid/);
      assert.doesNotMatch(requestedBody, /username|label/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("updates Facebook sessions through the admin cookie endpoint", async () => {
    const originalFetch = globalThis.fetch;
    let requestedUrl = "";
    let requestedHeaders: Headers | undefined;
    let requestedBody = "";
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      requestedUrl = input.toString();
      requestedHeaders = new Headers(init?.headers);
      requestedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            ready: true,
            valid: true,
            cookie_count: 2,
          },
          message: "Facebook session cookies saved",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const session = await new HttpEngineClient().updateSession(
        {
          ...definition,
          platform: "facebook",
          displayName: "Facebook Engine",
          baseUrl: "http://facebook-engine",
          apiKey: "client-key",
          adminKey: "admin-key",
          adminKeyHeader: "X-Facebook-Admin-Key",
          sessionPath: "/api/v1/admin/facebook/session",
          sessionUpdatePath: "/api/v1/admin/facebook/session/cookies",
        },
        {
          kind: "cookies",
          payload: {
            cookies: [
              { domain: ".facebook.com", name: "c_user", value: "user" },
              { domain: ".facebook.com", name: "xs", value: "session" },
            ],
          },
        },
      );

      assert.equal(session.status, "ready");
      assert.equal(requestedUrl, "http://facebook-engine/api/v1/admin/facebook/session/cookies");
      assert.equal(requestedHeaders?.get("X-Facebook-Admin-Key"), "admin-key");
      assert.match(requestedBody, /c_user/);
      assert.match(requestedBody, /xs/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("preserves upstream session validation messages", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          success: false,
          data: {},
          message: "Field cookies harus berupa array dan tidak kosong",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    try {
      await assert.rejects(
        () =>
          new HttpEngineClient().updateSession(
            {
              ...definition,
              platform: "facebook",
              displayName: "Facebook Engine",
              baseUrl: "http://facebook-engine",
              apiKey: "client-key",
              adminKey: "admin-key",
              adminKeyHeader: "X-Facebook-Admin-Key",
              sessionPath: "/api/v1/admin/facebook/session",
              sessionUpdatePath: "/api/v1/admin/facebook/session/cookies",
            },
            { kind: "cookies", payload: { cookies: [] } },
          ),
        (error: unknown) =>
          error instanceof EngineRequestError &&
          error.message.includes("Field cookies harus berupa array dan tidak kosong"),
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("forwards TikTok raw cookie sessions to the backend adapter", async () => {
    const tiktokDefinition: EngineDefinition = {
      platform: "tiktok",
      displayName: "TikTok Engine",
      enabled: true,
      baseUrl: "http://tiktok-engine",
      apiKey: "test-key",
      apiStyle: "canonical-v1",
      auth: "bearer",
      healthPath: "/health",
      sessionPath: "/session",
      integrationStatus: "api-ready",
      capabilities: { crawl: true, status: true, health: true, cancel: true },
    };
    const originalFetch = globalThis.fetch;
    let configured = false;
    const requests: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      requests.push(`${init?.method ?? "GET"} ${input.toString()}`);
      if (init?.method === "POST") configured = true;
      if (init?.method === "DELETE") configured = false;
      return new Response(
        JSON.stringify({
          platform: "tiktok",
          status: configured ? "ready" : "missing",
          ready: configured,
          sessionConfigured: configured,
          message: configured ? "TikTok session ready" : "TikTok session missing",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const client = new HttpEngineClient();

      const saved = await client.updateSession(tiktokDefinition, {
        kind: "cookies",
        payload: {
          cookies: [
            {
              domain: ".tiktok.com",
              name: "sessionid",
              path: "/",
              secure: true,
              value: "dummy-session",
            },
            {
              domain: ".tiktok.com",
              name: "sessionid_ss",
              path: "/",
              secure: true,
              value: "dummy-session-ss",
            },
            {
              domain: ".tiktok.com",
              name: "ttwid",
              path: "/",
              secure: true,
              value: "dummy-ttwid",
            },
          ],
        },
      });

      assert.equal(saved.status, "ready");
      assert.equal(saved.configured, true);

      const status = await client.getSessionStatus(tiktokDefinition);
      assert.equal(status.status, "ready");

      const cleared = await client.clearSession(tiktokDefinition);
      assert.equal(cleared.status, "missing");
      assert.equal(cleared.configured, false);
      assert.deepEqual(requests, [
        "POST http://tiktok-engine/session",
        "GET http://tiktok-engine/session",
        "DELETE http://tiktok-engine/session",
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("does not report stored but invalid TikTok sessions as ready", async () => {
    const tiktokDefinition: EngineDefinition = {
      ...definition,
      platform: "tiktok",
      displayName: "TikTok Engine",
      sessionPath: "/session",
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          status: "missing",
          ready: false,
          sessionConfigured: true,
          message: "Belum ada cookie valid",
          sessions: [
            { id: "tt-1", label: "TikTok 1", status: "invalid", active: false },
            { id: "tt-2", label: "TikTok 2", status: "invalid", active: false },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    try {
      const status = await new HttpEngineClient().getSessionStatus(tiktokDefinition);
      assert.equal(status.configured, true);
      assert.equal(status.status, "invalid");
      assert.equal(status.activeSessionId, null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("normalizes partially verified session pools as degraded", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          status: "degraded",
          sessionConfigured: true,
          sessions: [
            {
              id: "ig-healthy",
              username: "healthy",
              status: "ready",
              active: true,
              verification_status: "verified",
              verified_at: "2026-09-06T00:00:00Z",
              search_status: "cooldown",
              search_failure_count: 1,
              search_cooldown_until: "2026-09-17T08:00:00Z",
              search_verification_message: "Session Instagram ditolak saat pencarian.",
            },
            {
              id: "ig-rejected",
              username: "rejected",
              status: "invalid",
              active: false,
              verification_status: "failed",
              verification_message: "Session Instagram ditolak.",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    try {
      const status = await new HttpEngineClient().getSessionStatus({
        ...definition,
        platform: "instagram",
        displayName: "Instagram Engine",
        sessionPath: "/session",
      });
      assert.equal(status.status, "degraded");
      assert.equal(status.healthySessionCount, 1);
      assert.equal(status.totalSessionCount, 2);
      assert.equal(status.slotLimit, 5);
      assert.equal(status.sessions?.[0]?.verificationStatus, "verified");
      assert.equal(status.sessions?.[0]?.searchStatus, "cooldown");
      assert.equal(status.sessions?.[0]?.searchFailureCount, 1);
      assert.equal(status.sessions?.[0]?.searchCooldownUntil, "2026-09-17T08:00:00Z");
      assert.equal(status.sessions?.[1]?.verificationStatus, "failed");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("does not count a verified login in challenge cooldown as ready", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          status: "invalid",
          sessionConfigured: true,
          sessions: [
            {
              id: "tt-challenged",
              status: "cooldown",
              active: false,
              verification_status: "verified",
              cooldown_until: "2026-09-16T11:00:00Z",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    try {
      const status = await new HttpEngineClient().getSessionStatus({
        ...definition,
        platform: "tiktok",
        displayName: "TikTok Engine",
        sessionPath: "/session",
      });
      assert.equal(status.status, "invalid");
      assert.equal(status.healthySessionCount, 0);
      assert.equal(status.sessions?.[0]?.verificationStatus, "verified");
      assert.equal(status.sessions?.[0]?.status, "cooldown");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("rejects incomplete social cookie payloads before calling an engine", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    try {
      await assert.rejects(
        () =>
          new HttpEngineClient().updateSession(
            {
              ...definition,
              platform: "twitter",
              displayName: "Twitter/X Engine",
              sessionPath: "/session",
            },
            {
              kind: "cookies",
              payload: {
                cookies: [{ domain: ".x.com", name: "auth_token", value: "token" }],
              },
            },
          ),
        (error: unknown) =>
          error instanceof EngineRequestError &&
          error.message.includes("ct0") &&
          error.upstreamStatus === 400,
      );
      assert.equal(fetchCalled, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("rejects expired required cookies before storing them", async () => {
    await assert.rejects(
      () =>
        new HttpEngineClient().updateSession(
          {
            ...definition,
            platform: "twitter",
            displayName: "Twitter/X Engine",
            sessionPath: "/session",
          },
          {
            kind: "cookies",
            payload: {
              cookies: [
                {
                  domain: ".x.com",
                  name: "auth_token",
                  value: "token",
                  expirationDate: 1,
                },
                { domain: ".x.com", name: "ct0", value: "csrf" },
              ],
            },
          },
        ),
      (error: unknown) =>
        error instanceof EngineRequestError && error.message.includes("kedaluwarsa"),
    );
  });

  it("uses the actor result route and normalizes returned items", async () => {
    const originalFetch = globalThis.fetch;
    let requestedUrl = "";
    globalThis.fetch = (async (input: string | URL | Request) => {
      requestedUrl = input.toString();
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            job_id: "ig_job_result",
            actor: "profile_summary",
            status: "completed",
            total_items: 1,
            items: [{ username: "sios" }],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const result = await new HttpEngineClient().getResult(definition, "ig_job_result");

      assert.equal(result.records, 1);
      assert.deepEqual(result.result, [{ username: "sios" }]);
      assert.equal(
        requestedUrl,
        "http://instagram-engine/api/v1/public/instagram/jobs/ig_job_result/result",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("counts nested actor collections instead of the wrapper envelope", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          success: true,
          data: {
            job_id: "ig_nested_result",
            status: "completed",
            // Instagram's actor response is wrapped in a one-element array.
            result: [
              {
                item: {
                  posts: [
                    { shortcode: "one", caption: "kopi dari hati" },
                    { shortcode: "two", caption: "kopi dari hati" },
                    { shortcode: "three", caption: "kopi dari hati" },
                  ],
                },
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    try {
      const result = await new HttpEngineClient().getResult(definition, "ig_nested_result");

      assert.equal(result.records, 3);
      assert.equal(Array.isArray(result.result), true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("uses one canonical collection when an engine exposes aliases", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          data: {
            job_id: "news_alias_result",
            status: "completed",
            result: {
              items: [{ id: "n1" }, { id: "n2" }],
              articles: [{ id: "n1" }, { id: "n2" }],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    try {
      const result = await new HttpEngineClient().getResult(definition, "news_alias_result");

      assert.equal(result.records, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("preserves unavailable health details from a 503 response", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          status: "unavailable",
          scraper: {
            ready: false,
            message: "Add and log in at least one scraper account",
          },
        }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    try {
      const health = await new HttpEngineClient().getHealth(definition);

      assert.equal(health.status, "unavailable");
      assert.deepEqual(health.details, {
        status: "unavailable",
        scraper: {
          ready: false,
          message: "Add and log in at least one scraper account",
        },
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
