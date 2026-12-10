import type { CloudflareEnv } from "./cloudflare/db.ts";
import { handleAuth } from "./cloudflare/auth.ts";
import { handleExpenses } from "./cloudflare/expenses.ts";
import { handleBalances } from "./cloudflare/balance.ts";
import { handleGroups } from "./cloudflare/group.ts";
import { handleManualBalances } from "./cloudflare/manualBalances.ts";
import { handleNotifications } from "./cloudflare/notifications.ts";
import { handleProfile } from "./cloudflare/profile.ts";
import { handlePersonal } from "./cloudflare/personal.ts";
import { handleAnalytics } from "./cloudflare/analytics.ts";
import { handleAssistant } from "./cloudflare/assistant.ts";
import { handleTripLedger } from "./cloudflare/tripLedger.ts";
import { handleGroupFinance } from "./cloudflare/groupFinance.ts";
import { handleGroupFinanceBackfill } from "./cloudflare/groupFinanceBackfill.ts";

export interface WorkerEnv extends CloudflareEnv {
  SESSION_SECRET: string;
  GEMINI_API_KEY?: string;
  CANONICAL_APP_URL?: string;
  APPS_SCRIPT_URL?: string;
  EMAIL_INTEGRATION_SECRET?: string;
  ASSETS?: { fetch(request: Request): Promise<Response> };
}

type RouteHandler = (request: Request, env: WorkerEnv) => Promise<Response | null>;

const handlers: RouteHandler[] = [
  handleExpenses as RouteHandler,
  handleBalances as RouteHandler,
  handleGroups as RouteHandler,
  handleManualBalances as RouteHandler,
  handleNotifications as RouteHandler,
  handleProfile as RouteHandler,
  handlePersonal as RouteHandler,
  handleAnalytics as RouteHandler,
  handleAssistant as RouteHandler,
  handleTripLedger as RouteHandler,
  handleGroupFinance as RouteHandler,
  handleGroupFinanceBackfill as RouteHandler
];

function resolveAllowedOrigins(request: Request, env: WorkerEnv): Set<string> {
  const allowed = new Set<string>();
  const reqUrl = new URL(request.url);
  allowed.add(reqUrl.host.toLowerCase());

  const hostHeader = request.headers.get("host");
  if (hostHeader) allowed.add(hostHeader.trim().toLowerCase());

  const forwardedHost = request.headers.get("x-forwarded-host");
  if (forwardedHost) {
    const first = forwardedHost.split(",")[0].trim().toLowerCase();
    if (first) allowed.add(first);
  }

  const canonical = env.CANONICAL_APP_URL?.trim();
  if (canonical) {
    try {
      allowed.add(new URL(canonical).host.toLowerCase());
    } catch {
      // Ignore malformed canonical URL
    }
  }
  return allowed;
}

export function isAllowedSameOrigin(request: Request, env: WorkerEnv): { ok: boolean; origin?: string } {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");

  if (!origin) {
    if (fetchSite === "cross-site") {
      return { ok: false };
    }
    return { ok: true };
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return { ok: false };
  }

  if (parsedOrigin.protocol !== "https:" && parsedOrigin.protocol !== "http:") {
    return { ok: false };
  }

  const allowedHosts = resolveAllowedOrigins(request, env);
  if (!allowedHosts.has(parsedOrigin.host.toLowerCase())) {
    return { ok: false };
  }

  return { ok: true, origin: parsedOrigin.origin };
}

export function applySecurityHeaders(response: Response, request: Request, allowedOrigin?: string): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  headers.set("X-Frame-Options", "SAMEORIGIN");

  const reqUrl = new URL(request.url);
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  const isHttps = reqUrl.protocol === "https:" || forwardedProto === "https";
  if (isHttps && !/^(localhost|127\.0\.0\.1)$/i.test(reqUrl.hostname)) {
    headers.set("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  }

  // Never emit wildcard Access-Control-Allow-Origin for credentialed API endpoints
  if (allowedOrigin) {
    headers.set("Access-Control-Allow-Origin", allowedOrigin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Vary", "Origin");
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();

    try {
      // Handle CORS preflight requests strictly for same-origin callers
      if (url.pathname.startsWith("/api/") && method === "OPTIONS") {
        const check = isAllowedSameOrigin(request, env);
        if (!check.ok || !check.origin) {
          return applySecurityHeaders(
            Response.json({ error: "Cross-origin preflight blocked." }, { status: 403 }),
            request
          );
        }
        const preflight = new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
            "Access-Control-Max-Age": "600"
          }
        });
        return applySecurityHeaders(preflight, request, check.origin);
      }

      // Enforce same-origin check on state-changing API requests
      let validatedOrigin: string | undefined;
      if (url.pathname.startsWith("/api/")) {
        const originCheck = isAllowedSameOrigin(request, env);
        if (method !== "GET" && method !== "HEAD" && !originCheck.ok) {
          return applySecurityHeaders(
            Response.json({ error: "Cross-origin mutation blocked." }, { status: 403 }),
            request
          );
        }
        if (originCheck.ok && originCheck.origin) {
          validatedOrigin = originCheck.origin;
        }
      }

      if (url.pathname === "/" && method === "GET") {
        if (env.ASSETS) return applySecurityHeaders(await env.ASSETS.fetch(request), request);
        return applySecurityHeaders(
          Response.json({ success: true, message: "SettleUp Worker is running" }),
          request
        );
      }

      if (url.pathname === "/api/health" && method === "GET") {
        try {
          await env.DB.prepare("SELECT 1 AS ok").first();
          return applySecurityHeaders(
            Response.json({ status: "ok", service: "SettleUp API" }),
            request,
            validatedOrigin
          );
        } catch {
          return applySecurityHeaders(
            Response.json({ status: "error", service: "SettleUp API" }, { status: 503 }),
            request,
            validatedOrigin
          );
        }
      }

      if (url.pathname.startsWith("/api/auth/")) {
        const res = await handleAuth(request, env);
        return applySecurityHeaders(res, request, validatedOrigin);
      }

      if (url.pathname.startsWith("/api/")) {
        for (const handler of handlers) {
          const response = await handler(request, env);
          if (response) return applySecurityHeaders(response, request, validatedOrigin);
        }
        return applySecurityHeaders(
          Response.json({ error: "API route not found." }, { status: 404 }),
          request,
          validatedOrigin
        );
      }

      if (env.ASSETS) return applySecurityHeaders(await env.ASSETS.fetch(request), request);

      return applySecurityHeaders(
        Response.json({ error: "Route not found." }, { status: 404 }),
        request
      );
    } catch {
      return applySecurityHeaders(
        Response.json({ error: "An unexpected server error occurred. Please try again." }, { status: 500 }),
        request
      );
    }
  }
};
