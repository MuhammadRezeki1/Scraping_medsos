# Observability Specification

**Document ID** : SIOS-ARCH-010

**Version** : 1.0.0

**Status** : Draft

**Author** : SIOS Team

---

# Revision History

| Version | Date | Author | Description |
|----------|------|--------|-------------|
|1.0.0|YYYY-MM-DD|SIOS Team|Initial Draft|

---

# Table of Contents

1. Purpose
2. Goals
3. Scope
4. Observability Architecture
5. Design Principles
6. Telemetry Model
7. Metrics
8. Logging
9. Distributed Tracing
10. OpenTelemetry
11. Prometheus
12. Grafana
13. Loki
14. Jaeger
15. AlertManager
16. Dashboard
17. Health Monitoring
18. SLI
19. SLO
20. SLA
21. Capacity Planning
22. Business Rules
23. Architecture Decision Record

---

# 1. Purpose

Dokumen ini mendefinisikan standar Observability pada Browser Runtime Platform SIOS.

Observability memastikan seluruh komponen platform dapat dimonitor, ditelusuri, dianalisis, dan diinvestigasi secara real-time maupun historis.

---

# 2. Goals

Platform Observability dirancang untuk:

- Real-time Monitoring
- Distributed Tracing
- Centralized Logging
- Metrics Collection
- Alerting
- Capacity Planning
- Incident Investigation
- Root Cause Analysis
- Performance Analysis
- SLA Monitoring

---

# 3. Scope

Mencakup seluruh komponen berikut.

- Runtime Service
- Browser Runtime
- Runtime SDK
- Engine Registry
- Scheduler
- Queue Worker
- RabbitMQ
- PostgreSQL
- Redis
- AI Worker
- API Gateway
- Kubernetes Cluster

---

# 4. Observability Architecture

```text
                    Browser Runtime
                           │
                           ▼
                    OpenTelemetry SDK
                           │
      ┌────────────────────┼────────────────────┐
      ▼                    ▼                    ▼
   Metrics              Logs               Traces
      │                    │                    │
      ▼                    ▼                    ▼
 Prometheus             Loki               Jaeger
      │                    │                    │
      └──────────────┬─────┴────────────────────┘
                     ▼
                 Grafana
                     │
                     ▼
              AlertManager
```

---

# 5. Design Principles

OBS-001

Everything is Observable.

---

OBS-002

Structured Logging Only.

---

OBS-003

Metrics First.

---

OBS-004

Distributed Tracing Enabled.

---

OBS-005

Correlation ID Required.

---

OBS-006

Alert Only Actionable Events.

---

OBS-007

Low Overhead Telemetry.

---

# 6. Telemetry Model

Seluruh Service menghasilkan tiga jenis Telemetry.

```text
Metrics

↓

Logs

↓

Traces
```

Ketiga data tersebut harus memiliki Correlation ID yang sama.

---

# 7. Metrics

Metrics digunakan untuk mengukur performa sistem.

Jenis Metrics.

- Counter
- Gauge
- Histogram
- Summary

---

## Runtime Metrics

- Active Runtime
- Ready Runtime
- Busy Runtime
- Failed Runtime
- Restart Count
- Runtime Uptime

---

## Browser Metrics

- Browser Created
- Browser Active
- Browser Idle
- Browser Busy
- Browser Crash
- Browser Restart

---

## Context Metrics

- Context Created
- Context Active
- Context Closed

---

## Page Metrics

- Open Page
- Closed Page
- Navigation Time
- Page Load Time

---

## Lease Metrics

- Lease Active
- Lease Expired
- Lease Renew
- Lease Timeout

---

## Queue Metrics

- Queue Depth
- Publish Rate
- Consume Rate
- Retry Count
- DLQ Count

---

## API Metrics

- Request Count
- Response Time
- Error Rate
- Throughput

---

## Database Metrics

- Query Count
- Query Duration
- Active Connection
- Transaction Count

---

## AI Metrics

- AI Request
- AI Success
- AI Failed
- Processing Duration

---

# 8. Logging

Semua Log harus menggunakan Structured JSON.

Contoh.

```json
{
  "timestamp":"...",
  "level":"INFO",
  "service":"runtime-service",
  "workspaceId":"...",
  "correlationId":"...",
  "event":"BrowserAcquired",
  "message":"Browser acquired successfully"
}
```

---

## Log Levels

```text
TRACE

DEBUG

INFO

WARN

ERROR

FATAL
```

---

## Mandatory Log Fields

