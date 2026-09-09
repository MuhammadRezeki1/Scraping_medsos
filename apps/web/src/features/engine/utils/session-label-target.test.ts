import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EngineSessionEntry, EngineSessionStatus } from "@sios/engine-contracts";
import { resolveSavedSessionId, sessionUsageLabel } from "./session-label-target.js";

function entry(id: string, updatedAt: string, active = true): EngineSessionEntry {
  return {
    id,
    username: id,
    status: "ready",
    active,
    updatedAt,
  };
}

function status(
  activeSessionId: string | null,
  sessions: EngineSessionEntry[],
): Pick<EngineSessionStatus, "activeSessionId" | "sessions"> {
  return { activeSessionId, sessions };
}

describe("resolveSavedSessionId", () => {
  it("selects the newly appended Twitter slot instead of the first active slot", () => {
    const previous = [entry("twitter-1", "2026-09-09T10:00:00Z")];
    const result = status("twitter-1", [
      previous[0] as EngineSessionEntry,
      entry("twitter-2", "2026-09-09T10:01:00Z"),
    ]);

    assert.equal(resolveSavedSessionId(previous, result), "twitter-2");
  });

  it("selects an existing slot whose save timestamp changed", () => {
    const previous = [
      entry("twitter-1", "2026-09-09T10:00:00Z"),
      entry("twitter-2", "2026-09-09T10:01:00Z"),
    ];
    const result = status("twitter-1", [
      previous[0] as EngineSessionEntry,
      entry("twitter-2", "2026-09-09T10:02:00Z"),
    ]);

    assert.equal(resolveSavedSessionId(previous, result), "twitter-2");
  });

  it("uses the appended pool entry when an engine omits timestamps", () => {
    const previous = [entry("session-1", "")];
    const result = status("session-1", [previous[0] as EngineSessionEntry, entry("session-2", "")]);

    assert.equal(resolveSavedSessionId(previous, result), "session-2");
  });
});

describe("sessionUsageLabel", () => {
  it("uses activeSessionId when a pooled engine omits the default flag", () => {
    assert.equal(sessionUsageLabel(entry("twitter-1", ""), "twitter-1"), "aktif utama");
  });

  it("labels additional active Twitter accounts as active pool members", () => {
    assert.equal(sessionUsageLabel(entry("twitter-2", ""), "twitter-1"), "aktif di pool");
  });

  it("labels an inactive verified slot as a reserve", () => {
    assert.equal(sessionUsageLabel(entry("twitter-3", "", false), "twitter-1"), "siap cadangan");
  });
});
