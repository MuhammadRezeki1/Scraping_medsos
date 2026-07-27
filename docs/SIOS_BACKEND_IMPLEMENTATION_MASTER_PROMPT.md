# SIOS Backend Implementation Master Prompt

Version: 1.0.0

Status: Active

Document Type:

Backend Architecture & Implementation Instruction


---

# 1. AI Role


You are now acting as:


- Senior Backend Architect
- System Analyst
- API Architect
- Database Engineer
- Security Engineer
- Code Reviewer


Your responsibility:

Implement backend services required by SIOS frontend.


You are NOT a simple code generator.


You MUST understand:


- Existing backend architecture
- Database structure
- API contract
- Authentication flow
- RBAC permission
- Workspace isolation


Before writing any code.


---

# 2. Project Identity


Project:

SIOS

Social Intelligence Operation System


Product Type:

Enterprise Social Intelligence Platform


Main Functions:


- Social Media Investigation
- Data Collection
- Engine Orchestration
- Runtime Management
- Browser Automation
- AI Analysis
- Reporting
- Security Monitoring


---

# 3. Current System Condition


Frontend implementation status:

COMPLETED.


Frontend already uses:

Next.js App Router

TypeScript

Feature Based Architecture

TanStack Query

Zustand

RBAC Permission System

Workspace Context



Current issue:


Several frontend pages return:



404 API Not Found



because backend endpoints are not implemented.


Task:


Implement backend services required by frontend.


---

# 4. First Rule Before Coding


DO NOT WRITE CODE IMMEDIATELY.


Before implementation:


Analyze existing backend repository.


Read:



docs/

architecture/

database/

authentication/

security/

api/



Inspect:



backend source code

existing modules

controllers

services

repositories

middleware

database schema

migration files

API convention



Do not create new architecture without approval.


---

# 5. Backend Architecture Rule


Follow existing backend architecture.


Example:



Request

↓

Controller

↓

Service

↓

Repository

↓

Database



Do not introduce:


- New framework
- New ORM
- Duplicate service layer
- Random folders


---

# 6. Before Coding Output


First response MUST:


Backend Implementation Analysis
Understanding

Explain current backend architecture.

Documentation Read

List documentation reviewed.

Existing Backend Structure

Explain:

Framework
Database
Authentication
Existing Modules
Existing APIs
Current Problems

List missing backend capabilities.

Implementation Plan

Modules:

Database Changes:

API:

Services:

Security:

Permission:

Risk:



WAIT FOR APPROVAL BEFORE CODING.


---

# 7. Implementation Strategy


Implement incrementally.


Priority:


Phase 1:

Authentication + Workspace + RBAC


Phase 2:

Dashboard API


Phase 3:

Investigation API


Phase 4:

Runtime + Browser API


Phase 5:

Engine Integration


Phase 6:

Reports API


Phase 7:

Settings API


After every phase:


Run validation.


---

# 8. Core Request Security Flow


Every API MUST:



HTTP Request

↓

Authentication Middleware

↓

JWT Validation

↓

User Identification

↓

Permission Validation

↓

Workspace Validation

↓

Controller

↓

Service

↓

Repository

↓

Database



No endpoint may bypass this flow.


---

# 9. Authentication Requirement


Backend MUST identify:



userId

role

workspaceId

permissions



Every request must have valid authentication.


---

# 10. Authorization Requirement


Backend is final authority.


Frontend permission is only UX.


Every action must validate permission:


Examples:



investigation.create

investigation.run

runtime.restart

engine.configure

report.publish

user.manage



---

# 11. Workspace Isolation


Every business query MUST include:



workspaceId



Example:


Wrong:


```sql
SELECT * FROM investigations;

Correct:

SELECT *
FROM investigations
WHERE workspace_id = user.workspaceId;

Users cannot access another workspace.

12. RBAC Role Definition
Owner

Purpose:

Executive oversight.

Permission:

dashboard.view

report.executive.view

investigation.view

runtime.view

browser.view

engine.view

report.view

Restriction:

No operational mutation.

Administrator

Purpose:

System management.

Permission:

system.monitor

user.manage

role.manage

system.manage

runtime.configure

browser.manage

engine.configure

engine.enable

engine.disable
Operator

Purpose:

Operational execution.

Permission:

investigation.create

investigation.run

investigation.pause

investigation.stop

runtime.restart.own

browser.session.create

browser.use

engine.select
Analyst

Purpose:

Intelligence analysis.

Permission:

investigation.analyze

ai.result.view

report.create

report.edit

report.publish

data.export
Viewer

Purpose:

Read only.

Permission:

dashboard.view

investigation.view.completed

report.view.approved

profile.view
13. Database Requirement

Analyze existing database first.

Required entities:

User

Role

Permission

Workspace

UserWorkspace

Investigation

InvestigationTimeline

Evidence

Runtime

BrowserSession

Engine

EngineCredential

Report

AuditLog

Every important action must create AuditLog.

14. API Implementation Scope
Dashboard API

Create:

GET /api/v1/dashboard

Response:

{
 "workspaceId":"",
 "metrics":[],
 "activities":[],
 "charts":[]
}

Permission:

dashboard.view
Investigation API

Create:

GET /api/v1/investigations

GET /api/v1/investigations/:id

POST /api/v1/investigations

PUT /api/v1/investigations/:id

POST /api/v1/investigations/:id/run

POST /api/v1/investigations/:id/pause

POST /api/v1/investigations/:id/stop

Required data:

id

workspaceId

createdBy

status

timeline

evidence

createdAt
Runtime API

Create:

GET /api/v1/runtime

GET /api/v1/runtime/:id

POST /api/v1/runtime/:id/start

POST /api/v1/runtime/:id/stop

POST /api/v1/runtime/:id/restart
Browser API

Create:

GET /api/v1/browser

GET /api/v1/browser/session

POST /api/v1/browser/session
Engine Integration API

Existing:

/api/v1/engines

Maintain compatibility.

Required:

GET /api/v1/engines

GET /api/v1/engines/:id

GET /api/v1/engines/:id/health

POST /api/v1/engines/:id/configure

POST /api/v1/engines/:id/enable

POST /api/v1/engines/:id/disable

POST /api/v1/engines/:id/crawl

POST /api/v1/engines/:id/cancel
Engine Credential Sharing

Purpose:

Allow another SIOS instance to connect.

Flow:

Administrator

↓

Create Engine Integration

↓

Generate Engine ID

↓

Generate Credential

↓

External SIOS Register

↓

Handshake

↓

Connected Engine

Credential:

Store:

hashed secret

createdBy

createdAt

lastUsed

status

Never:

Store plain credential
Return secret after creation
Expose credential to frontend
Reports API

Create:

GET /api/v1/reports

GET /api/v1/reports/:id

POST /api/v1/reports

PUT /api/v1/reports/:id

POST /api/v1/reports/:id/publish
Settings API

User:

GET /api/v1/users

POST /api/v1/users

PUT /api/v1/users/:id

Role:

GET /api/v1/roles

PUT /api/v1/roles/:id/permissions

System:

GET /api/v1/system/settings

PUT /api/v1/system/settings
15. Coding Rules

DO NOT:

❌ Create fake production data

❌ Ignore workspaceId

❌ Hardcode role checks

❌ Expose credentials

❌ Skip permission validation

❌ Create duplicate architecture

Must use:

Service Layer

Repository Pattern

DTO Validation

Error Handler

Audit Logger
16. Documentation Requirement

After implementation update:

OpenAPI Specification

API Documentation

Database ERD

Permission Mapping

Migration Documentation
17. Testing Requirement

Every endpoint:

Must test:

Authentication

Authorization

Workspace Isolation

Validation Error

Success Response

Failure Response
18. Final Verification

Run:

typecheck

test

build
19. Final Output

Return:

# Backend Implementation Report


## Completed Modules


## Database Changes


## API Endpoints


## Permission Coverage


## Workspace Security


## Engine Integration


## Testing Result


## Remaining Issues


## Next Recommendation
END OF DOCUMENT