- timestamp
- level
- service
- environment
- workspaceId
- correlationId
- requestId
- hostname
- message

---

# 9. Distributed Tracing

Semua Request wajib menghasilkan Trace.

```text
Client

↓

API Gateway

↓

Runtime API

↓

RabbitMQ

↓

Engine

↓

AI Worker

↓

Database
```

Seluruh Span menggunakan Correlation ID yang sama.

---

# 10. OpenTelemetry

OpenTelemetry menjadi standar Telemetry Platform.

Digunakan untuk:

- Metrics
- Logs
- Traces

Seluruh Service wajib menggunakan OpenTelemetry SDK.

---

# 11. Prometheus

Prometheus digunakan sebagai Metrics Database.

Prometheus melakukan scraping terhadap:

- Runtime Service
- Engine
- PostgreSQL
- Redis
- RabbitMQ
- Kubernetes
- Node Exporter

Interval scraping.

```text
15 Seconds
```

---

# 12. Grafana

Grafana digunakan sebagai Dashboard.

Dashboard minimal.

- Runtime Dashboard
- Browser Dashboard
- Queue Dashboard
- Database Dashboard
- Infrastructure Dashboard
- AI Dashboard
- Security Dashboard

---

# 13. Loki

Seluruh Log dikirim ke Loki.

Retention Default.

```text
30 Days
```

Semua Log dapat difilter berdasarkan.

- Service
- Workspace
- Runtime
- Correlation ID
- Log Level

---

# 14. Jaeger

Jaeger digunakan untuk Distributed Tracing.

Setiap Trace memiliki.

- Trace ID
- Span ID
- Parent Span
- Duration
- Status
- Service Name

---

# 15. AlertManager

Alert dikirim apabila terjadi.

- Runtime Down
- Browser Crash
- Queue Overflow
- High CPU
- High Memory
- Database Down
- Redis Down
- RabbitMQ Down
- API Error Rate
- AI Worker Failed

---

# 16. Dashboard

Dashboard Runtime.

- Runtime Status
- Browser Status
- Runtime Health
- Runtime Restart
- CPU Usage
- Memory Usage

Dashboard Queue.

- Queue Length
- Retry
- DLQ
- Publish Rate
- Consume Rate

Dashboard API.

- Request Rate
- Error Rate
- Latency
- Throughput

Dashboard AI.

- Success Rate
- Processing Time
- Queue Length

---

# 17. Health Monitoring

Endpoint.

```text
/health

/ready

/live

/metrics
```

Health Status.

```text
HEALTHY

DEGRADED

UNHEALTHY
```

---

# 18. SLI (Service Level Indicator)

Runtime Availability

Browser Availability

API Latency

Queue Processing Time

Database Availability

RabbitMQ Availability

AI Processing Success

Job Success Rate

---

# 19. SLO (Service Level Objective)

| Metric | Target |
|---------|---------|
|API Availability|99.9%|
|Runtime Availability|99.9%|
|Browser Availability|99.5%|
|Queue Delivery|99.99%|
|API Latency P95|<300 ms|
|Acquire Browser|<2 s|
|Queue Retry|<1%|
|DLQ Rate|<0.1%|
|Job Success|>99%|

---

# 20. SLA

| Service | SLA |
|----------|------|
|Runtime API|99.9%|
|RabbitMQ|99.9%|
|Redis|99.9%|
|PostgreSQL|99.95%|
|Engine Registry|99.9%|

---

# 21. Capacity Planning

Monitoring dilakukan terhadap.

- CPU
- Memory
- Disk
- Network
- Browser Count
- Runtime Count
- Queue Size
- Worker Count

Auto Scaling dipicu berdasarkan.

- CPU > 70%
- Memory > 75%
- Queue Length
- Browser Utilization

---

# 22. Business Rules

OBS-001

Seluruh Service wajib mengirim Metrics.

---

OBS-002

Seluruh Service wajib menghasilkan Structured Log.

---

OBS-003

Seluruh Request wajib memiliki Correlation ID.

---

OBS-004

Seluruh Service wajib menggunakan OpenTelemetry.

---

OBS-005

Seluruh Dashboard dibuat di Grafana.

---

OBS-006

Seluruh Log dikirim ke Loki.

---

OBS-007

Seluruh Trace dikirim ke Jaeger.

---

OBS-008

Seluruh Metrics dikirim ke Prometheus.

---

OBS-009

Alert hanya dikirim untuk kondisi yang membutuhkan tindakan (Actionable Alert).

---

OBS-010

Setiap Incident harus dapat ditelusuri menggunakan Correlation ID.

