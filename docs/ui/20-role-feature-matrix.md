# SIOS Role Feature Matrix

Version: 1.0.0

Status: Draft


---

# 1. Purpose


Dokumen ini menentukan perbedaan akses dan tampilan setiap role pada seluruh module SIOS.


Role tidak hanya membatasi menu.

Role menentukan:


- Dashboard Persona
- Data Visibility
- Available Action
- Feature Permission
- UI Component Visibility


---

# 2. Role Overview


| Role | Primary Responsibility |
|---|---|
| Owner | Strategic oversight dan business intelligence |
| Administrator | System management dan security |
| Operator | Operational investigation execution |
| Analyst | Data analysis dan reporting |
| Viewer | Read-only monitoring |


---

# 3. Role Architecture


```
User

↓

Authentication

↓

Role

↓

Permission

↓

Feature Access

↓

Data Scope

```


---

# 4. Dashboard


## Owner


Purpose:

Executive Monitoring


Display:


- Total Investigation Organization
- Operation Performance
- AI Engine Usage
- Organization Activity
- Strategic Report


Actions:


Allowed:

- View Dashboard
- View Executive Report


Not Allowed:

- Run Investigation
- Manage Engine


---

## Administrator


Purpose:

System Monitoring


Display:


- Infrastructure Health
- Runtime Status
- Browser Status
- Engine Health
- Security Event


Actions:


Allowed:

- System Monitoring
- Configuration


---

## Operator


Purpose:

Operational Control


Display:


- Active Investigation
- Runtime Queue
- Browser Session
- Collection Progress


Actions:


Allowed:

- Create Investigation
- Run Investigation
- Monitor Process


---

## Analyst


Purpose:

Analysis Workspace


Display:


- Collected Data
- AI Analysis
- Report Status
- Investigation Result


Actions:


Allowed:

- Analyze Data
- Create Report


---

## Viewer


Purpose:

Read Only Overview


Display:


- Summary KPI
- Approved Report


Actions:


Allowed:

- View Only


---


# 5. Investigation Module


Route:


```
/investigations
```


---

# Owner Investigation


Display:


- Organization Investigation Summary
- Investigation Performance
- Success Rate
- Strategic Overview


Actions:


Allowed:

- View


Hidden:


- Create
- Run
- Delete


---

# Administrator Investigation


Display:


- All Investigation
- User Activity
- System Execution Log


Actions:


Allowed:


- View
- Audit
- Manage Policy


---

# Operator Investigation


Display:


Primary workspace.


Components:


## Investigation List


Columns:


- Name
- Target
- Platform
- Status
- Runtime
- Created Date


Actions:


Allowed:


- Create
- Edit Own Investigation
- Run
- Pause
- Stop


---

# Analyst Investigation


Display:


Focus result.


Components:


- Investigation Result
- Collected Data
- Timeline
- Evidence


Actions:


Allowed:


- View
- Analyze
- Export Report


---

# Viewer Investigation


Display:


- Completed Investigation Summary


Actions:


- View Only


---

# 6. Runtime Module


Route:


```
/runtime
```


---

# Owner Runtime


Display:


- Runtime Utilization
- Operation Capacity
- Performance Summary


Actions:


View Only


---

# Administrator Runtime


Display:


- Runtime Instance
- Container Health
- Queue
- Resource Usage


Actions:


Allowed:


- Start
- Stop
- Restart
- Configure


---

# Operator Runtime


Display:


- Runtime Used By Investigation
- Execution Progress
- Error Status


Actions:


Allowed:


- Monitor
- Restart Own Runtime


---

# Analyst Runtime


Display:


- Processing Status


Actions:


View Only


---

# Viewer Runtime


Display:


No Access


---

# 7. Browser Module


Route:


```
/browser
```


---

# Owner Browser


Display:


- Browser Usage Summary


Actions:


View Only


---

# Administrator Browser


Display:


- Browser Pool
- Browser Profile
- Session Security


Actions:


Allowed:


- Manage Browser
- Security Audit


---

# Operator Browser


Display:


- Assigned Browser
- Active Session
- Authentication Status


Actions:


Allowed:


- Create Session
- Use Browser


---

# Analyst Browser


Display:


No Direct Access


---

# Viewer Browser


No Access


---

# 8. Engine Module


Route:


```
/engines
```


---

# Owner Engine


Display:


- Engine Performance
- Usage Cost
- Capacity


Actions:


View Only


---

# Administrator Engine


Display:


- Engine Registry
- Engine Health
- Configuration
- Logs


Actions:


Allowed:


- Enable
- Disable
- Configure


---

# Operator Engine


Display:


- Available Engine
- Current Usage


Actions:


Select Engine


---

# Analyst Engine


Display:


AI Processing Result


Actions:


View Only


---

# Viewer Engine


No Access


---

# 9. Report Module


Route:


```
/reports
```


---

# Owner Report


Display:


- Executive Report
- Organization Intelligence


Actions:


- View
- Export


---

# Administrator Report


Display:


- System Audit Report
- Security Report


Actions:


- View


---

# Operator Report


Display:


- Investigation Report Draft


Actions:


- Create Draft


---

# Analyst Report


Display:


Main Workspace.


Components:


- Analysis Report
- Visualization
- Evidence


Actions:


Allowed:


- Create
- Edit
- Publish


---

# Viewer Report


Display:


Approved Report Only


Actions:


View


---

# 10. Settings Module


Route:


```
/settings
```


---

# Owner Settings


Display:


- Organization Preference
- Subscription
- General Configuration


---

# Administrator Settings


Display:


Full Settings.


Sections:


- User Management
- Role Permission
- Security
- API Configuration
- System Configuration


Actions:


Full Access


---

# Operator Settings


Display:


Personal Settings:


- Profile
- Notification
- Theme


---

# Analyst Settings


Display:


Personal Preference:


- Profile
- Workspace Preference


---

# Viewer Settings


Display:


- Profile


---

# 11. Navigation Visibility


|Menu|Owner|Admin|Operator|Analyst|Viewer|
|-|-|-|-|-|-|
|Dashboard|✓|✓|✓|✓|✓|
|Investigation|View|Manage|Execute|Analyze|View|
|Runtime|View|Manage|Monitor|View|-|
|Browser|View|Manage|Use|-|-|
|Engine|View|Manage|Use|View|-|
|Reports|View|Audit|Draft|Create|View|
|Settings|Limited|Full|Personal|Personal|Profile|


---

# 12. Implementation Rule


Frontend harus menggunakan:


```
Role

+

Permission

+

Feature Configuration

```


Jangan membuat:


```tsx
if(role==="admin")
```


di setiap component.


Gunakan:


```
Permission Service

+

Access Control Hook

```


Contoh:


```ts
can("investigation.create")

can("report.export")

can("engine.manage")

```


---

# End Of Document