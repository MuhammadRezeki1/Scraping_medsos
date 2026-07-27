# Scheduler Architecture

Version: 1.0.0

Status: Draft

Author: SIOS Architecture Team

---

# Purpose

This document defines the Scheduler domain architecture of SIOS.

The Scheduler module is responsible for planning, triggering, monitoring, retrying, and managing all automated operations within the platform.

Scheduler is the orchestration layer between Investigation, Runtime, Browser, and Engine.

---

# Objectives

The Scheduler module must provide:

- Job Scheduling
- Job Queue
- Cron Scheduling
- Retry Management
- Job Dispatching
- Queue Monitoring
- Execution History
- Failure Recovery

---

# High Level Architecture

                    Frontend
                        │
                        ▼
                 Core API (NestJS)
                        │
                 Scheduler Module
                        │
        ┌───────────────┼───────────────┐
        ▼               ▼               ▼
  Scheduler Queue   Cron Service   Retry Service
        │               │               │
        └───────────────┼───────────────┘
                        ▼
               Job Dispatcher
                        │
                        ▼
              Engine Orchestrator
                        │
        ┌───────────────┼───────────────┐
        ▼               ▼               ▼
     Runtime        Browser        Engine

---

# Responsibilities

Frontend

- Create Scheduler
- Update Scheduler
- Pause Scheduler
- Resume Scheduler
- Delete Scheduler
- Monitor Queue

Core API

- Validate scheduler
- Execute schedule
- Manage queue
- Dispatch jobs
- Record execution history

Scheduler

- Trigger jobs
- Retry failed jobs
- Execute cron
- Dispatch engine jobs

---

# Scheduler Lifecycle

Created

↓

Scheduled

↓

Queued

↓

Running

↓

Completed

Alternative

Running

↓

Retry

↓

Completed

Alternative

Running

↓

Failed

Alternative

Scheduled

↓

Paused

↓

Resumed

↓

Scheduled

---

# Scheduler Status

CREATED

SCHEDULED

QUEUED

RUNNING

PAUSED

FAILED

COMPLETED

CANCELLED

---

# Scheduler Flow

User

↓

Create Schedule

↓

Validation

↓

Workspace Validation

↓

Permission Validation

↓

Cron Validation

↓

Save Scheduler

↓

Queue

↓

Dispatcher

↓

Engine Orchestrator

↓

Engine

↓

Result

↓

History

---

# Queue Flow

Scheduler

↓

Queue

↓

Priority

↓

Dispatcher

↓

Runtime

↓

Browser

↓

Engine

↓

Completed

---

# Retry Policy

If Engine fails

↓

Retry

Maximum Retry

3

Retry Delay

30 seconds

Exponential Backoff

Enabled

---

# Supported Trigger Types

Cron

Interval

Manual

Webhook

API

Event

Immediate

---

# Cron Examples

Every Minute

* * * * *

Every Hour

0 * * * *

Every Day

0 8 * * *

Every Monday

0 8 * * 1

---

# Execution History

Every execution stores

Execution Id

Scheduler Id

Investigation Id

Runtime Id

Browser Id

Engine Id

Started At

Finished At

Duration

Status

Error Message

---

# Queue Priority

Highest

High

Normal

Low

Lowest

Dispatcher always prioritizes higher priority jobs.

---

# Scheduler Metrics

Collect

Queued Jobs

Running Jobs

Completed Jobs

Failed Jobs

Average Duration

Retry Count

Success Rate

Failure Rate

---

# Database Models

Scheduler

SchedulerExecution

SchedulerHistory

SchedulerQueue

SchedulerRetry

SchedulerLog

---

# API Endpoints

GET

/api/v1/schedulers

GET

/api/v1/schedulers/{id}

POST

/api/v1/schedulers

PUT

/api/v1/schedulers/{id}

DELETE

/api/v1/schedulers/{id}

POST

/api/v1/schedulers/{id}/pause

POST

/api/v1/schedulers/{id}/resume

POST

/api/v1/schedulers/{id}/run

GET

/api/v1/schedulers/{id}/history

GET

/api/v1/schedulers/{id}/queue

GET

/api/v1/schedulers/{id}/metrics

---

# Frontend Responsibilities

Scheduler Dashboard

Display

- Status
- Queue
- Priority
- Cron
- Next Run
- Last Run
- Retry Count
- Success Rate

Actions

- Create
- Edit
- Pause
- Resume
- Execute Now
- Delete

---

# Workspace Isolation

Every Scheduler belongs to one Workspace.

Every execution belongs to one Workspace.

Every queue item belongs to one Workspace.

Cross-workspace execution is forbidden.

---

# RBAC

Owner

View

Administrator

Full Access

Operator

Create

Edit

Execute

Pause

Resume

Analyst

View

Viewer

Read Only

---

# Security

Every Scheduler endpoint requires

JWT Authentication

Workspace Validation

Permission Validation

Audit Logging

Cron expressions must be validated before execution.

---

# Audit Logging

Record

Scheduler Created

Scheduler Updated

Scheduler Deleted

Scheduler Started

Scheduler Paused

Scheduler Resumed

Scheduler Executed

Scheduler Failed

Scheduler Retried

Scheduler Cancelled

---

# Error Handling

Invalid Cron

400 Bad Request

Scheduler Not Found

404 Not Found

Permission Denied

403 Forbidden

Workspace Mismatch

403 Forbidden

Engine Offline

503 Service Unavailable

Runtime Busy

409 Conflict

Queue Full

429 Too Many Requests

---

# Future Extensions

Distributed Scheduler

Cluster Scheduler

Priority Queue

Workflow Builder

Calendar Scheduler

Conditional Scheduler

AI Scheduling

Job Dependencies

Dynamic Queue Balancing

RabbitMQ Integration

Redis Queue

Kubernetes CronJob

---

# Design Principles

Scheduler is the central automation engine of SIOS.

Scheduler never executes crawling directly.

Scheduler only orchestrates jobs.

Execution flow

Scheduler

↓

Queue

↓

Dispatcher

↓

Engine Orchestrator

↓

Runtime

↓

Browser

↓

Engine

↓

Investigation

↓

Evidence

↓

Report

Scheduler must remain stateless.

Execution state is stored in the database.

Queue processing should support horizontal scaling.

RabbitMQ should be used as the message broker.

Redis should be used for queue state and distributed locking.