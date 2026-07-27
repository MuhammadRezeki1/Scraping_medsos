# Architecture Decision Record (ADR)

**Document ID** : SIOS-ARCH-016

**Version** : 1.0.0

**Status** : Approved

---

# Revision History

| Version | Date | Description |
|----------|------|-------------|
|1.0.0|YYYY-MM-DD|Initial Architecture Decisions|

---

# Table of Contents

1. Purpose
2. Scope
3. ADR List
4. Future Decisions
5. References

---

# 1. Purpose

Dokumen ini mencatat seluruh keputusan arsitektur yang digunakan dalam Browser Runtime Platform SIOS beserta alasan pemilihannya.

ADR digunakan sebagai referensi ketika tim melakukan pengembangan, perubahan arsitektur, maupun evaluasi teknologi di masa mendatang.

---

# 2. Scope

Mencakup seluruh keputusan terkait.

- Runtime Platform
- Browser Management
- Engine Development
- API
- Event
- Security
- Deployment
- Observability

---

# 3. Architecture Decision Records

## ADR-001

### Title

Monorepo Architecture

### Status

Accepted

### Decision

Seluruh komponen SIOS dikembangkan dalam satu Monorepo.

### Rationale

- Dependency lebih mudah dikelola
- Shared Library dapat digunakan bersama
- CI/CD lebih sederhana
- Konsistensi versi lebih terjaga

---

## ADR-002

### Title

NestJS sebagai Backend Framework

### Status

Accepted

### Decision

Backend menggunakan NestJS.

### Rationale

- Modular
- Dependency Injection
- Mudah dikembangkan
- Cocok untuk Microservice

---

## ADR-003

### Title

Next.js sebagai Dashboard

### Status

Accepted

### Decision

Frontend menggunakan Next.js dan React.

### Rationale

- SSR dan CSR
- Routing modern
- Mudah dikembangkan
- Ekosistem besar

---

## ADR-004

### Title

PostgreSQL sebagai Primary Database

### Status

Accepted

### Decision

Seluruh data utama disimpan pada PostgreSQL.

### Rationale

- ACID
- Stabil
- Relasional
- Mendukung Query kompleks

---

## ADR-005

### Title

Redis sebagai Cache

### Decision

Redis digunakan untuk Cache dan Session.

### Rationale

- Cepat
- Mendukung TTL
- Mengurangi beban Database

---

## ADR-006

### Title

RabbitMQ sebagai Message Broker

### Decision

RabbitMQ digunakan sebagai komunikasi asynchronous.

### Rationale

- Reliable Queue
- Retry
- Dead Letter Queue
- Routing fleksibel

---

## ADR-007

### Title

Browser Runtime sebagai Execution Layer

### Decision

Seluruh Engine dijalankan melalui Browser Runtime.

### Rationale

- Browser dapat dikelola terpusat
- Mendukung isolasi Runtime
- Mudah di-scale

---

## ADR-008

### Title

SIOS Tidak Menyimpan Cookie

### Decision

Cookie tetap berada pada Browser Profile.

### Rationale

- Lebih aman
- Mengurangi risiko kebocoran Session
- Browser dapat dipindahkan tanpa mengubah aplikasi

---

## ADR-009

### Title

Plugin Architecture

### Decision

Seluruh Engine mengikuti Plugin Architecture.

### Rationale

- Modular
- Mudah dikembangkan
- Tidak mengubah Runtime

---

## ADR-010

### Title

Runtime SDK sebagai Communication Layer

### Decision

Plugin tidak boleh mengakses Runtime secara langsung.

### Rationale

Seluruh komunikasi melalui Runtime SDK.

---

## ADR-011

### Title

REST API sebagai External Interface

### Decision

Komunikasi Client menggunakan REST API.

### Rationale

- Mudah digunakan
- Dokumentasi sederhana
- Kompatibel dengan berbagai Client

---

## ADR-012

### Title

Event Driven Communication

### Decision

Komunikasi internal menggunakan Event.

### Rationale

- Loose Coupling
- Mudah di-scale
- Mendukung asynchronous processing

---

## ADR-013

### Title

Runtime Operator

### Decision

Runtime dikelola oleh Runtime Operator.

### Rationale

- Auto Recovery
- Health Monitoring
- Lease Management
- Scaling

---

## ADR-014

### Title

Zero Trust Security

### Decision

Semua komunikasi harus melalui Authentication dan Authorization.

### Rationale

Meningkatkan keamanan Platform.

---

## ADR-015

### Title

Docker sebagai Container Runtime

### Decision

Seluruh Service dijalankan menggunakan Docker.

### Rationale

Deployment konsisten di seluruh Environment.

---

## ADR-016

### Title

Kubernetes sebagai Production Platform

### Decision

Production menggunakan Kubernetes.

### Rationale

- High Availability
- Auto Scaling
- Self Healing

---

## ADR-017

### Title

Observability First

### Decision

Semua Service wajib memiliki Logging, Metrics, dan Tracing.

### Rationale

Mempermudah Monitoring dan Troubleshooting.

---

## ADR-018

### Title

Semantic Versioning

### Decision

Seluruh Service, SDK, dan Engine menggunakan Semantic Version.

### Rationale

Memudahkan Compatibility Management.

---

## ADR-019

### Title

Configuration Externalization

### Decision

Konfigurasi dipisahkan dari Source Code.

### Rationale

- Aman
- Mudah dikelola
- Mendukung Multi Environment

---

## ADR-020

### Title

Workspace Isolation

### Decision

Seluruh data dipisahkan berdasarkan Workspace.

### Rationale

Mendukung Multi Tenant Architecture.

---

# 4. Future Decisions

Keputusan berikut akan didokumentasikan pada fase berikutnya.

- Investigation Architecture
- Workflow Engine
- AI Pipeline
- Vector Database
- Knowledge Graph
- Search Engine
- RAG Architecture
- Report Generator
- AI Agent

---

# 5. References

Dokumen ini merujuk pada.

- SIOS-ARCH-001 Engine Registry
- SIOS-ARCH-002 Engine Manifest
- SIOS-ARCH-003 Engine Registration Workflow
- SIOS-ARCH-004 Engine Package Structure
- SIOS-ARCH-005 Browser Profile Manager
- SIOS-ARCH-006 Browser Runtime Platform
- SIOS-ARCH-007 Runtime SDK
- SIOS-ARCH-008 Runtime API
- SIOS-ARCH-009 Event Contract
- SIOS-ARCH-010 Observability
- SIOS-ARCH-011 Security
- SIOS-ARCH-012 Deployment
- SIOS-ARCH-013 Runtime Operator
- SIOS-ARCH-014 Plugin Development Kit
- SIOS-ARCH-015 Engine Development Kit

---

# End of Document