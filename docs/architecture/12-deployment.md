# Deployment Architecture Specification

**Document ID** : SIOS-ARCH-012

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
4. Deployment Architecture
5. Environment Strategy
6. Docker Architecture
7. Container Standards
8. Docker Compose
9. Image Registry
10. Configuration Management
11. Secret Management
12. Storage Strategy
13. Networking
14. Business Rules
15. Architecture Decision Record

---

# 1. Purpose

Dokumen ini mendefinisikan Deployment Architecture untuk seluruh komponen Browser Runtime Platform SIOS.

Deployment Architecture menjadi acuan implementasi pada Development, Staging, dan Production Environment.

---

# 2. Goals

Deployment dirancang untuk.

- Scalability
- High Availability
- Fault Tolerance
- Horizontal Scaling
- Zero Downtime Deployment
- Infrastructure as Code
- Containerization
- Kubernetes Native Deployment
- Cloud Ready

---

# 3. Scope

Deployment mencakup seluruh komponen.

- API Gateway
- Runtime API
- Runtime SDK
- Runtime Operator
- Browser Runtime
- Engine
- RabbitMQ
- PostgreSQL
- Redis
- AI Worker
- Dashboard
- Monitoring Stack

---

# 4. Deployment Architecture

```text
                Internet
                    │
                    ▼
              Load Balancer
                    │
                    ▼
               API Gateway
                    │
     ┌──────────────┼──────────────┐
     ▼              ▼              ▼
 Runtime API     Dashboard      AI Worker
     │
     ▼
 RabbitMQ
     │
     ▼
 Runtime Operator
     │
     ▼
 Browser Runtime Pool
     │
     ▼
 Scraping Engines

Database Layer

PostgreSQL

Redis

Object Storage
```

---

# 5. Environment Strategy

Platform memiliki tiga Environment.

Development

Digunakan oleh Developer.

---

Staging

Digunakan untuk Integration Test dan UAT.

---

Production

Digunakan oleh End User.

---

Data Production tidak boleh digunakan pada Development.

---

# 6. Docker Architecture

Seluruh Service dijalankan menggunakan Docker Container.

Satu Service.

Satu Container.

Tidak diperbolehkan menjalankan beberapa Service dalam satu Container.

---

Container.

- api-gateway
- runtime-api
- runtime-operator
- ai-worker
- dashboard
- rabbitmq
- redis
- postgres

---

# 7. Container Standards

Seluruh Container wajib.

- Immutable
- Stateless
- Versioned
- Health Check Enabled
- Resource Limit
- Resource Request
- Restart Policy

Container wajib memiliki.

- Image Version
- Build Number
- Git Commit
- Build Date

---

# 8. Docker Compose

Docker Compose hanya digunakan pada.

- Development
- Local Testing

Tidak digunakan pada Production.

Service minimal.

- postgres
- redis
- rabbitmq
- runtime-api
- runtime-operator
- dashboard

---

# 9. Image Registry

Container Image disimpan pada Registry.

Contoh.

- GitHub Container Registry
- Harbor
- AWS ECR
- Google Artifact Registry

Seluruh Image menggunakan Semantic Version.

Contoh.

```text
runtime-api:1.0.0

runtime-api:1.1.0

runtime-api:2.0.0
```

Latest Tag tidak digunakan pada Production.

---

# 10. Configuration Management

Konfigurasi dipisahkan dari Source Code.

Menggunakan.

- Environment Variable
- ConfigMap
- Secret Manager

Konfigurasi tidak boleh di-hardcode.

---

# 11. Secret Management

Secret meliputi.

- Database Password
- RabbitMQ Password
- Redis Password
- JWT Secret
- API Key
- OAuth Secret

Secret diambil saat Runtime Startup.

Tidak disimpan pada Repository.

---

# 12. Storage Strategy

Data dibagi menjadi.

Persistent.

- PostgreSQL
- Browser Profile
- Object Storage

Ephemeral.

- Cache
- Runtime
- Temporary Download
- Queue Worker

Runtime tidak boleh menyimpan State permanen.

---

# 13. Networking

Komunikasi Internal.

```text
mTLS
```

Komunikasi External.

```text
HTTPS
```

Semua Service menggunakan Internal DNS Kubernetes.

Contoh.

```text
runtime-api.default.svc.cluster.local
```

---

# 14. Business Rules

