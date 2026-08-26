import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_API_URL = "http://127.0.0.1:3310";
const DEFAULT_TIMEOUT_MS = 240_000;
const DEFAULT_BODY_LIMIT_BYTES = 5 * 1024 * 1024;
const REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "authorization",
  "content-type",
  "if-none-match",
  "x-sios-api-key",
  "x-sios-client-id",
  "x-workspace-id",
] as const;
const RESPONSE_HEADERS = [
  "cache-control",
  "content-disposition",
  "content-language",
  "content-type",
  "etag",
  "last-modified",
  "retry-after",
] as const;

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

function positiveInteger(name: string, fallback: number): number {
  const configured = Number(process.env[name]);
  return Number.isSafeInteger(configured) && configured > 0 ? configured : fallback;
}

function apiBaseUrl(): URL {
  const configured = process.env.SIOS_API_URL?.trim() || DEFAULT_API_URL;
  const url = new URL(configured);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("SIOS_API_URL must be an HTTP(S) URL without embedded credentials");
  }
  url.search = "";
  url.hash = "";
  return url;
}

function requestId(request: NextRequest): string {
  const incoming = request.headers.get("x-request-id")?.trim();
  return incoming && /^[a-zA-Z0-9._-]{1,128}$/.test(incoming) ? incoming : randomUUID();
}

function copyHeaders(source: Headers, allowed: readonly string[]): Headers {
  const headers = new Headers();
  for (const name of allowed) {
    const value = source.get(name);
    if (value) headers.set(name, value);
  }
  return headers;
}

async function requestBody(request: NextRequest): Promise<ArrayBuffer | undefined> {
  if (request.method === "GET" || request.method === "HEAD") return undefined;
  const limit = positiveInteger("API_PROXY_BODY_LIMIT_BYTES", DEFAULT_BODY_LIMIT_BYTES);
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > limit) {
    throw new RangeError("Request body exceeds the configured proxy limit");
  }
  const body = await request.arrayBuffer();
  if (body.byteLength > limit) {
    throw new RangeError("Request body exceeds the configured proxy limit");
  }
  return body.byteLength > 0 ? body : undefined;
}

async function proxy(request: NextRequest, context: RouteContext): Promise<Response> {
  const id = requestId(request);
  try {
    const { path } = await context.params;
    const baseUrl = apiBaseUrl();
    const basePath = baseUrl.pathname.replace(/\/$/, "");
    const encodedPath = path.map((segment) => encodeURIComponent(segment)).join("/");
    baseUrl.pathname = `${basePath}/api/v1/${encodedPath}`;
    baseUrl.search = request.nextUrl.search;

    const headers = copyHeaders(request.headers, REQUEST_HEADERS);
    headers.set("x-request-id", id);
    const body = await requestBody(request);
    const upstream = await fetch(baseUrl, {
      method: request.method,
      headers,
      ...(body ? { body } : {}),
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(positiveInteger("API_PROXY_TIMEOUT_MS", DEFAULT_TIMEOUT_MS)),
    });
    const responseHeaders = copyHeaders(upstream.headers, RESPONSE_HEADERS);
    const responseBody = await upstream.arrayBuffer();
    responseHeaders.set("x-request-id", id);
    responseHeaders.set("cache-control", responseHeaders.get("cache-control") ?? "no-store");
    responseHeaders.set("content-length", String(responseBody.byteLength));
    return new Response(responseBody, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    const status = error instanceof RangeError ? 413 : 502;
    return Response.json(
      {
        statusCode: status,
        message:
          status === 413 ? "Request body is too large" : "Core API is temporarily unavailable",
        requestId: id,
        timestamp: new Date().toISOString(),
      },
      { status, headers: { "cache-control": "no-store", "x-request-id": id } },
    );
  }
}

export const GET = proxy;
export const HEAD = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
