import { Injectable } from "@nestjs/common";
import { DashboardRepository } from "./dashboard.repository";

@Injectable()
export class DashboardService {
  constructor(private readonly repository: DashboardRepository) {}

  async overview(workspaceId: string) {
    const data = await this.repository.summary(workspaceId);
    const successRate =
      data.totalInvestigations === 0
        ? 0
        : Math.round((data.completedInvestigations / data.totalInvestigations) * 100);

    return {
      summary: {
        totalInvestigations: data.totalInvestigations,
        investigationsChange: 0,
        activeRuntimes: data.activeRuntimes,
        runtimesChange: 0,
        activeBrowsers: data.activeBrowsers,
        browsersChange: 0,
        successRate,
        successRateChange: 0,
      },
      activity: data.activity.map((event) => ({
        id: event.id,
        type: this.activityType(event.resource),
        title: event.action,
        description: `${event.resource}${event.resourceId ? ` ${event.resourceId}` : ""}`,
        timestamp: event.createdAt.toISOString(),
        status: "info" as const,
      })),
    };
  }

  private activityType(resource: string) {
    const allowed = ["investigation", "runtime", "engine", "browser", "report"] as const;
    return allowed.find((type) => resource.toLowerCase().includes(type)) ?? "investigation";
  }
}