---

# 23. Architecture Decision Record

ADR-OBS-001

OpenTelemetry dipilih sebagai standar Telemetry.

---

ADR-OBS-002

Prometheus menjadi Metrics Database.

---

ADR-OBS-003

Grafana menjadi Dashboard Platform.

---

ADR-OBS-004

Loki menjadi Centralized Logging Platform.

---

ADR-OBS-005

Jaeger menjadi Distributed Tracing Platform.

---

ADR-OBS-006

AlertManager menjadi Alerting Platform.

---

ADR-OBS-007

Structured JSON Logging menjadi standar seluruh Service.

---

ADR-OBS-008

Correlation ID menjadi mekanisme utama untuk Distributed Tracing.

---

ADR-OBS-009

Observability menjadi komponen mandatory pada setiap Service dan Engine.

---

# End of Document

**Document Status:** Draft v1.0.0

Dokumen ini menjadi standar implementasi Observability untuk seluruh komponen Browser Runtime Platform SIOS.

---

# 24. Metrics Catalog

Seluruh Metrics mengikuti Prometheus Naming Convention.

Format:

```text
<domain>_<resource>_<metric>_<unit>
```

Contoh:

```text
runtime_active_total

runtime_ready_total

runtime_restart_total

browser_active_total

browser_idle_total

browser_busy_total

browser_crash_total

browser_restart_total

browser_launch_duration_seconds

browser_memory_bytes

browser_cpu_percent

lease_active_total

lease_expired_total

lease_timeout_total

lease_renew_total

context_active_total

page_active_total

page_navigation_duration_seconds

job_created_total

job_started_total

job_completed_total

job_failed_total

job_retry_total

job_timeout_total

queue_publish_total

queue_consume_total

queue_retry_total

queue_dlq_total

queue_depth

api_request_total

api_response_duration_seconds

api_error_total

database_connection_total

database_query_duration_seconds

redis_connection_total

rabbitmq_connection_total

ai_request_total

ai_completed_total

ai_failed_total

ai_processing_duration_seconds
```

---

# 25. Metric Types

| Metric | Type |
|----------|------|
|Counter|Jumlah Event|
|Gauge|Nilai Saat Ini|
|Histogram|Distribusi Durasi|
|Summary|Persentil|

---

# 26. Log Catalog

Semua Service wajib menghasilkan Log berikut.

| Event | Level |
|---------|---------|
|Application Started|INFO|
|Application Stopped|INFO|
|Runtime Ready|INFO|
|Browser Acquired|INFO|
|Browser Released|INFO|
|Lease Renewed|INFO|
|Queue Retry|WARN|
|Queue DLQ|ERROR|
|Browser Crash|ERROR|
|Runtime Crash|ERROR|
|Database Error|ERROR|
|Redis Error|ERROR|
|RabbitMQ Error|ERROR|
|Unexpected Error|FATAL|

---

# 27. Log Structure

Seluruh Log wajib mengikuti schema berikut.

```json
{
  "timestamp": "",
  "level": "",
  "service": "",
  "environment": "",
  "hostname": "",
  "workspaceId": "",
  "runtimeId": "",
  "browserId": "",
  "correlationId": "",
  "requestId": "",
  "message": "",
  "duration": 0
}
```

---

# 28. Trace Catalog

Span minimal.

| Service | Span |
|---------|------|
|API Gateway|Incoming Request|
|Runtime API|Acquire Browser|
|Runtime SDK|Acquire Runtime|
|Runtime Kernel|Launch Browser|
|RabbitMQ|Publish Event|
|RabbitMQ|Consume Event|
|Engine|Execute Job|
|Database|Execute Query|
|Redis|Read Cache|
|AI Worker|AI Processing|

---

# 29. Trace Attributes

Minimal Attribute.

- traceId
- spanId
- parentSpanId
- service
- operation
- workspaceId
- runtimeId
- browserId
- correlationId
- duration
- status

---

# 30. Golden Signals

Monitoring mengikuti Google SRE Golden Signals.

## Latency

- API Response Time
- Browser Launch Time
- Queue Processing Time

---

## Traffic

- Request Rate
- Queue Publish Rate
- Queue Consume Rate

---

## Errors

- API Error
- Browser Crash
- Runtime Failure
- Job Failed

---

## Saturation

- CPU
- Memory
- Queue Length
- Browser Utilization

---

# 31. RED Method

Semua HTTP Service wajib dimonitor menggunakan RED.

Rate

Jumlah Request.

Errors

Jumlah Error.

