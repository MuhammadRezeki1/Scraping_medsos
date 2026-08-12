import { Injectable } from "@nestjs/common";

export type ReportAnalysisStrategy = "small" | "medium" | "large";

export interface ReportAnalysisChunk {
  id: string;
  platform: string;
  sources: Array<Record<string, unknown>>;
  recordCount: number;
  textSize: number;
}

export interface ReportAnalysisPlan {
  strategy: ReportAnalysisStrategy;
  recordCount: number;
  textSize: number;
  platformCount: number;
  stageCount: number;
  chunkSize: number;
  chunks: ReportAnalysisChunk[];
}

@Injectable()
export class ReportAnalysisPlannerService {
  plan(sources: Array<Record<string, unknown>>, stageCount = 4): ReportAnalysisPlan {
    const recordCount = sources.reduce(
      (total, source) => total + this.sourceRecordCount(source),
      0,
    );
    const textSize = this.serializedSize(sources);
    const platforms = new Set(sources.map((source) => this.platform(source)));
    const smallRecordLimit = this.integer("AI_ANALYSIS_SMALL_RECORD_LIMIT", 30, 1, 1_000);
    const smallTextLimit = this.integer("AI_ANALYSIS_SMALL_TEXT_LIMIT", 24_000, 1_000, 1_000_000);
    const largeRecordLimit = this.integer("AI_ANALYSIS_LARGE_RECORD_LIMIT", 300, 10, 10_000);
    const largeTextLimit = this.integer("AI_ANALYSIS_LARGE_TEXT_LIMIT", 160_000, 10_000, 5_000_000);
    const configuredChunkSize = this.integer("AI_ANALYSIS_CHUNK_SIZE", 100, 5, 500);
    const maxChunks = this.integer("AI_ANALYSIS_MAX_CHUNKS", 20, 1, 100);
    const stageWeight = Math.max(1, stageCount / 4);
    const weightedRecords = Math.ceil(recordCount * stageWeight);
    const weightedTextSize = Math.ceil(textSize * stageWeight);
    const strategy: ReportAnalysisStrategy =
      weightedRecords <= smallRecordLimit && weightedTextSize <= smallTextLimit
        ? "small"
        : weightedRecords > largeRecordLimit || weightedTextSize > largeTextLimit
          ? "large"
          : "medium";

    if (strategy === "small") {
      return {
        strategy,
        recordCount,
        textSize,
        platformCount: platforms.size,
        stageCount,
        chunkSize: Math.max(1, recordCount),
        chunks: [
          {
            id: "all-1",
            platform: platforms.size === 1 ? [...platforms][0]! : "cross-platform",
            sources,
            recordCount,
            textSize,
          },
        ],
      };
    }

    // Platform boundaries consume a chunk slot too. Reserve those slots before sizing chunks so
    // every record is retained without exceeding the configured maximum in normal operation.
    const availableRecordSlots = Math.max(1, maxChunks - Math.max(0, platforms.size - 1));
    const chunkSize = Math.max(configuredChunkSize, Math.ceil(recordCount / availableRecordSlots));
    const chunks = this.platformChunks(sources, chunkSize);
    return {
      strategy,
      recordCount,
      textSize,
      platformCount: platforms.size,
      stageCount,
      chunkSize,
      chunks,
    };
  }

  private platformChunks(
    sources: Array<Record<string, unknown>>,
    chunkSize: number,
  ): ReportAnalysisChunk[] {
    const grouped = new Map<string, Array<Record<string, unknown>>>();
    for (const source of sources) {
      const platform = this.platform(source);
      const values = grouped.get(platform) ?? [];
      values.push(source);
      grouped.set(platform, values);
    }

    const chunks: ReportAnalysisChunk[] = [];
    for (const [platform, platformSources] of grouped) {
      let current: Array<Record<string, unknown>> = [];
      let currentRecords = 0;
      const flush = () => {
        if (current.length === 0) return;
        chunks.push({
          id: `${platform}-${chunks.filter((chunk) => chunk.platform === platform).length + 1}`,
          platform,
          sources: current,
          recordCount: currentRecords,
          textSize: this.serializedSize(current),
        });
        current = [];
        currentRecords = 0;
      };

      for (const source of platformSources) {
        for (const part of this.splitSource(source, chunkSize)) {
          const partRecords = this.sourceRecordCount(part);
          if (currentRecords > 0 && currentRecords + partRecords > chunkSize) flush();
          current.push(part);
          currentRecords += partRecords;
        }
      }
      flush();
    }
    return chunks;
  }

  private splitSource(
    source: Record<string, unknown>,
    chunkSize: number,
  ): Array<Record<string, unknown>> {
    const comments = Array.isArray(source.topComments) ? source.topComments : [];
    const commentCapacity = Math.max(1, chunkSize - 1);
    if (comments.length <= commentCapacity) return [source];
    const parts: Array<Record<string, unknown>> = [];
    for (let index = 0; index < comments.length; index += commentCapacity) {
      parts.push({
        ...source,
        topComments: comments.slice(index, index + commentCapacity),
        analysisChunkPart: Math.floor(index / commentCapacity) + 1,
      });
    }
    return parts;
  }

  private sourceRecordCount(source: Record<string, unknown>): number {
    return 1 + (Array.isArray(source.topComments) ? source.topComments.length : 0);
  }

  private platform(source: Record<string, unknown>): string {
    const value = typeof source.platform === "string" ? source.platform.trim().toLowerCase() : "";
    return value || "unknown";
  }

  private serializedSize(value: unknown): number {
    return Buffer.byteLength(JSON.stringify(value), "utf8");
  }

  private integer(name: string, fallback: number, minimum: number, maximum: number): number {
    const parsed = Number(process.env[name] ?? fallback);
    return Number.isFinite(parsed)
      ? Math.min(maximum, Math.max(minimum, Math.trunc(parsed)))
      : fallback;
  }
}