DEP-014-001

Semua Service wajib dijalankan menggunakan Container.

---

DEP-014-002

Production wajib menggunakan Kubernetes.

---

DEP-014-003

Development menggunakan Docker Compose.

---

DEP-014-004

Container wajib Stateless.

---

DEP-014-005

Configuration dipisahkan dari Source Code.

---

# 15. Architecture Decision Record

ADR-DEP-001

Docker dipilih sebagai Container Runtime.

---

ADR-DEP-002

Kubernetes dipilih sebagai Production Orchestrator.

---

ADR-DEP-003

Docker Compose hanya digunakan pada Local Development.

---

ADR-DEP-004

Stateless Container menjadi standar seluruh Service.

---
# 16. Kubernetes Architecture

Production Environment wajib menggunakan Kubernetes sebagai Container Orchestrator.

Tujuan.

- High Availability
- Self Healing
- Auto Scaling
- Rolling Deployment
- Service Discovery
- Resource Management

Arsitektur.

```text
                    Internet
                        │
                        ▼
              Cloud Load Balancer
                        │
                        ▼
                 Kubernetes Ingress
                        │
        ┌───────────────┼────────────────┐
        ▼               ▼                ▼
   Dashboard       Runtime API      AI Worker
                        │
                Runtime Operator
                        │
          Browser Runtime Deployment
                        │
                Scraping Engine Pods
```

---

# 17. Namespace Strategy

Cluster dipisahkan menggunakan Namespace.

Contoh.

```text
ingress

monitoring

database

runtime

dashboard

ai

messaging

system
```

Environment Production dan Staging wajib menggunakan Namespace yang berbeda.

Cross Namespace Access harus dibatasi menggunakan Network Policy.

---

# 18. Service Discovery

Seluruh Service menggunakan Kubernetes DNS.

Format.

```text
service.namespace.svc.cluster.local
```

Contoh.

```text
runtime-api.runtime.svc.cluster.local

rabbitmq.messaging.svc.cluster.local

postgres.database.svc.cluster.local
```

Hardcoded IP Address tidak diperbolehkan.

---

# 19. Resource Management

Seluruh Pod wajib memiliki Resource Request dan Resource Limit.

Contoh.

CPU Request

```text
250m
```

CPU Limit

```text
1000m
```

Memory Request

```text
512Mi
```

Memory Limit

```text
2Gi
```

Pod tanpa Resource Limit tidak diperbolehkan pada Production.

---

# 20. Health Check

Seluruh Service wajib memiliki.

- Liveness Probe
- Readiness Probe
- Startup Probe

Contoh Endpoint.

```text
/health

/ready

/live
```

Pod yang gagal Health Check akan di-Restart secara otomatis.

---

# 21. Horizontal Pod Autoscaler

Auto Scaling dilakukan berdasarkan.

- CPU Usage
- Memory Usage
- Queue Length
- Active Runtime
- Active Investigation

Contoh.

```text
Min Replica : 2

Max Replica : 20

CPU Target : 70%
```

---

# 22. Persistent Volume

Storage Persistent digunakan untuk.

- PostgreSQL
- Browser Profile
- Object Storage
- Backup

Runtime Worker tidak menggunakan Persistent Volume.

---

# 23. Helm Chart

Seluruh Deployment menggunakan Helm.

Chart dipisahkan berdasarkan Service.

Contoh.

```text
runtime-api

runtime-operator

dashboard

rabbitmq

postgres

redis

ai-worker
```

Konfigurasi Environment dipisahkan melalui Values File.

---

# 24. Ingress

Seluruh trafik External masuk melalui Kubernetes Ingress.

Routing.

```text
api.sios.local

dashboard.sios.local

ai.sios.local
```

Ingress wajib mendukung.

- HTTPS
- TLS
- Compression
- Rate Limiting

---

# 25. Rolling Update

Deployment Strategy default.

Rolling Update.

Parameter.

```text
Max Surge

Max Unavailable
```

Deployment tidak boleh menyebabkan Downtime.

---

# 26. Blue Green Deployment

Deployment besar direkomendasikan menggunakan Blue Green.

Flow.

```text
Blue Environment

↓

Validation

↓

Traffic Switch

↓

Green Environment Active
```

Rollback dilakukan dengan mengembalikan Traffic ke Environment sebelumnya.

---

# 27. Canary Deployment

