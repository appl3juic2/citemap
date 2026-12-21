/**
 * CiteMap — GenRank.com API v2 무료 프록시 (Cloudflare Worker)
 *
 * 역할
 *  - 브라우저는 GenRank API를 직접 부를 수 없다(CORS 헤더 없음). 이 Worker가 서버 쪽에서
 *    키를 붙여 대신 호출하고, 12시간 캐시와 일일 안전 한도로 쿼터를 지킨다.
 *  - GENRANK_API_KEY 는 반드시 `wrangler secret put GENRANK_API_KEY`(또는 .dev.vars)로만 넣는다.
 *    코드·저장소·응답 어디에도 키를 쓰지 않는다.
 *
 * 라우트 (모두 GET + JSON)
 *  - GET /api/health
 *  - GET /api/search?q=청소기&language=ko
 *  - GET /api/bundle?category=products-home-vacuums&language=ko[&question=slug]
 *  - GET /api/question?slug=...&language=ko
 *  - GET /api/entity?id=...&language=ko
 */

const API_BASE = "https://www.genrank.com/api/v2";
const CACHE_ORIGIN = "https://citemap-cache.internal/";
const EDGE_TTL_SECONDS = 12 * 60 * 60; // 12시간
const BROWSER_TTL_SECONDS = 300;
const RE_CATEGORY = /^[a-z0-9][a-z0-9-]{0,79}$/;
const RE_SLUG = /^[a-z0-9][a-z0-9-]{0,119}$/;
const RE_ENTITY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RE_LANG = /^(ko|en)$/;

class HttpError extends Error {
  constructor(status, code, message, headers = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "86400",
        },
      });
    }
    if (request.method !== "GET") {
      return json({ error: "Only GET is allowed", code: "METHOD_NOT_ALLOWED" }, 405, cors);
    }
    if (!url.pathname.startsWith("/api/")) {
      return json({ error: "Not found", code: "NOT_FOUND" }, 404, cors);
    }

    try {
      if (url.pathname === "/api/health") {
        return json(
          {
            ok: true,
            service: "citemap-proxy",
            key_configured: Boolean(env.GENRANK_API_KEY),
            edge_ttl_seconds: EDGE_TTL_SECONDS,
            time_utc: new Date().toISOString(),
          },
          200,
          { ...cors, "Cache-Control": "no-store" }
        );
      }
      if (!env.GENRANK_API_KEY) {
        throw new HttpError(
          500,
          "KEY_NOT_CONFIGURED",
          "Worker secret GENRANK_API_KEY is not set. Run: wrangler secret put GENRANK_API_KEY"
        );
      }

      const lang = (url.searchParams.get("language") || "ko").trim();
      if (!RE_LANG.test(lang)) throw new HttpError(400, "VALIDATION_ERROR", "language must be ko or en");

      if (url.pathname === "/api/search") {
        const q = (url.searchParams.get("q") || "").trim();
        if (q.length < 2 || q.length > 100) {
          throw new HttpError(400, "VALIDATION_ERROR", "q must be 2-100 characters");
        }
        const data = await upstreamCached(ctx, env, "/categories", { language: lang, q, limit: "12" });
        return json(data.body, 200, { ...cors, "Cache-Control": publicClientCache(), "X-CiteMap-Cache": data.cache });
      }

      if (url.pathname === "/api/question") {
        const slug = (url.searchParams.get("slug") || "").trim();
        if (!RE_SLUG.test(slug)) throw new HttpError(400, "VALIDATION_ERROR", "invalid question slug");
        const data = await upstreamCached(ctx, env, `/questions/${slug}/results`, { language: lang });
        return json(data.body, 200, { ...cors, "Cache-Control": publicClientCache(), "X-CiteMap-Cache": data.cache });
      }

      if (url.pathname === "/api/entity") {
        const id = (url.searchParams.get("id") || "").trim();
        if (!RE_ENTITY_ID.test(id)) throw new HttpError(400, "VALIDATION_ERROR", "id must be an entity UUID");
        const data = await upstreamCached(ctx, env, `/entities/${id}/overview`, { language: lang });
        return json(data.body, 200, { ...cors, "Cache-Control": publicClientCache(), "X-CiteMap-Cache": data.cache });
      }

      if (url.pathname === "/api/bundle") {
        const category = (url.searchParams.get("category") || "").trim();
        if (!RE_CATEGORY.test(category)) throw new HttpError(400, "VALIDATION_ERROR", "invalid category key");
        const requestedQuestion = (url.searchParams.get("question") || "").trim();
        if (requestedQuestion && !RE_SLUG.test(requestedQuestion)) {
          throw new HttpError(400, "VALIDATION_ERROR", "invalid question slug");
        }
        const bundle = await buildBundle(ctx, env, lang, category, requestedQuestion);
        return json(bundle, 200, { ...cors, "Cache-Control": publicClientCache() });
      }

      throw new HttpError(404, "NOT_FOUND", "unknown CiteMap route");
    } catch (err) {
      if (err instanceof HttpError) {
        return json({ error: err.message, code: err.code }, err.status, { ...cors, ...err.headers });
      }
      return json({ error: "Proxy error", code: "PROXY_ERROR" }, 502, cors);
    }
  },
};

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGIN || "*").split(",").map((s) => s.trim()).filter(Boolean);
  let allowOrigin = "*";
  if (!allowed.includes("*")) {
    allowOrigin = allowed.includes(origin) ? origin : allowed[0] || "";
  }
  const headers = {
    "Access-Control-Allow-Origin": allowOrigin,
    Vary: "Origin",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  return headers;
}

