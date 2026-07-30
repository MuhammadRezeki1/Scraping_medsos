import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule } from "@nestjs/jwt";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { join } from "node:path";
import { AppController } from "./app.controller";
import { JwtAuthGuard } from "./common/guards/jwt-auth.guard";
import { PermissionGuard } from "./common/guards/permission.guard";
import { WorkspaceGuard } from "./common/guards/workspace.guard";
import { DatabaseModule } from "./database/database.module";
import { AuditModule } from "./modules/audit/audit.module";
import { AlertModule } from "./modules/alert/alert.module";
import { AuthModule } from "./modules/auth/auth.module";
import { BrowserModule } from "./modules/browser/browser.module";
import { DashboardModule } from "./modules/dashboard/dashboard.module";
import { EngineModule } from "./modules/engine/engine.module";
import { InvestigationModule } from "./modules/investigation/investigation.module";
import { MonitoringModule } from "./modules/monitoring/monitoring.module";
import { ReportModule } from "./modules/report/report.module";
import { RuntimeModule } from "./modules/runtime/runtime.module";
import { SchedulerModule } from "./modules/scheduler/scheduler.module";
import { SettingsModule } from "./modules/settings/settings.module";
import { WorkspaceModule } from "./modules/workspace/workspace.module";

const isProduction = process.env.NODE_ENV === "production";
const jwtSecret = process.env.JWT_SECRET ?? (isProduction ? "" : "development-only-change-me");

if (!jwtSecret) {
  throw new Error("JWT_SECRET is required in production");
}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [join(__dirname, "../../../.env"), "../../.env", ".env"],
    }),
    ThrottlerModule.forRoot([
      {
        name: "default",
        ttl: 60_000,
        limit: 120,
        blockDuration: 60_000,
      },
    ]),
    JwtModule.register({ global: true, secret: jwtSecret }),
    DatabaseModule,
    AuditModule,
    AlertModule,
    AuthModule,
    DashboardModule,
    InvestigationModule,
    MonitoringModule,
    RuntimeModule,
    SchedulerModule,
    BrowserModule,
    EngineModule,
    ReportModule,
    SettingsModule,
    WorkspaceModule,
  ],
  controllers: [AppController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: WorkspaceGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
})
export class AppModule {}
