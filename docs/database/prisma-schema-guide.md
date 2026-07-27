# Prisma Schema Guide

Version: 2.0.0

Status: Active

Author: SIOS Architecture Team

---

# Purpose

This document defines the enterprise Prisma schema used by SIOS.

It serves as the single source of truth for all database entities, relationships, conventions, indexing strategies, and security rules.

All Prisma schema changes MUST follow this document.

Never create tables outside this specification unless explicitly documented.

---

# Database Overview

SIOS uses PostgreSQL as the primary relational database.

Database Name Recommendation

Development

sios_core_dev

Testing

sios_core_test

Production

sios_core_prod

All timestamps use UTC.

---

# Domain Structure

The database is divided into the following domains.

Authentication

Workspace

Investigation

Runtime

Browser

Engine

Report

Scheduler

Monitoring

Alert

Audit

System

---

# Authentication Models

Role

Permission

RolePermission

User

UserWorkspace

ApiKey

Purpose

Authentication

Authorization

RBAC

Workspace Membership

API Authentication

---

# Workspace Models

Workspace

SystemSetting

WorkspacePreference

WorkspaceQuota

Purpose

Workspace isolation

Workspace configuration

Workspace limits

Workspace preferences

---

# Investigation Models

Investigation

InvestigationTimeline

Evidence

InvestigationAssignment

InvestigationAttachment

InvestigationTag

InvestigationNote

Purpose

Investigation lifecycle

Evidence management

Timeline

Assignments

Collaboration

---

# Runtime Models

Runtime

RuntimeHeartbeat

RuntimeMetric

RuntimeJob

RuntimeLog

RuntimeConfiguration

Purpose

Runtime execution

Monitoring

Job management

Health monitoring

---

# Browser Models

Browser

BrowserSession

BrowserHeartbeat

BrowserMetric

BrowserLog

BrowserConfiguration

Purpose

Browser registry

Browser leasing

Browser monitoring

Browser metrics

Browser lifecycle

---

# Engine Models

Engine

EngineConfiguration

EngineCredential

EngineHeartbeat

EngineMetric

EngineJob

EngineLog

Purpose

Engine registry

Engine orchestration

Health monitoring

Metrics

Credential management

Job management

---

# Report Models

Report

ReportVersion

ReportApproval

ReportComment

ReportAttachment

ReportTemplate

ReportExportHistory

Purpose

Report generation

Versioning

Approval workflow

Export history

Collaboration

---

# Scheduler Models

Scheduler

SchedulerHistory

SchedulerExecution

SchedulerQueue

Purpose

Scheduled investigations

Recurring jobs

Execution history

Queue management

---

# Monitoring Models

HealthCheck

SystemMetric

ServiceStatus

Incident

Purpose

Infrastructure monitoring

Health dashboard

Availability tracking

Incident management

---

# Alert Models

Alert

AlertRule

AlertHistory

Notification

NotificationChannel

Purpose

Alert generation

Notification delivery

Alert history

---

# Audit Models

AuditLog

AuditAttachment

Purpose

Security auditing

Compliance

Activity tracking

---

# System Models

SystemSetting

FeatureFlag

ApplicationSetting

Purpose

Application configuration

Feature toggles

Global settings

---

# Entity Relationships

Workspace

↓

Users

↓

Investigations

↓

Runtime

↓

Browser

↓

Engine

↓

Evidence

↓

Report

↓

Audit

Every business entity belongs to one Workspace.

---

# Workspace Rules

Every business table MUST contain

workspaceId

except

Role

Permission

RolePermission

FeatureFlag

ApplicationSetting

Cross-workspace access is forbidden.

---

# Timestamp Rules

Every mutable table MUST contain

createdAt

updatedAt

Optional

deletedAt

lastHeartbeat

lastUsedAt

expiresAt

Never store local timezone.

Always use UTC.

---

# Soft Delete

Use soft delete for

Investigation

Browser

Runtime

Engine

Report

Scheduler

Alert

User

Do not hard delete production business data.

---

# Security Rules

Never store plaintext passwords.

Never store plaintext engine credentials.

Never store plaintext API keys.

Hash all secrets.

Sensitive fields

passwordHash

secretHash

apiKeyHash

refreshTokenHash

credentialHash

---

# Indexing Rules

Every business table MUST index

workspaceId

Every status table MUST index

status

Every timeline table MUST index

createdAt

Every monitoring table MUST index

lastHeartbeat

Every lookup table MUST have unique constraints where applicable.

---

# Naming Convention

Primary Key

id

Foreign Key

entityId

Timestamp

createdAt

updatedAt

deletedAt

Boolean

isActive

isDefault

isArchived

Status

status

Type

type

---

# Prisma Conventions

Always use

@relation

Never duplicate relationships.

Use

onDelete: Cascade

only where cascading deletion is intended.

Use enums whenever status values are fixed.

Use Json only for dynamic structured data.

---

# Migration Rules

Every schema change MUST

Update Prisma Schema

↓

Generate Migration

↓

Generate Prisma Client

↓

Update Seed

↓

Update Documentation

↓

Run Tests

Never modify production schema without migration.

---

# Seed Rules

Seed must create

Roles

Permissions

Administrator

Owner

Operator

Analyst

Viewer

Workspace

Development Users

Engine Registry

Default Browser

Default Runtime

System Settings

Never seed fake Investigation data.

Never seed fake Reports.

Never seed fake Evidence.

---

# Performance Rules

Prefer indexed queries.

Avoid N+1 queries.

Always paginate list endpoints.

Use transactions for multi-table operations.

Use optimistic concurrency where appropriate.

---

# Design Principles

The Prisma schema is the foundation of the SIOS platform.

Every architectural document must map to one or more Prisma models.

Every Prisma model must belong to exactly one business domain.

The database schema must remain normalized, secure, scalable, and maintainable.

This document is the authoritative reference for all future Prisma schema evolution.

---

# Implementation Status

The enterprise domain schema was implemented in
`apps/api/prisma/schema.prisma` by migrations
`20260723021500_enterprise_domains` and
`20260723031500_password_reset_tokens`.

The resulting model-to-API-to-frontend mapping is recorded in
`docs/ENTERPRISE_IMPLEMENTATION_REPORT.md`.