Duration

Waktu Response.

---

# 32. USE Method

Infrastructure menggunakan USE Method.

Utilization

CPU

Memory

Disk

---

Saturation

Queue

Thread

Browser Pool

---

Errors

Hardware

Container

Runtime

---

# 33. Alert Severity

Empat Level Alert.

```text
INFO

WARNING

CRITICAL

EMERGENCY
```

---

# 34. Alert Catalog

| Alert | Warning | Critical |
|---------|---------|----------|
|CPU Usage|80%|90%|
|Memory Usage|85%|95%|
|Disk Usage|80%|90%|
|Browser Crash Rate|3%|5%|
|Queue Length|5.000|10.000|
|DLQ Count|1|10|
|API Error Rate|2%|5%|
|Runtime Restart|5/hour|10/hour|
|Database Connection|80%|95%|
|Redis Memory|80%|90%|

---

# 35. Dashboard Specification

## Runtime Dashboard

Panel:

- Runtime Ready
- Runtime Busy
- Runtime Failed
- Browser Active
- Browser Idle
- Browser Crash
- Runtime Restart
- CPU
- Memory

---

## API Dashboard

Panel:

- Request Rate
- Error Rate
- Response Time
- Throughput
- Active Request

---

## Queue Dashboard

Panel:

- Queue Depth
- Publish Rate
- Consume Rate
- Retry Rate
- DLQ Count

---

## Database Dashboard

Panel:

- Active Connection
- Slow Query
- Query Duration
- Deadlock
- Transaction

---

## AI Dashboard

Panel:

- Request
- Success
- Failed
- Processing Time
- Queue Length

---

# 36. Monitoring Matrix

| Component | Metrics | Logs | Trace | Health |
|------------|---------|------|--------|---------|
|Runtime Service|✓|✓|✓|✓|
|Runtime SDK|✓|✓|✓|✓|
|Engine|✓|✓|✓|✓|
|RabbitMQ|✓|✓|-|✓|
|Redis|✓|✓|-|✓|
|PostgreSQL|✓|✓|-|✓|
|AI Worker|✓|✓|✓|✓|
|Scheduler|✓|✓|✓|✓|
|API Gateway|✓|✓|✓|✓|

---

# 37. Log Retention Policy

| Data | Retention |
|---------|-----------|
|Application Log|30 Hari|
|Audit Log|365 Hari|
|Security Log|365 Hari|
|Metrics|90 Hari|
|Trace|14 Hari|
|DLQ|30 Hari|

---

# 38. Sampling Strategy

Development

```text
100%
```

---

Staging

```text
50%
```

---

Production

```text
10%
```

Critical Error selalu direkam 100%.

---

# 39. Incident Response Flow

```text
Alert Triggered

↓

AlertManager

↓

On Call Engineer

↓

Investigation

↓

Root Cause Analysis

↓

Mitigation

↓

Recovery

↓

Post Mortem
```

---

# 40. Runbook Requirement

Setiap Alert wajib memiliki Runbook.

Minimal berisi.

- Problem
- Impact
- Root Cause
- Verification
- Recovery Step
- Escalation
- Owner

---

# 41. Capacity Forecast

Monitoring dilakukan terhadap.

- Runtime Growth
- Browser Growth
- Queue Growth
- Storage Growth
- AI Usage
- Workspace Growth

Forecast dilakukan setiap bulan.

---

# 42. Security Monitoring

Monitoring khusus Security.

- Failed Login
- Permission Change
- Token Expired
- API Abuse
- Suspicious Activity
- Profile Access
- Browser Hijack Attempt
- Secret Access

---

# 43. Compliance

Seluruh aktivitas Observability harus memenuhi.

- Audit Trail
- Data Retention
- Workspace Isolation
- Encryption in Transit
- Encryption at Rest

---

# 44. Operational Checklist

Sebelum Production.

- Metrics tersedia
- Log tersedia
- Trace tersedia
- Dashboard tersedia
- Alert tersedia
- Runbook tersedia
- Health Endpoint tersedia
- OpenTelemetry aktif
- Prometheus Scraping berhasil
- Grafana Dashboard diverifikasi

---

# 45. Final Business Rules

OBS-045-001

Seluruh Service wajib mengirim Metrics, Logs, dan Traces.

---

OBS-045-002

Seluruh Telemetry wajib menggunakan Correlation ID yang sama.

---

OBS-045-003

Structured JSON Logging wajib digunakan oleh seluruh Service.

---

OBS-045-004

