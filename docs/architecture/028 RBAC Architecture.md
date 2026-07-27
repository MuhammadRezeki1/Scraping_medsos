# RBAC Architecture

Version: 1.0.0

Status: Draft

Author: SIOS Architecture Team

---

# Purpose

This document defines the Role-Based Access Control (RBAC) architecture of SIOS.

RBAC controls authorization after Authentication has successfully verified user identity.

RBAC determines what actions a user is allowed to perform within a workspace.

---

# Objectives

The RBAC module must provide

- Role Management
- Permission Management
- Authorization
- Resource Access Control
- Policy Enforcement
- Audit Logging

---

# High Level Architecture

Authentication

↓

Workspace Validation

↓

RBAC Authorization

↓

Business Module

↓

Audit Log

---

# Responsibilities

RBAC Service

- Validate Role

- Validate Permission

- Evaluate Policies

- Authorize Requests

- Cache Permissions

---

# Default Roles

Owner

Administrator

Operator

Analyst

Viewer

---

# Permission Categories

Workspace

User

Role

Permission

Investigation

Evidence

Timeline

Runtime

Browser

Engine

Scheduler

Monitoring

Alert

Report

System

Audit

---

# Authorization Flow

Authenticated User

↓

Workspace Validation

↓

Role Lookup

↓

Permission Lookup

↓

Policy Evaluation

↓

Access Granted

or

Access Denied

---

# Database Models

Role

Permission

RolePermission

UserWorkspace

AuditLog

---

# API Endpoints

GET /api/v1/roles

POST /api/v1/roles

PUT /api/v1/roles/{id}

DELETE /api/v1/roles/{id}

GET /api/v1/permissions

POST /api/v1/permissions

PUT /api/v1/permissions/{id}

DELETE /api/v1/permissions/{id}

---

# Permission Naming

resource.action

Examples

investigation.read

investigation.create

investigation.update

investigation.delete

engine.execute

browser.lease

runtime.manage

scheduler.run

report.publish

workspace.manage

---

# Permission Evaluation

Role

↓

Permissions

↓

Workspace Validation

↓

Business Rules

↓

Decision

---

# Security

Permission Cache

JWT Required

Workspace Required

Audit Logging

Deny by Default

Least Privilege Principle

---

# Audit Logging

Role Created

Role Updated

Role Deleted

Permission Created

Permission Updated

Permission Deleted

Authorization Failure

Permission Denied

---

# Error Handling

Permission Denied

403 Forbidden

Role Not Found

404 Not Found

Workspace Required

403 Forbidden

Invalid Permission

400 Bad Request

---

# Future Extensions

Attribute-Based Access Control (ABAC)

Policy Engine

Dynamic Permissions

Temporary Permissions

Delegated Administration

External Identity Provider

---

# Design Principles

Authentication determines identity.

Workspace determines tenant.

RBAC determines authorization.

Every protected endpoint MUST pass

Authentication

↓

Workspace Validation

↓

Permission Validation

before executing business logic.

Authorization decisions must be deterministic, auditable, and deny access by default.