Canary digunakan untuk fitur baru.

Contoh.

```text
5%

20%

50%

100%
```

Monitoring dilakukan pada setiap tahap sebelum meningkatkan persentase trafik.

---

# 28. CI/CD Pipeline

Pipeline Deployment.

```text
Developer

↓

Git Push

↓

Build

↓

Unit Test

↓

Security Scan

↓

Docker Build

↓

Push Image

↓

Deploy Staging

↓

Integration Test

↓

Deploy Production
```

Deployment Production harus melalui Approval.

---

# 29. Monitoring Deployment

Seluruh Deployment dimonitor menggunakan.

- Prometheus
- Grafana
- Loki
- Tempo
- OpenTelemetry

Metric utama.

- CPU
- Memory
- Restart Count
- Error Rate
- Queue Size
- Deployment Status

---

# 30. Backup Strategy

Backup dilakukan terhadap.

- PostgreSQL
- Browser Metadata
- Configuration
- Object Storage

Frekuensi.

Database.

```text
Daily
```

Configuration.

```text
Every Change
```

Backup wajib dienkripsi.

---

# 31. Disaster Recovery

Recovery meliputi.

- Database Restore
- Configuration Restore
- Secret Restore
- Object Storage Restore

Target.

Recovery Time Objective (RTO)

```text
< 2 Jam
```

Recovery Point Objective (RPO)

```text
< 15 Menit
```

---

# 32. Deployment Validation

Sebelum Release Production.

Checklist.

- Build Success
- Unit Test Passed
- Integration Test Passed
- Security Scan Passed
- Image Scan Passed
- Health Check Passed
- Monitoring Active
- Backup Ready
- Rollback Plan Ready

---

# 33. Deployment Checklist

Checklist Production.

- Namespace Created
- ConfigMap Loaded
- Secret Loaded
- PVC Ready
- Database Ready
- Redis Ready
- RabbitMQ Ready
- Monitoring Ready
- Alerting Ready
- Ingress Ready
- TLS Ready

---

# 34. Business Rules

DEP-034-001

Production wajib menggunakan Kubernetes.

---

DEP-034-002

Docker Compose hanya digunakan pada Development.

---

DEP-034-003

Semua Deployment menggunakan Helm Chart.

---

DEP-034-004

Seluruh Pod wajib memiliki Health Check.

---

DEP-034-005

Semua Service wajib memiliki Resource Limit.

---

DEP-034-006

Seluruh Deployment wajib mendukung Rolling Update.

---

DEP-034-007

Backup wajib dilakukan secara otomatis.

---

DEP-034-008

Deployment Production wajib dapat di-Rollback.

---

DEP-034-009

Monitoring wajib aktif sebelum Production.

---

DEP-034-010

Seluruh Deployment harus terdokumentasi.

---

# 35. Architecture Decision Record

ADR-DEP-005

Kubernetes dipilih sebagai Platform Orchestrator.

---

ADR-DEP-006

Helm digunakan sebagai Package Manager.

---

ADR-DEP-007

Rolling Update menjadi Deployment Strategy utama.

---

ADR-DEP-008

Blue Green digunakan untuk Major Release.

---

ADR-DEP-009

Canary digunakan untuk Experimental Feature.

---

ADR-DEP-010

Prometheus dan Grafana digunakan sebagai Monitoring Stack.

---

ADR-DEP-011

OpenTelemetry menjadi standar Telemetry.

---

ADR-DEP-012

Deployment Pipeline harus sepenuhnya otomatis melalui CI/CD.

---

# 36. Glossary

| Term | Description |
|------|-------------|
|Container|Unit aplikasi yang dapat dijalankan secara independen|
|Pod|Unit deployment terkecil di Kubernetes|
|Namespace|Isolasi logis dalam Kubernetes|
|Helm|Package Manager untuk Kubernetes|
|Ingress|Gateway trafik HTTP/HTTPS|
|PVC|Persistent Volume Claim|
|HPA|Horizontal Pod Autoscaler|
|Rolling Update|Strategi deployment bertahap|
|Blue Green|Strategi deployment dua lingkungan|
|Canary|Strategi deployment bertahap berdasarkan persentase trafik|

---

# End of Document

**Document Status : Draft v1.0.0**

Dokumen ini menjadi acuan implementasi Deployment Architecture untuk seluruh komponen Browser Runtime Platform SIOS.