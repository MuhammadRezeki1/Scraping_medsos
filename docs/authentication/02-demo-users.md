# Demo Users Specification

**Document ID** : SIOS-AUTH-002

**Version** : 1.0.0

**Status** : Draft


---

# 1. Purpose

Dokumen ini mendefinisikan akun user sementara untuk kebutuhan development dan testing.

Akun ini digunakan untuk menguji:

- Authentication Flow
- Role Based Access Control (RBAC)
- Workspace Context
- Dashboard Personalization
- Permission Testing


---

# 2. Development Authentication

Environment:

```
Development Only
```


Authentication Method:

```
Mock Authentication
```


Credential disimpan pada:

```
Mock User Repository
```


Credential ini tidak boleh digunakan pada production.


---

# 3. User Role Overview


| Role | Responsibility | Dashboard |
|---|---|---|
| Owner | Operational oversight dan strategic monitoring | Executive Dashboard |
| Administrator | System management dan configuration | System Dashboard |
| Operator | Investigation execution dan data collection | Operational Dashboard |
| Analyst | Data analysis dan intelligence reporting | Analysis Dashboard |
| Viewer | Read-only monitoring | Summary Dashboard |


---

# 4. Demo Account


## 4.1 Owner Account


Username:

```
owner@sios.local
```


Password:

```
Owner@123
```


Role:

```
Owner
```


Workspace:

```
Primary Intel Operation
```


Permission Level:

```
Full Access
```


Responsibility:

- Monitor operational performance.
- Review organization activity.
- View strategic metrics.
- Monitor AI utilization.


Dashboard Widget:

```
- Total Investigation
- Operational Performance
- User Activity
- System Usage
- AI Usage
```


---

# 4.2 Administrator Account


Username:

```
admin@sios.local
```


Password:

```
Admin@123
```


Role:

```
Administrator
```


Workspace:

```
Primary Intel Operation
```


Permission Level:

```
System Management
```


Responsibility:

- Manage users.
- Manage roles.
- Configure system.
- Monitor infrastructure.


Dashboard Widget:

```
- System Health
- Runtime Status
- Browser Status
- Engine Status
- Security Event
```


---

# 4.3 Operator Account


Username:

```
operator@sios.local
```


Password:

```
Operator@123
```


Role:

```
Operator
```


Workspace:

```
OSINT Field Investigation
```


Permission Level:

```
Investigation Operation
```


Responsibility:

- Create investigation.
- Run investigation.
- Manage runtime.
- Monitor collection process.


Dashboard Widget:

```
- Active Investigation
- Running Runtime
- Browser Status
- Engine Status
- Queue Status
- Collection Progress
```


---

# 4.4 Analyst Account


Username:

```
analyst@sios.local
```


Password:

```
Analyst@123
```


Role:

```
Analyst
```


Workspace:

```
Cyber Intelligence Hub
```


Permission Level:

```
Analysis & Reporting
```


Responsibility:

- Analyze collected data.
- Review AI analysis.
- Generate intelligence report.
- Export findings.


Dashboard Widget:

```
- Collected Data
- AI Analysis Result
- Sentiment Overview
- Trend Analysis
- Report Summary
```


---

# 4.5 Viewer Account


Username:

```
viewer@sios.local
```


Password:

```
Viewer@123
```


Role:

```
Viewer
```


Workspace:

```
Primary Intel Operation
```


Permission Level:

```
Read Only
```


Responsibility:

- View dashboard.
- View report.
- Monitor information.


Dashboard Widget:

```
- Summary KPI
- Report Summary
- Public Chart
```


---

# 5. Mock User Data Structure


Frontend mock data menggunakan format:


```typescript
interface MockUser {

id: string;

name: string;

email: string;

password: string;

role: string;

workspaceId: string;

workspaceName: string;

permissions: string[];

}
```


Example:


```json
{
"id":"user-001",

"name":"Operator User",

"email":"operator@sios.local",

"password":"Operator@123",

"role":"Operator",

"workspaceId":"osint-field",

"workspaceName":"OSINT Field Investigation",

"permissions":[
"investigation.create",
"investigation.run"
]

}
```


---

# 6. User Permission Mapping


## Owner


```
*
```


Full permission.


---

## Administrator


```
user.manage

role.manage

system.manage

integration.manage

```


---

## Operator


```
investigation.create

investigation.run

runtime.view

browser.manage

```


---

## Analyst


```
data.view

analysis.create

report.create

report.export

```


---

## Viewer


```
dashboard.view

report.view

```


---

# 7. Login Testing Scenario


## Scenario 1


Login:

```
operator@sios.local
```


Expected:


```
Role:

Operator


Workspace:

OSINT Field Investigation


Redirect:

/dashboard

```


---

## Scenario 2


Login:

```
analyst@sios.local
```


Expected:


```
Role:

Analyst


Workspace:

Cyber Intelligence Hub


Dashboard:

Analysis Dashboard

```


---

# 8. Future Migration


Mock User akan diganti dengan:


```
GET /users/profile

POST /auth/login

POST /auth/logout

POST /auth/refresh

```


Backend menjadi sumber utama:

- User Identity
- Role
- Permission
- Workspace


---

# End of Demo Users Specification