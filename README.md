# CiteMap (인용역추적) — 프로토타입 초안

GenRank.com 개발·영상 공모전 2027 · 참가번호 0067 · 개발 트랙 작품 「인용역추적 (CiteMap)」의 MVP 코드 초안입니다.
(기준일 2026-12-21, GenRank API v2 실측 검증 완료 — 검증 기록은 `documents/genrank-2027/api-verification-2026-12-21/`,
설계 문서는 `documents/genrank-2027/citemap-api-spec.md`)

> 한 줄 소개: **GenRank.com API v2로 AI 6곳의 추천 순위와 실제로 인용한 출처를 나란히 놓고 역추적하는 지도.**
> "이번 주 AI 답변에 가장 많이 인용된 도메인은 누구이며, 어떤 AI가 어디서 베껴 왔는가"를 보여주고,
> 순위 1위 브랜드조차 자사 사이트가 아닌 비교·리뷰 글에서 인용된다는 사실을 데이터로 드러냅니다.

## 배포 주소

- **데모 페이지 (GitHub Pages)**: https://appl3juic2.github.io/citemap/
- **공개 저장소**: https://github.com/appl3juic2/citemap (public · `main` / root 서빙)

## 폴더 구조 (저장소 루트 = 정적 프론트)

```
citemap/
├── index.html                  # GitHub Pages가 루트에서 바로 서빙 (의존성 0)
├── styles.css
├── app.js                      # 데모 스냅샷 / 라이브(Worker) 겸용
├── config.js                   # Worker 주소(CITEMAP_API_BASE) — 비밀값 아님
├── demo/snapshot.json          # 2026-12-20 측정 주 실측 응답 스냅샷 (130.6KB, 키 없음)
├── .nojekyll                   # Jekyll 처리 없이 정적 파일 그대로 서빙
├── worker/                     # Cloudflare Worker 무료 프록시 (키 은닉 + 12h 캐시 + 쿼터 가드)
│   ├── wrangler.toml
│   └── src/index.js
├── scripts/
│   └── build_demo_snapshot.py  # raw 검증 응답 → demo/snapshot.json 재생성
├── .gitignore
└── README.md
```

## 지금 바로 확인 (데모 모드)

저장소 루트가 서버·빌드 없이 정적 호스팅만으로 동작합니다.

```bash
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000
```

- 첫 화면에서 **「청소기 및 로봇청소기」** 칩을 누르면 대시보드가 열립니다.
- 스냅샷에는 실측 데이터(2026-12-20 주, 방법론 7.2)가 들어 있습니다:
  - 카테고리 순위 Top 10 / 인용 출처 Top 20(AI 서피스 필터 6개)
  - 질문 `흡입력 좋은 무선청소기 추천해 줘`의 AI 6곳 응답·원문·인용(36건/18도메인)
  - 엔티티 개요 `로보락 S10 MaxV Ultra`(최근 4주 순위 3→2→1→1, 함께 인용된 출처)
- 스냅샷 재생성: `python3 scripts/build_demo_snapshot.py --raw <검증 raw 폴더> --out demo/snapshot.json`

## 라이브 모드 (전체 카테고리·검색·모든 질문)

브라우저는 GenRank API를 직접 호출할 수 없습니다(**CORS 헤더 없음**, OPTIONS 204에 `Access-Control-Allow-Origin` 없음).
그래서 키는 Cloudflare Worker secret에만 두고, 프론트는 Worker만 호출합니다.

### 1) Worker 준비

```bash
cd projects/citemap/worker
npx wrangler login
# (선택·권장) 일일 소프트 한도 카운터용 KV
npx wrangler kv namespace create CITEMAP_KV
# → 출력된 id를 wrangler.toml의 [[kv_namespaces]] 주석을 풀고 붙여넣기

# 키는 파일에 쓰지 않는다. 터미널 프롬프트에 한 번 입력한다.
npx wrangler secret put GENRANK_API_KEY

npx wrangler deploy
```

