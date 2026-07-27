# Report Architecture

Version: 1.0.0

Status: Draft

Author: SIOS Architecture Team

---

# Purpose

This document defines the Report domain architecture of SIOS.

The Report module transforms investigation results into structured intelligence reports.

Reports are generated from Investigation, Timeline, Evidence, Runtime, Browser, and Engine activities.

Reports become the official intelligence output of SIOS.

---

# Objectives

The Report module must provide:

- Report Generation
- Report Versioning
- Report Approval Workflow
- Report Publishing
- Report Export
- Report Sharing
- Report Audit Trail

---

# High Level Architecture

                    Frontend
                        │
                        ▼
                 Core API (NestJS)
                        │
                 Report Module
                        │
        ┌───────────────┼───────────────┐
        ▼               ▼               ▼
 Investigation     Timeline       Evidence
        │               │               │
        └───────────────┼───────────────┘
                        ▼
              Report Generator
                        │
        ┌───────────────┼───────────────┐
        ▼               ▼               ▼
    Report PDF      Report HTML     Report JSON

---

# Responsibilities

Frontend

- Create Report
- Edit Report
- Review Report
- Publish Report
- Export Report

Core API

- Generate report
- Validate permissions
- Manage versions
- Store reports
- Export reports

Report Generator

- Collect investigation data
- Collect timeline
- Collect evidence
- Generate report structure

---

# Report Lifecycle

Draft

↓

Review

↓

Approved

↓

Published

Alternative Flow

Draft

↓

Archived

---

# Report Status

DRAFT

REVIEW

APPROVED

PUBLISHED

ARCHIVED

---

# Report Flow

Investigation

↓

Evidence Collection

↓

Timeline

↓

Analysis

↓

Generate Draft

↓

Review

↓

Approval

↓

Publish

↓

Export

---

# Report Structure

Executive Summary

Investigation Information

Timeline

Evidence

Analysis

Findings

Risk Assessment

Conclusion

Recommendations

Appendix

---

# Report Versioning

Every modification creates a new version.

Each version stores:

- Version Number
- Author
- Created At
- Change Summary

Old versions are read-only.

---

# Report Approval

Analyst

↓

Submit Review

↓

Administrator

↓

Approve

↓

Publish

Owner may review all reports.

---

# Report Export

Supported formats

PDF

HTML

Markdown

JSON

CSV

DOCX

---

# Report Sharing

Reports may be shared:

Within Workspace

Exported

Downloaded

Printed

Never shared across workspaces.

---

# Database Models

Report

ReportVersion

ReportTemplate

ReportAttachment

ReportComment

ReportApproval

---

# API Endpoints

GET

/api/v1/reports

GET

/api/v1/reports/{id}

POST

/api/v1/reports

PUT

/api/v1/reports/{id}

DELETE

/api/v1/reports/{id}

POST

/api/v1/reports/{id}/generate

POST

/api/v1/reports/{id}/approve

POST

/api/v1/reports/{id}/publish

POST

/api/v1/reports/{id}/archive

GET

/api/v1/reports/{id}/versions

GET

/api/v1/reports/{id}/export/pdf

GET

/api/v1/reports/{id}/export/html

GET

/api/v1/reports/{id}/export/json

---

# Frontend Responsibilities

Report Dashboard

Display

- Title
- Investigation
- Status
- Author
- Version
- Last Updated
- Approval Status

Actions

- Create
- Edit
- Generate
- Approve
- Publish
- Export
- Archive

---

# Workspace Isolation

Every report belongs to one workspace.

Every query MUST filter by workspaceId.

Cross-workspace access is forbidden.

---

# RBAC

Owner

View All

Administrator

Full Access

Operator

Generate

View

Analyst

Create

Edit

Generate

Submit Review

Viewer

Read Only

---

# Security

All endpoints require

JWT Authentication

Permission Validation

Workspace Validation

Audit Logging

Never expose reports across workspaces.

---

# Audit Logging

Record

Report Created

Updated

Deleted

Generated

Reviewed

Approved

Published

Archived

Exported

Downloaded

---

# Error Handling

Report Not Found

404 Not Found

Permission Denied

403 Forbidden

Workspace Mismatch

403 Forbidden

Invalid Report State

409 Conflict

Export Failed

500 Internal Server Error

---

# Future Extensions

AI Report Generator

Executive Dashboard Report

Digital Signature

Evidence Watermark

Automatic Report Scheduling

Case Comparison

Report Templates Marketplace

Multi-language Report

Report Encryption

---

# Design Principles

Reports are immutable after publishing.

Every published report must reference one Investigation.

Every report version is preserved.

Report generation must always use the latest Investigation data.

The Report module is the official intelligence publication system of SIOS.