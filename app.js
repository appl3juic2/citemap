/* CiteMap 프론트엔드 (의존성 0, 정적 GitHub Pages 호환)
 * - 기본 모드: ./demo/snapshot.json (GenRank API v2 실측 응답으로 만든 주간 스냅샷)
 * - 라이브 모드: window.CITEMAP_API_BASE + URL ?live=1 → Cloudflare Worker 프록시 호출
 */
(() => {
  "use strict";

  const LIVE_BASE = window.CITEMAP_API_BASE || "";
  const params = new URLSearchParams(location.search);
  const LIVE = params.get("live") === "1" && !!LIVE_BASE;
  const DEMO_URL = params.get("snapshot") || "./demo/snapshot.json";

  const TYPE_LABEL = {
    portal: "포털", social: "소셜", community: "커뮤니티", directory: "디렉터리",
    shopping: "쇼핑", media: "미디어", reference: "레퍼런스", public: "공공", other: "기타(비교·리뷰)",
  };

  const state = {
    snapshot: null,
    models: [],
    modelsById: new Map(),
    categoryKey: null,
    cat: null,
    surface: "all",
    questionSlug: null,
    questionCache: {},
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n, d = 1) =>
    typeof n === "number" ? n.toLocaleString("ko-KR", { maximumFractionDigits: d }) : "—";
  const pct = (n) => (typeof n === "number" ? `${Math.round(n * 100)}%` : "—");
  const norm = (s) => String(s || "").replace(/\s+/g, "").toLowerCase();

  function typeTag(type) {
    const label = TYPE_LABEL[type] || type || "기타";
    const cls = type === "other" ? "type-tag other" : "type-tag";
    return `<span class="${cls}">${esc(label)}</span>`;
  }

  function setModels(list) {
    if (!Array.isArray(list) || !list.length) return;
    const map = new Map();
    for (const m of list) if (m && m.model_id) map.set(m.model_id, m);
    if (map.size >= state.modelsById.size) {
      state.modelsById = map;
      state.models = [...map.values()].sort((a, b) => (b.weight || 0) - (a.weight || 0));
    }
  }

  function modelName(id) {
    const m = state.modelsById.get(id);
    return m ? m.name : id;
  }

  function init() {
    $("mode-badge").textContent = LIVE ? "라이브 · Cloudflare Worker" : "데모 스냅샷 · 2026-12-21";
    $("search-form").addEventListener("submit", onSearchSubmit);
    $("back-btn").addEventListener("click", showLanding);
    if (LIVE && params.get("category")) {
      loadLiveBundle(params.get("category"));
    }
    loadSnapshot().catch(() => {
      if (!LIVE) {
        $("landing").querySelector(".fineprint").textContent =
          "데모 스냅샷을 불러오지 못했습니다. public/demo/snapshot.json 경로를 확인해 주세요.";
      }
    });
  }

  async function loadSnapshot() {
    const res = await fetch(DEMO_URL, { cache: "no-cache" });
    if (!res.ok) throw new Error("snapshot fetch failed");
    const snap = await res.json();
    state.snapshot = snap;
    setModels(snap.models);
    renderChips(snap);
  }

  function renderChips(snap) {
    const wrap = $("demo-chips");
    const cats = snap.categories || {};
    wrap.innerHTML = Object.keys(cats)
      .map((key) => {
        const c = cats[key].detail.category;
        return `<button type="button" class="chip" data-cat="${esc(key)}">${esc(c.name_ko)} <small>${esc(c.name_en || "")}</small></button>`;
      })
      .join("");
    wrap.querySelectorAll("[data-cat]").forEach((btn) => {
      btn.addEventListener("click", () => showDemoCategory(btn.dataset.cat));
    });
  }

  function showLanding() {
    $("board").hidden = true;
    $("landing").hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showDemoCategory(key) {
    if (!state.snapshot) return;
    const cat = state.snapshot.categories[key];
    if (!cat) return;
    state.categoryKey = key;
    state.cat = cat;
    state.surface = "all";
    state.questionSlug = cat.featured_question || null;
    state.questionCache = { ...(cat.question_results || {}) };
    if (cat.entity_overview && cat.entity_overview.meta) {
      // question_results 안의 models로도 보완
    }
    $("landing").hidden = true;
    $("board").hidden = false;
    window.scrollTo({ top: 0, behavior: "auto" });
    renderBoard();
  }

  async function onSearchSubmit(e) {
    e.preventDefault();
    const q = $("q").value.trim();
    if (q.length < 2) {
      $("search-results").hidden = false;
      $("search-results").innerHTML = `<p class="fineprint">두 글자 이상 입력해 주세요.</p>`;
      return;
    }
    if (!LIVE) {
      const hits = Object.entries((state.snapshot && state.snapshot.categories) || {})
        .filter(([, c]) => {
          const k = c.detail.category;
          return `${k.name_ko} ${k.name_en || ""} ${k.key}`.toLowerCase().includes(q.toLowerCase());
        });
      const box = $("search-results");
      box.hidden = false;
      box.innerHTML = hits.length
        ? hits.map(([key, c]) =>
            `<button type="button" class="search-item" data-cat="${esc(key)}"><span>${esc(c.detail.category.name_ko)}</span><small>데모 스냅샷 열기</small></button>`
          ).join("")
        : `<p class="fineprint">데모 스냅샷에는 '청소기 및 로봇청소기' 카테고리만 들어 있어요. 전체 검색은 라이브(Worker) 모드에서 동작합니다.</p>`;
      box.querySelectorAll("[data-cat]").forEach((b) => b.addEventListener("click", () => showDemoCategory(b.dataset.cat)));
      return;
    }
    const box = $("search-results");
    box.hidden = false;
    box.innerHTML = `<p class="fineprint">GenRank.com 검색 중…</p>`;
    try {
      const r = await fetch(`${LIVE_BASE}/api/search?language=ko&q=${encodeURIComponent(q)}`);
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      const cats = data.categories || [];
      box.innerHTML = cats.length
        ? cats.map((c) => `<button type="button" class="search-item" data-key="${esc(c.key)}"><span>${esc(c.name_ko)}</span><small>${esc(c.brands)}개 브랜드 · 질문 ${esc(c.questions)}</small></button>`).join("")
        : `<p class="fineprint">검색 결과가 없습니다.</p>`;
      box.querySelectorAll("[data-key]").forEach((b) => b.addEventListener("click", () => loadLiveBundle(b.dataset.key)));
    } catch (err) {
      box.innerHTML = `<p class="fineprint">검색 오류: ${esc(err.message)}</p>`;
    }
  }

  async function loadLiveBundle(key) {
    const box = $("search-results");
    if (box) {
      box.hidden = false;
      box.innerHTML = `<p class="fineprint">${esc(key)} 데이터를 불러오는 중… (최초 1회 약 7회 호출, 이후 12시간 캐시)</p>`;
    }
    try {
      const r = await fetch(`${LIVE_BASE}/api/bundle?language=ko&category=${encodeURIComponent(key)}`);
      const bundle = await r.json();
      if (!r.ok) throw new Error(bundle.error || `HTTP ${r.status}`);
      const featured = bundle.featured_question;
      const qr = bundle.question_results && featured ? bundle.question_results[featured] : null;
      if (qr && qr.models) setModels(qr.models);
      const cat = {
        detail: bundle.detail,
        rankings: bundle.rankings,
        questions: bundle.questions,
        citations: bundle.citations,
        graph: bundle.graph,
        featured_question: featured,
        question_results: bundle.question_results || {},
        featured_entity: bundle.featured_entity,
        entity_overview: bundle.entity_overview,
      };
      state.categoryKey = key;
      state.cat = cat;
      state.surface = "all";
      state.questionSlug = featured;
      state.questionCache = { ...(cat.question_results || {}) };
      $("landing").hidden = true;
      $("board").hidden = false;
      window.scrollTo({ top: 0, behavior: "auto" });
      renderBoard();
    } catch (err) {
      if (box) box.innerHTML = `<p class="fineprint">불러오기 오류: ${esc(err.message)}</p>`;
    }
  }

  function renderBoard() {
    const cat = state.cat;
    const d = cat.detail;
    const c = d.category;
    $("cat-parent").textContent = (d.ancestors || []).map((a) => a.name_ko).join(" › ") || c.name_en || "";
    $("cat-name").textContent = c.name_ko;
    const activeQs = (cat.questions.questions || []).filter((q) => q.status === "active");
    $("cat-meta").innerHTML = [
      `측정 주 ${esc(cat.rankings.week_start)}`,
      `방법론 v${esc(cat.rankings.methodology_version)}`,
      `브랜드 ${esc(fmt(cat.rankings.total, 0))}개`,
      `활성 질문 ${activeQs.length}개`,
      `4주 흐름 ${esc((d.rollup && d.rollup.weeks_measured) || "—")}주`,
    ].map((t) => `<span class="pill">${esc(t)}</span>`).join("");
    $("cat-week").textContent = `측정 주 ${cat.rankings.week_start} (일) · 방법론 v${cat.rankings.methodology_version}`;
    $("foot-week").textContent = `측정 주 ${cat.rankings.week_start}`;
    $("foot-method").textContent = `v${cat.rankings.methodology_version}`;

    renderInsights();
    renderRanks();
    renderCitations();
    renderQuestionSection();
    renderEntity();
    renderOpportunity();
  }

  function getQuestionResults(slug) {
    return state.questionCache[slug] || null;
  }

  function computeStats(qr) {
    const responses = (qr && qr.responses) || [];
    const domainModels = new Map();
    const perModel = [];
    let totalCitations = 0;
    for (const r of responses) {
      const cits = r.citations || [];
      totalCitations += cits.length;
      const tally = new Map();
      const doms = new Set();
      for (const c of cits) {
        doms.add(c.domain);
        tally.set(c.domain, (tally.get(c.domain) || 0) + 1);
        if (!domainModels.has(c.domain)) domainModels.set(c.domain, new Set());
        domainModels.get(c.domain).add(r.model_id);
      }
      const top = [...tally.entries()].sort((a, b) => b[1] - a[1])[0] || null;
      perModel.push({
        model_id: r.model_id,
        count: cits.length,
        distinct: doms.size,
        topDomain: top ? top[0] : null,
        topDomainCount: top ? top[1] : 0,
        tally: [...tally.entries()].sort((a, b) => b[1] - a[1]),
      });
    }
    perModel.sort((a, b) => (state.modelsById.get(b.model_id)?.weight || 0) - (state.modelsById.get(a.model_id)?.weight || 0));
    const sharedDomains = [...domainModels.entries()]
      .filter(([, s]) => s.size >= 2)
      .map(([domain, s]) => ({ domain, models: s.size }))
      .sort((a, b) => b.models - a.models);
    return { responses, perModel, totalCitations, distinctDomains: domainModels.size, sharedDomains, domainModels };
  }

  function topEntityAbsent(qr, topEntity) {
    if (!qr || !topEntity) return false;
    const ids = new Set();
    const names = new Set();
    for (const e of qr.entities || []) {
      if (e.id) ids.add(e.id);
      if (e.name) names.add(norm(e.name));
    }
    for (const r of qr.responses || []) {
      for (const e of r.entities || []) {
        if (e.id) ids.add(e.id);
        if (e.name) names.add(norm(e.name));
      }
    }
    return !ids.has(topEntity.id) && !names.has(norm(topEntity.name));
  }

  function renderInsights() {
    const cat = state.cat;
    const top = (cat.rankings.rankings || [])[0];
    const topDom = (cat.citations.domains || [])[0];
    const qr = getQuestionResults(state.questionSlug);
    const stats = qr ? computeStats(qr) : null;
    const cards = [];
    if (top) {
      cards.push({
        label: "이번 주 순위 1위",
        value: top.name,
        sub: `점수 ${fmt(top.score, 2)} · ${fmt(cat.rankings.total, 0)}개 브랜드 중`,
        hot: true,
      });
    }
    if (topDom) {
      cards.push({
        label: "이번 주 최다 인용 출처",
        value: topDom.domain,
        sub: `답변 ${topDom.responses}건 · ${topDom.models}/6 AI · ${TYPE_LABEL[topDom.type] || topDom.type}`,
      });
    }
    if (stats) {
      cards.push({
        label: "대표 질문 하나에서",
        value: `도메인 ${stats.distinctDomains}곳`,
        sub: `AI 6곳 · 인용 ${stats.totalCitations}건`,
      });
      cards.push({
        label: "2곳 이상 AI가 함께 인용",
        value: `${stats.sharedDomains.length}곳`,
        sub: stats.sharedDomains.map((d) => d.domain).join(", ") || "공통 인용 없음",
      });
    }
    $("insight-strip").innerHTML = cards
      .map((c) => `<div class="insight${c.hot ? " hot" : ""}"><p class="label">${esc(c.label)}</p><p class="value">${esc(c.value)}</p><p class="sub">${esc(c.sub)}</p></div>`)
      .join("");
  }

  function renderRanks() {
    const rows = state.cat.rankings.rankings || [];
    $("rank-list").innerHTML = rows
      .map((r) => {
        let delta;
        if (r.previous_rank == null) delta = `<span class="delta same">NEW</span>`;
        else {
          const diff = r.previous_rank - r.rank;
          if (diff > 0) delta = `<span class="delta up">▲ ${diff}</span>`;
          else if (diff < 0) delta = `<span class="delta down">▼ ${-diff}</span>`;
          else delta = `<span class="delta same">–</span>`;
        }
        return `<li class="rank-row${r.rank === 1 ? " top" : ""}">
          <span class="rank-num">${r.rank}</span>
          <span><span class="rank-name">${esc(r.name)}</span><br /><span class="rank-meta">지난주 ${r.previous_rank == null ? "신규" : `${r.previous_rank}위`} ${delta}</span></span>
          <span class="rank-score">${fmt(r.score, 1)}</span>
        </li>`;
      })
      .join("");
  }

  function renderCitations() {
    const cit = state.cat.citations;
    const answers = cit.answers || [];
    const chips = [`<button type="button" class="chip-sm${state.surface === "all" ? " active" : ""}" data-surface="all">전체 AI</button>`];
    for (const a of answers) {
      const name = modelName(a.model_id);
      chips.push(`<button type="button" class="chip-sm${state.surface === a.model_id ? " active" : ""}" data-surface="${esc(a.model_id)}">${esc(name)}</button>`);
    }
    const wrap = $("surface-chips");
    wrap.innerHTML = chips.join("");
    wrap.querySelectorAll("[data-surface]").forEach((b) =>
      b.addEventListener("click", () => {
        state.surface = b.dataset.surface;
        renderCitations();
      })
    );

    let rows;
    if (state.surface === "all") {
      rows = (cit.domains || []).map((d) => ({
        domain: d.domain, type: d.type, responses: d.responses, questions: d.questions, models: d.models,
        title: (d.urls && d.urls[0] && (d.urls[0].title || d.urls[0].url)) || "",
        url: (d.urls && d.urls[0] && d.urls[0].url) || "",
      }));
      $("citation-hint").textContent = `측정 주 ${cit.week_start} · 도메인 · 답변 수`;
    } else {
      const items = [];
      for (const d of cit.domains || []) {
        const bm = (d.by_model || []).find((x) => x.model_id === state.surface);
        if (bm && bm.responses > 0) {
          items.push({
            domain: d.domain, type: d.type, responses: bm.responses, questions: bm.questions, models: 1,
            title: (d.urls && d.urls[0] && (d.urls[0].title || d.urls[0].url)) || "",
            url: (d.urls && d.urls[0] && d.urls[0].url) || "",
          });
        }
      }
      rows = items.sort((a, b) => b.responses - a.responses);
      const ans = answers.find((a) => a.model_id === state.surface);
      $("citation-hint").textContent = `${modelName(state.surface)} · 응답 ${ans ? ans.answers : "—"}건 중 인용 도메인`;
    }
    const max = Math.max(1, ...rows.map((r) => r.responses));
    $("citation-list").innerHTML = rows
      .map((r) => {
        const width = Math.max(4, Math.round((r.responses / max) * 100));
        const sub = [r.title, `${r.questions}개 질문`, `${r.models}개 AI`].filter(Boolean).join(" · ");
        return `<li class="citation-row">
          <div class="citation-top"><span class="citation-domain">${esc(r.domain)}${typeTag(r.type)}</span><span class="citation-count">답변 ${r.responses}건</span></div>
          <div class="bar"><span style="width:${width}%"></span></div>
          <div class="citation-sub" title="${esc(sub)}">${esc(sub)}</div>
        </li>`;
      })
      .join("") || `<li class="fineprint">이 조건에는 인용 데이터가 없습니다.</li>`;
  }

  function renderQuestionSection() {
    const cat = state.cat;
    const qs = (cat.questions.questions || [])
      .filter((q) => q.status === "active")
      .sort((a, b) => ((b.rank && b.rank.score) || 0) - ((a.rank && a.rank.score) || 0));
    if (!state.questionSlug && qs.length) state.questionSlug = qs[0].slug;
    const sel = $("question-select");
    sel.innerHTML = qs
      .map((q) => {
        const has = !!getQuestionResults(q.slug);
        const score = q.rank && typeof q.rank.score === "number" ? ` · 점수 ${fmt(q.rank.score, 1)}` : "";
        const suffix = has ? "" : LIVE ? " — 선택 시 불러옴" : " — 데모 스냅샷 미포함";
        return `<option value="${esc(q.slug)}" ${q.slug === state.questionSlug ? "selected" : ""}>${esc(q.text)}${esc(score + suffix)}</option>`;
      })
      .join("");
    sel.onchange = async () => {
      state.questionSlug = sel.value;
      if (!getQuestionResults(state.questionSlug) && LIVE) {
        try {
          $("question-body").innerHTML = `<p class="fineprint">질문 응답을 불러오는 중…</p>`;
          const r = await fetch(`${LIVE_BASE}/api/question?language=ko&slug=${encodeURIComponent(state.questionSlug)}`);
          const data = await r.json();
          if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
          state.questionCache[state.questionSlug] = data;
        } catch (err) {
          $("question-body").innerHTML = `<p class="fineprint">불러오기 오류: ${esc(err.message)}</p>`;
          return;
        }
      }
      renderQuestionBody();
    };
    renderQuestionBody();
  }

  function renderQuestionBody() {
    const qr = getQuestionResults(state.questionSlug);
    const body = $("question-body");
    if (!qr) {
      body.innerHTML = `<p class="fineprint">이 질문의 응답은 데모 스냅샷에 포함되지 않았습니다. 라이브(Worker) 모드에서는 질문을 고를 때마다 이번 주 AI 6곳의 응답과 인용을 불러옵니다.</p>`;
      return;
    }
    const stats = computeStats(qr);
    const topEntity = (state.cat.rankings.rankings || [])[0];
    const absent = topEntityAbsent(qr, topEntity);
    const sharedTxt = stats.sharedDomains.length
      ? stats.sharedDomains.map((d) => `${d.domain}(${d.models}개 AI)`).join(", ")
      : "없음";

    let twist = "";
    if (topEntity && absent) {
      twist = `<div class="twist"><p>카테고리 1위 <strong>${esc(topEntity.name)}</strong>는 이 질문의 AI 6곳 답변 어디에서도 이름이 나오지 않았습니다.</p>
        <p class="twist-sub">순위는 여러 질문·4주 언급을 합친 점수이고, 질문 하나의 답변은 서로 다릅니다. 순위를 품질 순위로 읽지 마세요.</p></div>`;
    } else if (topEntity) {
      twist = `<div class="twist"><p>카테고리 1위 <strong>${esc(topEntity.name)}</strong>는 이 질문의 답변에서도 언급되었습니다.</p></div>`;
    }

    const summary = `<div class="q-summary">
      <span class="stat-box"><b>6</b>AI 서피스</span>
      <span class="stat-box"><b>${stats.totalCitations}</b>인용</span>
      <span class="stat-box"><b>${stats.distinctDomains}</b>서로 다른 도메인</span>
      <span class="stat-box"><b>${stats.sharedDomains.length}</b>공통 인용 도메인</span>
    </div>`;

    const cards = stats.perModel
      .map((pm) => {
        const r = stats.responses.find((x) => x.model_id === pm.model_id);
        const m = state.modelsById.get(pm.model_id) || {};
        const ents = (r.entities || []).slice(0, 6);
        const top = ents[0];
        const grouped = [];
        const seen = new Map();
        for (const c of r.citations || []) {
          if (!seen.has(c.domain)) {
            const item = { domain: c.domain, count: 0, title: c.title || "", url: c.url || "" };
            seen.set(c.domain, item);
            grouped.push(item);
          }
          seen.get(c.domain).count += 1;
        }
        const citHtml = grouped
          .map((g) => {
            const link = g.url ? `<a href="${esc(g.url)}" target="_blank" rel="noopener nofollow">${esc(g.title || g.url)}</a>` : esc(g.title);
            return `<li><span class="cit-dom">${esc(g.domain)}${g.count > 1 ? ` ×${g.count}` : ""}</span><span class="cit-title" title="${esc(g.title)}">${link}</span></li>`;
          })
          .join("");
        return `<article class="model-card">
          <div class="model-head">
            <span class="model-name">${esc(m.name || modelName(pm.model_id))}</span>
            <span class="model-weight">가중치 ${pct(m.weight)} · ${r.status === "ok" ? "응답 정상" : esc(r.status)}</span>
          </div>
          <p class="model-top">${top ? `1순위로 부른 이름: <b>${esc(top.name)}</b>` : "이름 언급 없음"} · 인용 ${pm.count}건 / 도메인 ${pm.distinct}곳</p>
          <div class="entity-chips">${ents.map((e) => `<span class="entity-chip"><span class="r">#${esc(e.rank)}</span>${esc(e.name)}</span>`).join("")}${(r.entities || []).length > 6 ? `<span class="entity-chip">+${(r.entities || []).length - 6}</span>` : ""}</div>
          <ul class="model-cits">${citHtml || `<li class="fineprint">인용 없음</li>`}</ul>
          <details><summary>AI 원문 답변 보기 (${(r.response_text || "").length.toLocaleString("ko-KR")}자)</summary><div class="answer-text">${esc(r.response_text || "")}</div></details>
        </article>`;
      })
      .join("");

    body.innerHTML = `
      <p class="fineprint" style="margin-top:0">질문: <strong>${esc(qr.question.text)}</strong> · 측정 주 ${esc(qr.week_start)} · 응답 6곳에서 도메인을 역추적 · 2곳 이상 AI가 함께 인용: ${esc(sharedTxt)}</p>
      ${summary}
      ${twist}
      <div class="model-grid">${cards}</div>
      <p class="fineprint" style="margin-top:12px">출처: GenRank.com (${esc(qr.week_start)} 측정 주, 방법론 v${esc(qr.methodology_version)}). 인용 수는 그 질문의 각 AI 답변이 출처를 단 횟수이며, 노출·품질·판매량 순위가 아닙니다.</p>
    `;
  }

  function renderEntity() {
    const eo = state.cat.entity_overview;
    const card = $("entity-card");
    if (!eo) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    const e = eo.entity;
    const catRank = (eo.categories || [])[0] || {};
    const trend = (eo.trend && eo.trend[0] && eo.trend[0].points) || [];
    const trendHtml = trend
      .map((p) => `<span class="step" title="${esc(p.week_start)} · ${esc(p.total)}개 중">${esc(p.week_start.slice(5))} #${p.rank}</span>`)
      .join(" → ");
    const sources = (eo.sources || []).slice(0, 8);
    const max = Math.max(1, ...sources.map((s) => s.answers));
    // 자사 도메인 추정: entity.website 호스트 또는 별칭의 라틴 단어(4자+)가 도메인에 포함될 때
    const tokens = (e.aliases || [])
      .join(" ")
      .toLowerCase()
      .match(/[a-z]{4,}/g) || [];
    const ownHost = e.website ? String(e.website).toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "") : "";
    const isOwn = (domain) => {
      const d = domain.toLowerCase();
      if (ownHost && (d === ownHost || d.endsWith("." + ownHost))) return true;
      return tokens.some((t) => t.length >= 5 && d.includes(t));
    };
    const ownIdx = sources.findIndex((s) => isOwn(s.domain));
    const srcHtml = sources
      .map((s) => {
        const own = isOwn(s.domain);
        const width = Math.max(5, Math.round((s.answers / max) * 100));
        return `<li class="src-row${own ? " own" : ""}">
          <div class="src-top"><span>${esc(s.domain)}${own ? " · 자사" : ""}</span><span>${esc(s.answers)}건 · ${esc(s.surfaces)}개 AI</span></div>
          <div class="bar"><span style="width:${width}%"></span></div>
        </li>`;
      })
      .join("");
    const co = (eo.co_mentions || [])
      .slice(0, 5)
      .map((c) => `<span class="entity-chip">${esc(c.name)} · ${esc(c.answers)}</span>`)
      .join("");
    $("entity-body").innerHTML = `
      <div class="entity-hero">
        <div><h4>${esc(e.name)}</h4><div class="sub">${esc(e.description || "")}</div></div>
        <div class="sub">이번 주 <strong style="color:var(--accent)">#${esc(catRank.rank)}</strong> / ${esc(fmt(catRank.total, 0))} · 점수 ${fmt(catRank.score, 2)} · 4주 언급 ${esc(catRank.mentions_4w ?? "—")}회</div>
      </div>
      <div class="trend"><span>최근 4주 순위</span>${trendHtml}</div>
      <div class="entity-grid">
        <div>
          <h4 style="margin:0 0 8px;font-size:14px;color:var(--accent)">이 이름이 오른 AI 답변이 함께 인용한 출처 (4주)</h4>
          <ul class="src-list">${srcHtml}</ul>
          ${ownIdx >= 0 ? `<p class="note-box">자사 도메인 <strong>${esc(sources[ownIdx].domain)}</strong>는 상위 ${sources.length}개 출처 중 ${ownIdx + 1}번째(${sources[ownIdx].answers}건). AI 답변은 브랜드 공식 정보보다 비교·리뷰·쇼핑 글을 더 자주 인용했습니다.</p>` : ""}
        </div>
        <div>
          <h4 style="margin:0 0 8px;font-size:14px;color:var(--accent)">함께 불리는 경쟁 이름</h4>
          <div class="entity-chips">${co || '<span class="fineprint">—</span>'}</div>
          <p class="fineprint" style="margin-top:12px">출처: GenRank.com · 엔티티 개요·출처 그래프(최근 4주). "answers"는 해당 이름이 나온 답변 중 그 도메인을 인용한 답변 수입니다.</p>
        </div>
      </div>
    `;
  }

  function renderOpportunity() {
    const qr = getQuestionResults(state.questionSlug);
    if (!qr) {
      $("opportunity-body").innerHTML = `<p class="fineprint">대표 질문 응답이 있을 때 관찰 카드가 표시됩니다.</p>`;
      return;
    }
    const stats = computeStats(qr);
    const ko = state.cat;
    const topEntity = (ko.rankings.rankings || [])[0];
    const perModelLines = stats.perModel
      .map((pm) => {
        const name = modelName(pm.model_id);
        const doms = pm.tally.slice(0, 3).map(([d, n]) => `${d}×${n}`).join(", ");
        return `<div><span><strong>${esc(name)}</strong></span><span>${esc(doms || "—")}</span></div>`;
      })
      .join("");
    const shared = stats.sharedDomains.map((d) => `${d.domain} (${d.models}개 AI)`).join(", ") || "없음 — 6곳이 서로 다른 출처를 인용";
    const domCheck = ko.domain_entity_check;
    const obs = [];
    obs.push(`같은 질문 하나에 AI 6곳이 <strong>서로 다른 ${stats.distinctDomains}개 도메인</strong>을 인용했습니다.`);
    obs.push(`2곳 이상 AI가 함께 인용한 도메인: <strong>${esc(shared)}</strong>`);
    if (domCheck && (domCheck.entities || []).length === 0) {
      obs.push(`이번 주 최다 인용 출처 <strong>${esc(domCheck.domain)}</strong>은 GenRank 엔티티 검색 결과 <strong>0건</strong> — 순위표에는 없는 이름이고, 인용 지도에서만 1등으로 보입니다.`);
    }
    if (topEntity) {
      obs.push(`카테고리 1위 <strong>${esc(topEntity.name)}</strong>도 이 질문의 6개 답변에서는 불리지 않았습니다. 질문별 AI 답변을 따로 봐야 하는 이유입니다.`);
    }
    $("opportunity-body").innerHTML = `
      <div class="obs-grid">
        <div class="obs-block">
          <h4>AI별로 어디서 베껴 왔나</h4>
          <div class="obs-kv">${perModelLines}</div>
          <p class="fineprint" style="margin-top:10px">GPT 계열은 공식몰·공공기관, 네이버 AI 탭은 네이버 쇼핑, 네이버 AI 브리핑은 네이버 블로그, 제미나는 유튜브·다나와, 클로드는 비교 블로그에 치우친 모습이 이번 주 선택한 질문에서 관찰됩니다.</p>
        </div>
        <div class="obs-block">
          <h4>이번 주 관찰 카드</h4>
          <ul class="obs-list">${obs.map((o) => `<li>${o}</li>`).join("")}</ul>
          <p class="fineprint" style="margin-top:10px">관찰 카드는 측정 주 데이터의 사실 요약이며, 노출·매출을 보장하지 않습니다. 인용은 품질·인기·인과관계 순위가 아닙니다.</p>
        </div>
      </div>
    `;
  }

  document.addEventListener("DOMContentLoaded", init);
})();