Tidak diperbolehkan Logging Password, Session Cookie, Access Token, OAuth Token, API Key, maupun data sensitif lainnya.

---

OBS-045-005

Seluruh Dashboard harus diperbarui ketika terdapat penambahan Service baru.

---

OBS-045-006

Seluruh Alert wajib memiliki Runbook.

---

OBS-045-007

Seluruh Incident wajib memiliki Post Mortem.

---

OBS-045-008

Monitoring harus mampu mendeteksi kegagalan Runtime, Browser, Queue, Database, Redis, RabbitMQ, dan AI Worker secara real-time.

---

OBS-045-009

Observability merupakan komponen wajib (mandatory) bagi seluruh Service, Engine, SDK, dan Runtime Platform.

---

OBS-045-010

Seluruh implementasi Observability harus mengikuti spesifikasi pada dokumen ini.

---

# End of Document

**Document Status:** Draft v1.0.0

Dokumen ini menjadi **Single Source of Truth** untuk implementasi Metrics, Logging, Distributed Tracing, Monitoring, Alerting, dan Incident Response pada Browser Runtime Platform SIOS.


---

# 46. Telemetry Standards

Seluruh Service wajib mengirim Telemetry menggunakan standar berikut.

| Item | Standard |
|------|----------|
|Metrics|OpenTelemetry Metrics|
|Logs|OpenTelemetry Logs|
|Trace|OpenTelemetry Trace|
|Transport|OTLP gRPC|
|Encoding|Protocol Buffers|
|Time|UTC ISO-8601|

---

# 47. Metric Label Convention

Seluruh Metric wajib menggunakan Label yang konsisten.

Mandatory Label.

```text
service

environment

workspace

runtime

browser

engine

node

instance

version
```

Contoh.

```text
runtime_active_total{

service="runtime-service",

environment="production",

workspace="workspace-a"

}
```

Label tidak boleh digunakan untuk nilai yang memiliki Cardinality sangat tinggi seperti User ID, Session ID, atau Request ID.

---

# 48. Log Correlation Standard

Seluruh Log harus dapat ditelusuri menggunakan informasi berikut.

```text
Trace ID

↓

Correlation ID

↓

Request ID

↓

Workspace ID

↓

Runtime ID

↓

Browser ID
```

Seluruh Service wajib meneruskan Correlation ID ke Service berikutnya.

---

# 49. Disaster Recovery Monitoring

Monitoring wajib mampu mendeteksi.

- Node Failure
- Runtime Failure
- Browser Failure
- Database Replication Failure
- RabbitMQ Cluster Failure
- Redis Replication Failure
- Kubernetes Node Failure
- Persistent Volume Failure

Seluruh kegagalan harus menghasilkan Alert otomatis.

---

# 50. Performance Baseline

Target performa awal.

| Component | Target |
|-----------|---------|
|API P95|<300 ms|
|Acquire Browser|<2 s|
|Create Context|<500 ms|
|Open Page|<1 s|
|Publish Event|<100 ms|
|Consume Event|<100 ms|
|Database Query|<50 ms|
|Redis Query|<10 ms|

Baseline digunakan sebagai acuan Capacity Planning dan Performance Regression.

---

# 51. Observability Maturity Level

Platform Observability mengikuti tingkat kematangan berikut.

Level 1

Infrastructure Monitoring

---

Level 2

Application Metrics

---

Level 3

Centralized Logging

---

Level 4

Distributed Tracing

---

Level 5

SLI/SLO Monitoring

---

Level 6

Predictive Monitoring

---

Level 7

Self-Healing Platform

Target Browser Runtime Platform adalah mencapai **Level 7**.

---

# 52. Glossary

| Term | Description |
|------|-------------|
|Metric|Data numerik yang diukur secara periodik|
|Log|Catatan aktivitas sistem|
|Trace|Jejak eksekusi lintas service|
|Span|Satu unit pekerjaan dalam Trace|
|Correlation ID|Identitas request lintas service|
|Trace ID|Identitas Distributed Trace|
|SLI|Service Level Indicator|
|SLO|Service Level Objective|
|SLA|Service Level Agreement|
|DLQ|Dead Letter Queue|
|OTLP|OpenTelemetry Protocol|

---

# End of Document

**Document Status:** Approved for Implementation

Dokumen ini menjadi acuan implementasi Observability untuk seluruh Browser Runtime Platform SIOS dan menjadi **Single Source of Truth** bagi implementasi Metrics, Logging, Distributed Tracing, Dashboard, Alerting, Capacity Planning, Incident Response, dan SRE Monitoring.