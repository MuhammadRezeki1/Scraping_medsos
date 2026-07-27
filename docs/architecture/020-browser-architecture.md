# Browser Architecture

Version: 1.0.0

Status: Draft

Author: SIOS Architecture Team

---

# Purpose

This document defines the Browser Management Architecture of SIOS.

The Browser module is responsible for managing all browser instances used by Investigation, Runtime, and Engine services.

The Browser service does not perform crawling directly.

Its responsibility is to provide isolated browser environments for Engine workloads.

---

# Objectives

The Browser module must provide:

- Browser Registry
- Browser Pool
- Browser Leasing
- Browser Health Monitoring
- Browser Session Management
- Browser Configuration
- Browser Metrics
- Browser Recovery

---

# High Level Architecture

                   Frontend
                       │
                       ▼
                Core API (NestJS)
                       │
                Browser Module
                       │
        ┌──────────────┴──────────────┐
        ▼                             ▼
 Browser Registry              Browser Pool
        │                             │
        └──────────────┬──────────────┘
                       ▼
               Browser Runtime
                       │
                       ▼
              Playwright / Chromium

---

# Responsibilities

Frontend

- Display browser status
- Lease browser
- Release browser
- View metrics
- View health

Core API

- Browser CRUD
- Lease validation
- Workspace isolation
- Permission validation

Browser Runtime

- Launch browser
- Close browser
- Restart browser
- Monitor browser

Browser Registry

- Store browser metadata
- Store browser status
- Store ownership
- Store heartbeat

---

# Browser Lifecycle

Browser Registered

↓

Ready

↓

Available

↓

Leased

↓

Busy

↓

Released

↓

Available

↓

Offline

↓

Restart

↓

Ready

---

# Browser States

AVAILABLE

Browser is idle.

LEASED

Assigned to a runtime.

BUSY

Currently executing jobs.

FAILED

Browser crashed.

OFFLINE

Browser unavailable.

RESTARTING

Recovery process.

UNKNOWN

Health not yet determined.

---

# Browser Registry

Every browser stores

- Browser Code
- Name
- Runtime
- Version
- Platform
- Status
- Health
- Workspace
- Current Owner
- Active Session
- Last Heartbeat
- Created At
- Updated At

---

# Browser Pool

The pool manages reusable browser instances.

Responsibilities

- Allocate browser
- Release browser
- Replace failed browser
- Restart browser
- Prevent duplicate lease

---

# Browser Leasing Flow

Frontend

↓

Core API

↓

Permission Validation

↓

Workspace Validation

↓

Lease Browser

↓

Browser Runtime

↓

Browser Locked

↓

Success

---

# Browser Release Flow

Runtime

↓

Release Browser

↓

Registry Update

↓

Browser Available

---

# Browser Health

Each Browser Runtime exposes

GET /health

Response

status

version

uptime

memory

cpu

browserCount

activeSessions

Health Status

ONLINE

DEGRADED

OFFLINE

UNKNOWN

Heartbeat

Every 30 seconds

Offline Timeout

90 seconds

---

# Browser Metrics

Collect

- CPU Usage

- Memory Usage

- Browser Count

- Active Sessions

- Failed Sessions

- Restart Count

- Average Lifetime

---

# Browser Session

Every active browser has

- Session Id
- Browser Id
- Runtime Id
- Investigation Id
- Workspace Id
- Owner
- Started At
- Ended At
- Status

---

# Database Models

Browser

BrowserSession

BrowserHeartbeat

BrowserMetric

BrowserLog

BrowserConfiguration

---

# API Endpoints

GET

/api/v1/browser

Return browser list.

GET

/api/v1/browser/{id}

Return browser detail.

POST

/api/v1/browser

Register browser.

PUT

/api/v1/browser/{id}

Update browser.

DELETE

/api/v1/browser/{id}

Remove browser.

POST

/api/v1/browser/{id}/lease

Lease browser.

POST

/api/v1/browser/{id}/release

Release browser.

GET

/api/v1/browser/{id}/health

Browser health.

GET

/api/v1/browser/{id}/metrics

Browser metrics.

GET

/api/v1/browser/{id}/sessions

Browser sessions.

---

# Frontend Responsibilities

Browser Page

Display

- Browser Status
- Health
- Current Owner
- Runtime
- CPU
- Memory
- Active Sessions

Actions

- Register Browser
- Edit Browser
- Restart Browser
- Lease Browser
- Release Browser

---

# Workspace Isolation

Every browser belongs to one workspace.

Users cannot access browsers outside their workspace.

All queries MUST filter by workspaceId.

---

# RBAC

Administrator

Full Access

Operator

Lease

Release

View

Analyst

View

Viewer

View only

---

# Security

All Browser API endpoints require

JWT Authentication

Workspace Validation

Permission Validation

Audit Logging

Never expose runtime secrets.

---

# Audit Logging

Record

Browser Created

Browser Updated

Browser Deleted

Browser Leased

Browser Released

Browser Restarted

Browser Failed

---

# Error Handling

Browser Offline

Return

503 Service Unavailable

Browser Already Leased

Return

409 Conflict

Browser Not Found

Return

404 Not Found

Permission Denied

Return

403 Forbidden

Workspace Mismatch

Return

403 Forbidden

---

# Future Extensions

Browser Snapshot

Browser Recording

Browser Video

Browser Proxy Rotation

Browser Fingerprint

Browser Profile Management

Browser Extension Management

Browser Cluster

Browser Auto Scaling

Browser Auto Recovery

---

# Design Principles

Browser module is a shared infrastructure service.

Never execute crawling directly inside Browser.

All crawling must be executed through:

Investigation

↓

Runtime

↓

Engine

↓

Browser Runtime

↓

Chromium / Playwright

Browser must remain stateless except for runtime metadata.

The Browser Registry is the single source of truth for browser availability.