# Investigation Architecture

Version: 1.0.0

Status: Draft

Author: SIOS Architecture Team

---

# Purpose

This document defines the Investigation domain architecture of SIOS.

Investigation is the primary business entity of the platform.

Every Runtime, Browser Session, Engine Job, Evidence, Timeline, Report, Scheduler, and Alert belongs to an Investigation.

Investigation acts as the orchestration root for all operational activities.

---

# Objectives

The Investigation module must provide:

- Investigation Management
- Investigation Lifecycle
- Evidence Collection
- Timeline Tracking
- Runtime Assignment
- Browser Assignment
- Engine Assignment
- Report Generation
- Audit Trail

---

# High Level Architecture

                  Frontend
                      │
                      ▼
               Core API (NestJS)
                      │
            Investigation Module
                      │
      ┌───────────────┼───────────────┐
      ▼               ▼               ▼
 Timeline        Evidence        Runtime
                                      │
                                      ▼
                                  Browser
                                      │
                                      ▼
                                   Engine
                                      │
                                      ▼
                                   Report

---

# Responsibilities

Frontend

- Create Investigation
- Edit Investigation
- View Timeline
- View Evidence
- Start Investigation
- Pause Investigation
- Resume Investigation
- Cancel Investigation

Core API

- Validation
- Authorization
- Workspace Isolation
- Lifecycle Management
- Investigation Assignment

Runtime

- Execute investigation

Browser

- Execute browsing session

Engine

- Execute crawl jobs

---

# Investigation Lifecycle

Draft

↓

Ready

↓

Running

↓

Paused

↓

Running

↓

Completed

Alternative Flow

Running

↓

Failed

Alternative Flow

Draft

↓

Cancelled

---

# Investigation Status

DRAFT

READY

RUNNING

PAUSED

FAILED

COMPLETED

CANCELLED

---

# Investigation Flow

User

↓

Create Investigation

↓

Validation

↓

Workspace Validation

↓

Permission Validation

↓

Save Investigation

↓

Ready

↓

Assign Runtime

↓

Assign Browser

↓

Assign Engine

↓

Execute

↓

Collect Evidence

↓

Generate Timeline

↓

Generate Report

↓

Completed

---

# Investigation Ownership

Every Investigation belongs to

One Workspace

One Creator

One Runtime

One Browser Session

One Engine Job

Multiple Evidence

Multiple Timeline Events

Multiple Reports

---

# Timeline

Timeline stores every important event.

Examples

Created

Assigned Runtime

Assigned Browser

Assigned Engine

Started

Paused

Resumed

Evidence Added

Evidence Removed

Completed

Cancelled

Failed

---

# Evidence

Evidence stores collected information.

Supported Types

HTML

Screenshot

Image

Video

Profile

Post

Comment

Message

Metadata

JSON

Attachment

---

# Runtime Assignment

One Investigation

↓

One Runtime

Runtime may process multiple investigations sequentially.

---

# Browser Assignment

Investigation

↓

Lease Browser

↓

Browser Runtime

↓

Release Browser

---

# Engine Assignment

Investigation

↓

Engine Orchestrator

↓

Target Engine

↓

Crawler

↓

Result

---

# Report Generation

Investigation

↓

Evidence

↓

Timeline

↓

Analysis

↓

Report

---

# Database Models

Investigation

InvestigationTimeline

Evidence

InvestigationTag

InvestigationNote

InvestigationAttachment

InvestigationAssignment

---

# API Endpoints

GET

/api/v1/investigations

GET

/api/v1/investigations/{id}

POST

/api/v1/investigations

PUT

/api/v1/investigations/{id}

DELETE

/api/v1/investigations/{id}

POST

/api/v1/investigations/{id}/start

POST

/api/v1/investigations/{id}/pause

POST

/api/v1/investigations/{id}/resume

POST

/api/v1/investigations/{id}/cancel

GET

/api/v1/investigations/{id}/timeline

GET

/api/v1/investigations/{id}/evidence

GET

/api/v1/investigations/{id}/reports

---

# Frontend Responsibilities

Investigation Dashboard

Display

- Status
- Runtime
- Browser
- Engine
- Timeline
- Evidence Count
- Report Count
- Created By
- Updated At

Actions

- Create
- Edit
- Duplicate
- Archive
- Start
- Pause
- Resume
- Cancel
- Generate Report

---

# Workspace Isolation

Every Investigation belongs to one Workspace.

Every query MUST filter by workspaceId.

Cross-workspace access is forbidden.

---

# RBAC

Owner

View

Administrator

Full Access

Operator

Create

Update

Start

Pause

Resume

Cancel

Analyst

View

Analyze

Generate Report

Viewer

Read Only

---

# Security

Every endpoint requires

JWT Authentication

Permission Validation

Workspace Validation

Audit Logging

---

# Audit Logging

Record

Investigation Created

Updated

Deleted

Started

Paused

Resumed

Cancelled

Completed

Failed

Evidence Added

Evidence Deleted

Runtime Assigned

Browser Assigned

Engine Assigned

Report Generated

---

# Error Handling

Invalid Investigation

404 Not Found

Permission Denied

403 Forbidden

Workspace Mismatch

403 Forbidden

Runtime Busy

409 Conflict

Browser Busy

409 Conflict

Engine Offline

503 Service Unavailable

---

# Future Extensions

Case Collaboration

Multi Analyst Assignment

AI Investigation Assistant

Evidence Correlation

Graph Relationship

Chain of Custody

Geo Timeline

Entity Resolution

External Intelligence Sources

---

# Design Principles

Investigation is the Aggregate Root of SIOS.

Every operational module must reference an Investigation.

No Runtime, Browser, Engine Job, Evidence, Timeline, or Report may exist without an Investigation.

The Investigation module is the single source of truth for operational workflows.