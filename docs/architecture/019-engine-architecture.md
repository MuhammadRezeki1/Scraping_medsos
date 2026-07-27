# Engine Architecture

Version: 1.0.0

Status: Draft

---

# Purpose

This document defines the enterprise architecture of the SIOS Engine Platform.

The Engine Platform is responsible for orchestrating all external collection engines while maintaining a centralized registry, health monitoring, security, and workload management.

---

# Architecture

                        Frontend
                            │
                            ▼
                    Core API (NestJS)
                            │
         ┌──────────────────┴──────────────────┐
         │                                     │
         ▼                                     ▼
 Engine Registry                      Engine Orchestrator
         │                                     │
         │                                     │
         ▼                                     ▼
 Engine Heartbeat                    Facebook Engine
 Engine Jobs                         Instagram Engine
 Engine Logs                         Twitter Engine
 Engine Metrics                      TikTok Engine
                                     YouTube Engine
                                     LinkedIn Engine

---

# Responsibilities

Core API

- Authentication
- Authorization
- Workspace Isolation
- Engine Registry
- Engine Configuration
- Credential Management
- Health Aggregation

Engine Orchestrator

- Engine Discovery
- Engine Scheduling
- Crawl Dispatch
- Job Distribution
- Engine Health Check

Source Engine

- Crawling
- Data Collection
- Response Delivery

---

# Engine Registration Flow

Source Engine

↓

Register

↓

Engine Registry

↓

Credential Validation

↓

Workspace Validation

↓

Save Engine

↓

Health Check

↓

Ready

---

# Crawl Flow

Frontend

↓

Core API

↓

Engine Orchestrator

↓

Target Engine

↓

Crawler

↓

Result

↓

Core API

↓

Database

↓

Frontend

---

# Health Monitoring

Every Engine must expose

GET /health

Example Response

{
    status
    version
    uptime
    latency
    activeJobs
}

Health status

ONLINE

DEGRADED

OFFLINE

UNKNOWN

Heartbeat interval

30 seconds

Offline timeout

90 seconds

---

# Engine Registry

Every registered engine stores

- Code
- Name
- Platform
- Type
- Version
- Endpoint
- Health Endpoint
- Workspace
- Status
- Last Heartbeat
- Latency
- Enabled

---

# Engine Metrics

Collect

- CPU

- Memory

- Active Jobs

- Queue Size

- Success Rate

- Failed Jobs

- Average Response Time

---

# Engine Logs

Collect

- Error

- Warning

- Information

- Debug

---

# Security

All Engine communication uses

Engine Credential

API Key

JWT

HTTPS

Credential Hash

Never store plaintext credentials.

---

# Design Rules

Never connect Frontend directly to Source Engine.

Always use

Frontend

↓

Core API

↓

Engine Orchestrator

↓

Source Engine