# API Specification

**Project:** SIOS (Social Intelligence Operating System)
**Version:** 1.0

# 1. API Overview
- RESTful API
- JSON Request/Response
- OpenAPI 3.1
- Versioning: /api/v1

# 2. Authentication
- OAuth2
- JWT Access Token
- Refresh Token
- API Key (Service-to-Service)

# 3. Common Headers
Authorization: Bearer <token>
Content-Type: application/json
X-Tenant-Id: <tenant-id>

# 4. Error Format
```json
{
  "success": false,
  "error": {
    "code": "AUTH_001",
    "message": "Unauthorized"
  }
}
```

# 5. Endpoints

## Authentication
POST /api/v1/auth/login
POST /api/v1/auth/logout
POST /api/v1/auth/refresh

## Users
GET /api/v1/users
POST /api/v1/users
GET /api/v1/users/{id}
PUT /api/v1/users/{id}
DELETE /api/v1/users/{id}

## Workspaces
GET /api/v1/workspaces
POST /api/v1/workspaces

## Social Accounts
POST /api/v1/social-accounts/connect
GET /api/v1/social-accounts

## Monitoring
POST /api/v1/monitoring/sync
GET /api/v1/monitoring/jobs

## Analytics
GET /api/v1/analytics/dashboard
GET /api/v1/analytics/sentiment
GET /api/v1/analytics/trends

## Reports
GET /api/v1/reports
POST /api/v1/reports
POST /api/v1/reports/export

# 6. HTTP Status Codes
200 OK
201 Created
400 Bad Request
401 Unauthorized
403 Forbidden
404 Not Found
409 Conflict
422 Validation Error
500 Internal Server Error

# 7. Pagination
?page=1&limit=20&sort=created_at

# 8. Rate Limiting
100 requests/minute per access token.

# 9. Webhooks
- report.completed
- sync.finished
- notification.created

# 10. Event Catalog
- user.created
- workspace.created
- report.generated
- analytics.completed

# 11. Security
- TLS 1.3
- Input Validation
- RBAC
- Audit Logging

# 12. Revision History
|Version|Date|Notes|
|---|---|---|
|1.0|2026-07-22|Initial Enterprise API Spec|
