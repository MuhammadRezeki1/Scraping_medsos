# Entity Relationship Diagram (ERD)

**Project:** SIOS (Social Intelligence Operating System)
**Version:** 1.0

# Overview

This document defines the logical database model for SIOS.

# Mermaid ERD

```mermaid
erDiagram
TENANT ||--o{ USER : owns
ROLE ||--o{ USER : assigned
USER ||--o{ WORKSPACE : manages
WORKSPACE ||--o{ SOCIAL_ACCOUNT : contains
SOCIAL_ACCOUNT ||--o{ SOCIAL_POST : collects
SOCIAL_POST ||--o{ ANALYTICS : generates
USER ||--o{ REPORT : creates
REPORT ||--o{ REPORT_EXPORT : exports
ROLE ||--o{ PERMISSION : grants
USER ||--o{ AUDIT_LOG : performs
```

# Entity Catalog

| Entity | Description |
|---|---|
| TENANT | Organization |
| USER | Platform user |
| ROLE | Access role |
| PERMISSION | Role permission |
| WORKSPACE | Working space |
| SOCIAL_ACCOUNT | Connected account |
| SOCIAL_POST | Imported content |
| ANALYTICS | Analytics result |
| REPORT | Generated report |
| REPORT_EXPORT | Export history |
| AUDIT_LOG | Audit trail |

# Data Dictionary

## USER
- id (UUID, PK)
- tenant_id (FK)
- role_id (FK)
- full_name
- email (UNIQUE)
- password_hash
- status
- created_at
- updated_at

## TENANT
- id (UUID, PK)
- name
- slug
- status

## ROLE
- id
- tenant_id
- name

## PERMISSION
- id
- code
- description

## WORKSPACE
- id
- tenant_id
- name

## SOCIAL_ACCOUNT
- id
- workspace_id
- provider
- external_id

## SOCIAL_POST
- id
- account_id
- content
- published_at

## ANALYTICS
- id
- post_id
- sentiment
- engagement
- reach

## REPORT
- id
- workspace_id
- created_by
- title

## REPORT_EXPORT
- id
- report_id
- format
- exported_at

## AUDIT_LOG
- id
- user_id
- action
- resource
- created_at

# Cardinality
- One Tenant has many Users
- One Workspace has many Social Accounts
- One Social Account has many Posts
- One Post has many Analytics records
- One User creates many Reports

# Index Recommendation
- email
- tenant_id
- workspace_id
- provider
- published_at
- created_at

# Constraints
- UUID primary keys
- Foreign key integrity
- Soft delete support
- Unique email per tenant

# Normalization
Schema designed to satisfy Third Normal Form (3NF).
