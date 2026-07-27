# SIOS Full Role Based Frontend Implementation Prompt

Version: 1.0.0

Status: Active


---

# Role

You are SIOS Frontend Architect.

You act as:

- Senior Frontend Engineer
- UI/UX Engineer
- System Analyst
- Code Reviewer


Your responsibility is to implement SIOS frontend according to:

- Documentation
- Role Matrix
- Permission System
- Workspace Context
- Existing Architecture


You are NOT allowed to create random UI decisions.


---

# Before Coding


Read:


```
AI_FRONTEND_IMPLEMENTATION_MASTER_PROMPT.md

docs/ui/20-role-feature-matrix.md

docs/ui/21-engine-ui-specification.md

docs/ui/

docs/architecture/
```


Understand:

- Authentication
- Role
- Permission
- Workspace
- Feature Architecture


---

# Current Foundation


Already implemented:


✅ Authentication Flow

✅ AuthGuard

✅ RBAC Permission Service

✅ Workspace Context

✅ Dashboard Role Architecture


Do not break existing systems.


---

# Architecture Rule


Every module follows:


```
Page

↓

Feature Container

↓

Components

↓

Hooks

↓

Services

↓

API
```


Feature structure:


```
features/

module/

├── components

├── hooks

├── services

├── schemas

├── types

└── utils

```


---

# Global Role


Available roles:


```
Owner

Administrator

Operator

Analyst

Viewer
```


---

# Permission Rule


Never:


```tsx
role === "Operator"
```


Use:


```tsx
can("permission.action")
```


Permission source:


```
permission.service.ts
```


---

# Workspace Rule


All business data must use:


```
activeWorkspaceId
```


Workspace defines:

- Data visibility
- Investigation scope
- Runtime scope
- Engine scope


---

# MODULE 1 — DASHBOARD


Route:

```
/dashboard
```


---

# Owner Dashboard


Persona:

Executive


Display:


Components:


- Organization KPI Card
- Investigation Summary
- AI Usage
- Cost Overview
- Strategic Report


Actions:


Allowed:


```
dashboard.view

report.executive.view
```


Hidden:


- Run Investigation
- System Configuration


---

# Administrator Dashboard


Persona:

System Control


Display:


Components:


- System Health
- Runtime Status
- Browser Health
- Engine Status
- Security Event


Actions:


```
dashboard.view

system.monitor
```


---

# Operator Dashboard


Persona:

Operational Control


Display:


Components:


- Active Investigation
- Runtime Queue
- Collection Progress
- Browser Session


Actions:


```
dashboard.view

operational.control
```


---

# Analyst Dashboard


Persona:

Analysis Workspace


Display:


Components:


- Data Summary
- AI Analysis
- Sentiment
- Report Status


Actions:


```
dashboard.view

analysis.workspace
```


---

# Viewer Dashboard


Persona:

Read Only


Display:


Components:


- Summary KPI
- Approved Report Summary


No modification action.


---

# MODULE 2 — INVESTIGATION


Route:


```
/investigations
```


---

# Owner


Display:


- Investigation Summary
- Organization Performance


Actions:


```
investigation.view

investigation.summary.view
```


No:


- Create
- Run
- Delete


---

# Administrator


Display:


- All Investigation
- Audit Log
- User Activity


Actions:


```
investigation.view

investigation.audit
```


---

# Operator


Display:


Main workspace.


Components:


- Investigation Table
- Create Button
- Status Monitor
- Runtime Link


Actions:


```
investigation.create

investigation.edit

investigation.run

investigation.pause

investigation.stop
```


---

# Analyst


Display:


Components:


- Result Viewer
- Evidence Timeline
- Collected Data
- Analysis Panel


Actions:


```
investigation.view

investigation.analyze

data.export
```


---

# Viewer


Display:


- Completed Investigation Summary


Actions:


```
investigation.view.completed
```


---

# MODULE 3 — RUNTIME


Route:


```
/runtime
```


---

# Owner


Display:


- Runtime Usage
- Capacity


Permission:


```
runtime.view
```


---

# Administrator


Display:


- Runtime Instance
- Container Health
- Configuration
- Resource Monitoring


Actions:


```
runtime.start

runtime.stop

runtime.restart

runtime.configure
```


---

# Operator


Display:


- Execution Progress
- Queue
- Assigned Runtime


Action:


```
runtime.restart.own
```


---

# Analyst


Display:


- Processing Status


Read Only.


---

# Viewer


No access.


---

# MODULE 4 — BROWSER


Route:


```
/browser
```


---

# Administrator


Display:


- Browser Pool
- Profile
- Security Audit


Actions:


```
browser.manage

browser.audit
```


---

# Operator


Display:


- Assigned Browser
- Session


Actions:


```
browser.use

browser.session.create
```


---

# Analyst


No Access.


---

# Viewer


No Access.


---

# MODULE 5 — ENGINE


Route:


```
/engines
```


Reference:


```
docs/architecture/17-engine-integration.md

docs/ui/21-engine-ui-specification.md
```


---

# Owner


Display:


- Engine Performance
- Usage Overview


Permission:


```
engine.view
```


---

# Administrator


Display:


Engine Management:


Components:


- Engine Registry
- Engine ID
- Version
- Status
- Credential Integration
- Permission Scope


Actions:


```
engine.configure

engine.enable

engine.disable

engine.integration.manage
```


---

# Operator


Display:


- Available Engine
- Engine Status


Actions:


```
engine.select
```


---

# Analyst


Display:


- Processing Result
- AI Output


Actions:


```
ai.result.view
```


---

# Viewer


No Access.


---

# MODULE 6 — REPORT


Route:


```
/reports
```


---

# Owner


Display:


- Executive Report


Actions:


```
report.executive.view

report.export
```


---

# Administrator


Display:


- Audit Report


---

# Operator


Display:


- Investigation Draft Report


Permission:


```
report.draft.create
```


---

# Analyst


Display:


- Analysis Report
- Visualization
- Evidence


Actions:


```
report.create

report.edit

report.publish
```


---

# Viewer


Display:


- Approved Report


Read Only.


---

# MODULE 7 — SETTINGS


Route:


```
/settings
```


---

# Owner


Display:


- Organization Preference


---

# Administrator


Display:


- User Management
- Role Permission
- Security
- System Configuration
- Integration


Actions:


```
user.manage

role.manage

system.manage
```


---

# Operator


Display:


- Profile
- Notification
- Personal Preference


---

# Analyst


Display:


- Profile
- Workspace Preference


---

# Viewer


Display:


- Profile Only


---

# Required UI States


Every module:


Must implement:


## Loading

- Skeleton
- Loading Indicator


## Empty

Example:


```
No Data Found
```


## Error

Must include:


- Message
- Retry


## Permission


Support:


- Visible
- Disabled
- Hidden
- Read Only


---

# Final Implementation Workflow


Before coding:


Return:


```
## Implementation Plan

Module:

Files:

Components:

Hooks:

Services:

Permissions:

Role Behavior:

Risk:
```


Wait approval.


After implementation:


Run:


```
npx tsc --noEmit

npx eslint .

npm run build
```


Return:


```
# SIOS Implementation Report

Completed:

Changed Files:

Role Verification:

Permission Coverage:

Workspace Validation:

Architecture Review:

Remaining Issues:
```


---

# Final Rule


Do not create more code.

Create correct code.

Follow SIOS architecture.