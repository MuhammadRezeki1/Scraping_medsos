import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SchedulerCoverSource } from "../types/scheduler.types.js";
import { selectSchedulerCoverThumbnails } from "./scheduler-cover-thumbnails.js";

const source = (
  platform: SchedulerCoverSource["platform"],
  id: string,
  commentsCount: number,
  imageUrl: string,
): SchedulerCoverSource => ({
  platform,
  url: `https://example.com/${platform}/${id}`,
  imageUrl,
  commentsCount,
});

describe("selectSchedulerCoverThumbnails", () => {
  it("uses the existing comments ranking and excludes News by type", () => {
    const selected = selectSchedulerCoverThumbnails([
      source("instagram", "low", 4, "https://img.example/ig-low.jpg"),
      source("instagram", "top", 40, "https://img.example/ig-top.jpg"),
      source("tiktok", "top", 30, "https://img.example/tiktok.jpg"),
      source("twitter", "top", 20, "https://img.example/x.jpg"),
    ]);

    assert.deepEqual(
      selected.map((item) => [item.platform, item.commentsCount]),
      [
        ["instagram", 40],
        ["tiktok", 30],
        ["twitter", 20],
      ],
    );
  });

  it("falls back to the next ranked image and keeps the existing order for ties", () => {
    const broken = "https://img.example/top-broken.jpg";
    const tiedFirst = source("instagram", "tie-first", 20, "https://img.example/first.jpg");
    const selected = selectSchedulerCoverThumbnails(
      [
        source("instagram", "top", 30, broken),
        tiedFirst,
        source("instagram", "tie-second", 20, "https://img.example/second.jpg"),
      ],
      new Set([broken]),
    );

    assert.equal(selected[0]?.url, tiedFirst.url);
  });

  it("omits platforms without a valid image", () => {
    const selected = selectSchedulerCoverThumbnails([
      source("instagram", "none", 50, ""),
      source("tiktok", "valid", 10, "/api/v1/media/thumbnails/example.jpg"),
    ]);

    assert.deepEqual(
      selected.map((item) => item.platform),
      ["tiktok"],
    );
  });
});