function publicClientCache() {
  return `public, max-age=${BROWSER_TTL_SECONDS}, stale-while-revalidate=3600`;
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

function kstDateKey(d = new Date()) {
  // KST = UTC+9, no DST
  const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  return {
    date: kst.toISOString().slice(0, 10),
    isSunday: kst.getUTCDay() === 0,
  };
}

async function takeQuotaToken(env) {
  // 선택적 KV 바인딩(CITEMAP_KV)이 있으면 일일 소프트 한도를 지킨다.
  if (!env.CITEMAP_KV) return;
  const { date, isSunday } = kstDateKey();
  const key = `quota:${date}`;
  const softLimit = isSunday
    ? Number(env.SUNDAY_SOFT_LIMIT || 80) // 일요일은 키 한도가 분당 10 / 하루 100
    : Number(env.DAILY_SOFT_LIMIT || 800);
  const cur = Number((await env.CITEMAP_KV.get(key)) || "0");
  if (cur >= softLimit) {
    throw new HttpError(
      503,
      "CITEMAP_QUOTA_GUARD",
      "Daily upstream-call safety limit reached. Cached answers remain available; try again after midnight KST."
    );
  }
  await env.CITEMAP_KV.put(key, String(cur + 1), { expirationTtl: 60 * 60 * 48 });
}

/** 업스트림 1회 호출 (캐시 없음). 키는 Authorization 헤더에만 쓴다. */
async function upstreamOnce(env, path, params) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${API_BASE}${path}?${qs}`, {
    headers: {
      Authorization: `Bearer ${env.GENRANK_API_KEY}`,
      Accept: "application/json",
      "User-Agent": "CiteMap/0.1 (GenRank contest entry)",
    },
    cf: { cacheTtl: 0 },
  });
  const ctype = res.headers.get("Content-Type") || "";
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch (_) {
    body = null;
  }
  if (!res.ok) {
    const status = res.status;
    const code = (body && body.code) || `UPSTREAM_${status}`;
    const message = (body && body.error) || "GenRank API error";
    const h = {};
    const retryAfter = res.headers.get("Retry-After");
    if (retryAfter) h["Retry-After"] = retryAfter;
    // 401/403은 키 문제이므로 브라우저에 자세한 원문을 넘기지 않는다.
    if (status === 401 || status === 403) {
      throw new HttpError(502, "UPSTREAM_AUTH_ERROR", "Upstream rejected the server key. Check the Worker secret.", h);
    }
    throw new HttpError(status, code, message, h);
  }
  if (!ctype.includes("application/json") || body === null) {
    // GenRank 웹사이트의 HTML 폴백(200 text/html)이 잡힌 경우 — 라우트 오타·비API 경로.
    throw new HttpError(502, "UPSTREAM_NOT_JSON", "GenRank returned a non-JSON page for this API path.");
  }
  return body;
}

/** 12시간 엣지 캐시(Cache API) + ETag 재검증 힌트 저장. */
async function upstreamCached(ctx, env, path, params) {
  const qs = new URLSearchParams(params);
  qs.sort();
  const cacheUrl = `${CACHE_ORIGIN}${encodeURIComponent(path)}?${qs.toString()}`;
  const cache = caches.default;
  const cacheKey = new Request(cacheUrl, { method: "GET" });
  const hit = await cache.match(cacheKey);
  if (hit) {
    const body = await hit.json();
    return { body, cache: "HIT" };
  }
  await takeQuotaToken(env);
  const body = await upstreamOnce(env, path, params);
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": `max-age=${EDGE_TTL_SECONDS}`,
    "X-CiteMap-Origin": "GenRank.com API v2",
  });
  ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(body), { status: 200, headers })));
  return { body, cache: "MISS" };
}

async function buildBundle(ctx, env, lang, category, requestedQuestion) {
  const calls = [];
  const run = async (path, params) => {
    const r = await upstreamCached(ctx, env, path, params);
    calls.push({ path, cache: r.cache });
    return r.body;
  };

  const detail = await run(`/categories/${category}`, { language: lang });
  const rankings = await run(`/categories/${category}/rankings`, { language: lang, limit: "10" });
  const questions = await run(`/categories/${category}/questions`, { language: lang, limit: "50" });
  const citations = await run(`/categories/${category}/citations`, { language: lang, limit: "20", urls: "3" });
  const graph = await run(`/categories/${category}/graph`, { language: lang, nodes: "20", domains: "10" });

  const active = (questions.questions || []).filter((q) => q.status === "active");
  const featured =
    (requestedQuestion && active.find((q) => q.slug === requestedQuestion)?.slug) ||
    [...active].sort((a, b) => (b.rank?.score || 0) - (a.rank?.score || 0))[0]?.slug ||
    null;

  let questionResults = null;
  if (featured) {
    questionResults = await run(`/questions/${featured}/results`, { language: lang });
  }

  const topEntityId = rankings.rankings?.[0]?.id || null;
  let entityOverview = null;
  if (topEntityId && RE_ENTITY_ID.test(topEntityId)) {
    entityOverview = await run(`/entities/${topEntityId}/overview`, { language: lang });
  }

  return {
    source: "GenRank.com API v2",
    attribution: "출처: GenRank.com",
    live: true,
    upstream_calls: calls.length,
    cache: calls,
    week_start: rankings.week_start,
    previous_week: rankings.previous_week,
    methodology_version: rankings.methodology_version,
    detail: { category: detail.category, ancestors: detail.ancestors, children: detail.children, rollup: detail.rollup },
    rankings: {
      week_start: rankings.week_start,
      previous_week: rankings.previous_week,
      methodology_version: rankings.methodology_version,
      total: rankings.total,
      rankings: rankings.rankings,
    },
    questions: { category: questions.category, total: questions.total, questions: questions.questions },
    citations,
    graph,
    featured_question: featured,
    question_results: featured && questionResults ? { [featured]: questionResults } : {},
    featured_entity: topEntityId,
    entity_overview: entityOverview,
  };
}
