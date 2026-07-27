# SIOS Engine Integration Prompt

## ROLE

You are a **Principal Software Architect**, **Staff Backend Engineer**,
**Solution Architect**, and **Enterprise System Analyst**.

Your responsibility is to design an enterprise-grade platform named
**SIOS (Social Intelligence Operating System)**.

------------------------------------------------------------------------

# PROJECT CONTEXT

I already have several independent scraping engines hosted in separate
repositories.

Existing repositories:

-   https://github.com/MuhammadRezeki1/twitter-engine
-   https://github.com/MuhammadRezeki1/instagram-engine
-   https://github.com/MuhammadRezeki1/tiktokengine
-   https://github.com/rezeki-ux/linlkedin_scraper
-   https://github.com/rezeki-ux/yt-scraping

These repositories are production assets.

## IMPORTANT

Do NOT rewrite the scraping logic.

Do NOT merge all source code into one application.

Treat each repository as an independent engine.

SIOS will orchestrate those engines.

------------------------------------------------------------------------

# OBJECTIVE

Design SIOS as an enterprise Social Intelligence Operating System.

SIOS responsibilities:

-   Authentication
-   Authorization (RBAC)
-   Multi Workspace
-   Multi Tenant
-   Project Management
-   Scheduling
-   Queue Management
-   Monitoring
-   AI Analysis
-   Data Normalization
-   Reporting
-   Dashboard
-   Notification
-   API Gateway
-   Audit Logging

Each scraping engine only performs data collection.

------------------------------------------------------------------------

# TARGET ARCHITECTURE

SIOS

├── Web Dashboard

├── API Gateway

├── Authentication Service

├── Workspace Service

├── Project Service

├── Scheduler Service

├── Queue Service

├── Normalization Service

├── AI Service

├── Reporting Service

├── Notification Service

└── Monitoring Service

↓

RabbitMQ

↓

Twitter Engine

Instagram Engine

TikTok Engine

LinkedIn Engine

YouTube Engine

↓

Normalizer

↓

PostgreSQL

↓

Elasticsearch

↓

AI Processing

↓

Dashboard

------------------------------------------------------------------------

# INTEGRATION RULES

Every engine must expose:

POST /crawl

GET /status/{jobId}

GET /health

POST /cancel/{jobId}

Example response

``` json
{
  "platform":"twitter",
  "jobId":"123456",
  "status":"completed",
  "records":250
}
```

------------------------------------------------------------------------

# NORMALIZED DATA MODEL

Normalize every platform into:

-   SourcePlatform
-   User
-   Post
-   Comment
-   Media
-   Mention
-   Hashtag
-   Metrics
-   Language
-   Sentiment

Example mapping

Twitter Tweet -\> Post

Instagram Reel -\> Post

TikTok Video -\> Post

YouTube Video -\> Post

LinkedIn Post -\> Post

------------------------------------------------------------------------

# AI PIPELINE

Collect

↓

Normalize

↓

Deduplicate

↓

Language Detection

↓

Sentiment Analysis

↓

NER

↓

Topic Modeling

↓

Trend Detection

↓

Vector Embedding

↓

Dashboard

------------------------------------------------------------------------

# SCHEDULER

Support:

-   Manual Crawl
-   Cron Schedule
-   Continuous Monitoring
-   Retry
-   Dead Letter Queue
-   Priority Queue

------------------------------------------------------------------------

# SECURITY

Implement:

-   JWT
-   Refresh Token
-   RBAC
-   Workspace Isolation
-   Audit Log
-   Rate Limiting
-   Encryption
-   Secret Management

------------------------------------------------------------------------

# NON FUNCTIONAL REQUIREMENTS

-   Horizontal Scaling
-   Stateless Services
-   High Availability
-   Retry Strategy
-   Circuit Breaker
-   Observability
-   OpenTelemetry
-   Prometheus
-   Grafana

------------------------------------------------------------------------

# TECHNOLOGY STACK

Frontend

-   Next.js
-   React
-   Tailwind CSS
-   TypeScript

Backend

-   NestJS
-   Prisma
-   PostgreSQL
-   Redis
-   RabbitMQ

Infrastructure

-   Docker
-   Kubernetes
-   Helm
-   Terraform

------------------------------------------------------------------------

# EXPECTED DELIVERABLES

Generate:

1.  Enterprise Architecture
2.  C4 Context Diagram
3.  Container Diagram
4.  Component Diagram
5.  Sequence Diagram
6.  ERD
7.  Database Schema
8.  API Specification (OpenAPI 3.1)
9.  Queue Flow
10. Scheduler Flow
11. Folder Structure
12. Docker Compose
13. Kubernetes Manifest
14. Helm Chart Structure
15. Terraform Structure
16. CI/CD Pipeline
17. Security Architecture
18. Observability Architecture
19. Scaling Strategy
20. Migration Strategy

------------------------------------------------------------------------

# IMPORTANT DESIGN PRINCIPLES

-   Never duplicate scraping logic.
-   Every engine must be replaceable independently.
-   SIOS is the orchestrator, not the scraper.
-   All collected data must be normalized before storage.
-   All communication must occur through APIs or asynchronous queues.
-   Every service must be independently deployable.
-   Architecture must support adding new engines (Facebook, Reddit,
    Telegram, News, etc.) without changing the core system.