- `wrangler.toml`의 `ALLOWED_ORIGIN`을 배포 후 GitHub Pages 주소(예: `https://appl3juic2.github.io`)로 좁힙니다.
- 키는 `GENRANK_API_KEY` 하나만 쓰며, 코드·`wrangler.toml`·프론트·Git 어디에도 남기지 않습니다.
  (대회 규정: 저장소에 API 키를 올리면 실격)
- 동작: `/api/search`(카테고리 검색), `/api/bundle`(대시보드 1회용 묶음: 7콜), `/api/question`, `/api/entity`.
  모든 업스트림 응답은 Cache API에 **12시간** 캐시, 브라우저에는 5분 캐시.
  KV가 있으면 평일 800콜/일·일요일 80콜/일에서 업스트림 호출을 멈춥니다(키 한도는 평일 1,000/일·일요일 100/일).

### 2) 프론트 연결

`config.js`의 `window.CITEMAP_API_BASE`에 Worker 주소를 넣고, 페이지를 `?live=1`로 엽니다.
예: `https://appl3juic2.github.io/citemap/?live=1`

### 3) GitHub Pages 배포 (완료)

- 공개 저장소 `appl3juic2/citemap`의 `main` 브랜치 루트가 곧 사이트입니다 (`Deploy from branch` · `main` / `/`, `.nojekyll` 포함).
- 배포 주소: https://appl3juic2.github.io/citemap/ — 모든 자산은 상대 경로(`./styles.css`, `./app.js`, `./demo/snapshot.json`)라 하위 경로 `/citemap/`에서도 그대로 동작합니다.
- 제출 시 필요한 것은 **배포 주소 + 공개 저장소 커밋 주소**이며, 화면 하단에 항상
  `출처: GenRank.com · 측정 주 YYYY-MM-DD · 방법론 vX.Y`가 표시됩니다.

## 검증된 데이터 요지 (2026-12-21 실측)

- 측정 주 `2026-12-20`(일) 완료 · 방법론 `7.2` · 한국어 인덱스 질문 2,938개
- AI 서피스 6곳: GPT-6 Luna 25% · Naver AI Briefing 23% · Claude Haiku 5.5 19% · Gemini 3.5 Flash-Lite 16% · Google AI Overviews 9% · Naver AI Tab 8%
- `청소기 및 로봇청소기` 카테고리(브랜드 427·활성 질문 8)
  - 순위 1위 `로보락 S10 MaxV Ultra`(66.92점) → 최근 4주 3→2→1→1
  - 이번 주 최다 인용 출처: `nosearch.com` 13답변·7질문·4개 AI / `blog.naver.com` 11 / `youtube.com` 10
  - 질문 `흡입력 좋은 무선청소기 추천해 줘`: AI 6곳이 **서로 다른 18개 도메인**을 인용, 2곳 이상 AI가 함께 인용한 도메인은 **`nosearch.com` 1곳**
  - 이 질문의 6개 답변 어디에도 순위 1위 `로보락 S10 MaxV Ultra` 이름은 없음(카테고리 순위는 4주·여러 질문 합산 점수)
  - `nosearch.com`은 GenRank 엔티티 검색 결과 0건 — 순위표에 없는 이름이 인용 지도 1등

## 남은 작업 (MVP 완성까지)

- [x] GitHub Pages 공개 저장소(`appl3juic2/citemap`) 생성·커밋·배포
- [ ] Worker 실배포 + KV 연결
- [ ] 엔티티 전환(1위 외 다른 브랜드 개요), 질문별 4주 히스토리 차트, 카테고리 이력 스파크라인
- [ ] 주간 스냅샷 자동 갱신(일요일 측정 완료 후 `/runs` 확인 → snapshot 재생성)
- [ ] 접근성·에러 배너·오프라인(PWA) 다듬기, Lighthouse 모바일 점검
- [ ] 작품 소개 문구·스크린샷·제출 링크 정리 (마감 2027-01-11 23:59)
