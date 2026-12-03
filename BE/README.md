# APP (Auto Parking Plan) — 백엔드 + AI

주소를 입력하면 그 땅에 적용되는 **건축·주차 법규를 근거(법률 → 시행령 → 조례)와 함께 정리**하고,
주차장을 지을 수 있는 부지라면 **법정 치수로 계산한 주차장 배치안을 지도용 GeoJSON** 으로 돌려주는 웹 서비스의 서버입니다.
로그인·결제 없이 누구나 쓰는 공개 API 와, 검수자용 관리자 API 로 구성됩니다. (프론트엔드는 별도)

- 1차 지원 지역: **대구광역시 수성구**
- 실행 환경: macOS · Windows · Linux, **JDK 21** / 운영: AWS (ECS Fargate + RDS PostgreSQL + S3)
- 스택: Spring Boot 4.1 (Spring MVC, Data JPA/Hibernate 7, Flyway), Jackson 3, JTS·Proj4J(배치 기하), jsoup·PDFBox(법령 원문), Anthropic Java SDK
- DB: 로컬·테스트 **H2**(설치 불필요, `var/app.mv.db`), 운영 **PostgreSQL 16**
- 설정은 환경변수 또는 `.env` (`DATABASE_URL`, `ADMIN_TOKEN`, `LLM_PROVIDER` …, [`.env.example`](.env.example))

## 무엇을 하나요

1. **주소 검색** → 필지(PNU) 확정 → 대지면적·지목·용도지역·경계 조회 (도로명주소·브이월드 API)
2. **법규 검토** — 용도지역별 건축 가능 용도, 건폐율·용적률(참고 면적 계산), 주차구획·차로 폭, 별도 확인 항목(도로·건축선·높이·특화구역)
   - 결과는 `검토 가능 / 조건부 검토 / 별도 확인 필요` 세 상태와 근거 원문으로 답하고, 허가 여부를 단정하지 않습니다.
3. **쉬운 설명 (AI)** — 확정된 검토 결과를 토지소유주·설계 실무자용 문장으로 바꾸고, **원문과 대조하는 사후 검증을 통과한 문장만** 보여줍니다.
4. **주차장 배치 시뮬레이션** — 조례상 주차장을 검토할 수 있는 부지에서 직각·60°·45°·평행 배치안(주차구획·차로·출입구)을 계산합니다.

원칙: 법규 값은 수집한 **원문에 그대로 있는 것만** 쓰고, **사람이 승인한 규칙만** 검토에 씁니다. AI 는 법규를 판단하지 않습니다.

## 빠르게 실행하기

아래 명령은 모두 `BE/` 폴더에서 실행합니다. 윈도우는 `./gradlew` 대신 `gradlew.bat` 를 씁니다. JDK 21 이 없으면 Gradle 이 자동으로 받습니다.
외부 API 키 없이도 **모의 공공 API + 실제 수집한 법규 원문**으로 전체 흐름을 돌릴 수 있습니다.

### 1) 빌드 + 테스트

```bash
./gradlew build
```

실행 파일은 `server/build/libs/app.jar` 입니다.

### 2) 한 번에 검증 (권장)

모의 공공 API 서버와 백엔드(bootstrap → serve)를 실제 프로세스로 띄워 전체 흐름을 점검합니다 (예시 필지 10개 × 조건 2개, 오류·보안·검수 흐름, 점검 554건).

```bash
java -jar server/build/libs/app.jar e2e-verify --report var/e2e_report.json
```

별도 검토 워커 프로세스(AWS 구성과 같음)로 돌리려면 `--executor worker`, PostgreSQL 로 돌리려면 `E2E_DATABASE_URL=postgresql://app:app@localhost:5432/app` 를 줍니다.

### 3) 직접 띄워 보기

터미널 1 — 모의 공공 API (도로명주소·브이월드·건축HUB 응답 재현, 예시 필지 12개, `data/mock/parcels.json`. 배경지도 타일은 타일 경계선만 있는 빈 그림):

```bash
java -jar server/build/libs/app.jar mockserver --port 8090
```

터미널 2 — DB 준비(원문 적재 + 기록된 추출 결과 + 개발용 일괄 승인) 후 API 서버. 맥/리눅스:

```bash
export JUSO_API_KEY=mock JUSO_BASE_URL=http://127.0.0.1:8090 VWORLD_API_KEY=mock VWORLD_DATA_URL=http://127.0.0.1:8090 VWORLD_NED_URL=http://127.0.0.1:8090 VWORLD_WMTS_URL=http://127.0.0.1:8090 BUILDING_HUB_KEY=mock BUILDING_HUB_URL=http://127.0.0.1:8090 LLM_PROVIDER=fake ADMIN_TOKEN=local-admin-token
```

```bash
java -jar server/build/libs/app.jar bootstrap --approve-as dev-reviewer --ack-warnings --confirm-transcriptions
```

```bash
java -jar server/build/libs/app.jar serve --port 8000
```

윈도우(PowerShell)는 환경변수를 `$env:JUSO_API_KEY="mock"` 처럼 넣거나, 같은 값을 `.env` 파일에 적어 둡니다 (`.env.example` 참고).

확인: <http://127.0.0.1:8000/docs> (API 문서, 운영에서는 꺼짐), `curl http://127.0.0.1:8000/healthz`

### 4) Docker (PostgreSQL + 별도 워커 + 모의 공공 API)

```bash
docker compose up --build
```

```bash
docker compose run --rm bootstrap
```

모든 컨테이너가 같은 이미지(`app.jar`)를 씁니다 — 모의 공공 API 도 `app.jar mockserver` 입니다.

## 운영·개발 명령 (CLI)

`java -jar app.jar <명령>`

| 명령 | 하는 일 |
|---|---|
| `serve [--host] [--port]` | API 서버 (기본 127.0.0.1:8000) |
| `worker [--poll 1.0]` | 검토 작업 워커 (`REVIEW_EXECUTOR=worker`) |
| `bootstrap [--approve-as 이름]` | 관할 + 원문 적재 + 기록된 추출 결과 적재 (+ 개발용 일괄 승인, 운영에서는 거부) |
| `ingest-sources [--dir]`, `load-extractions [--dir]` | 원문 번들·추출 결과만 적재 |
| `extract --document-key K` | LLM 으로 규칙 추출 (LLM 키 필요) |
| `pending`, `approve RULE_ID --reviewer 이름` | 검수 대기 목록, 규칙 승인 |
| `refresh-sources` | 국가법령정보 Open API 로 원문 재수집 (매일, `LAWGO_OC` 필요) |
| `init-db` | 스키마 생성 (Flyway) |
| `check-config` | 설정만 검사 (운영 배포 전 확인: 약한 `ADMIN_TOKEN`·http 외부 주소면 종료 코드 2) |
| `mockserver [--host] [--port] [--slow-delay] [--fixtures]` | 모의 공공 API 서버 (예시 필지 12개, 인증키 `invalid` 는 인증 오류, `slow` 필지는 지연 응답) |
| `e2e-verify [--report] [--executor thread\|worker] [--keep]` | 종단 검증 — 모의 서버 + bootstrap + serve(+worker) 를 실제 프로세스로 띄워 점검 (`E2E_DATABASE_URL` 로 PostgreSQL) |
| `fetch-lawgo-sources`, `fetch-lawgo-supplements` | (개발용) law.go.kr 화면에서 원문 번들·보충 자료(별표 PDF·표 이미지) 수집 → `data/legal_sources` |
| `build-seed-extractions` | (개발용) 원문 번들에서 규칙형 추출기로 `data/seed/extractions/*.json` 을 다시 만든다 |

## API

공개 API(비로그인)와 관리자 API(`X-Admin-Token` 헤더). 자세한 요청·응답은 서버의 `/docs`(Swagger, 운영에서는 꺼짐).

| 공개 | |
|---|---|
| `GET /v1/address/search?q=` | 주소 후보 (도로명, 지번, PNU, 좌표, 지원 여부). 검색어는 한글·영문·숫자·공백과 `- . , ( ) [ ] ·` 만 받고, 그 밖의 문자나 SQL 예약어가 있으면 도로명주소 API 를 부르지 않고 422 (`docs/SECURITY.md` 5.5) |
| `GET /v1/parcels/{pnu}` | 필지 — 대지면적, 지목, 도로접면(`road_side`)·토지형상(`land_shape`)·지형높이(`terrain_height`)·토지이용상황(`land_use_status`), 용도지역·지구·구역, GeoJSON 경계, 출처·조회시각 (`?refresh=true` 는 10분에 한 번만 외부 재조회) |
| `GET /v1/parcels/at?lng=&lat=` | 지도 클릭 → 필지 (응답은 `GET /v1/parcels/{pnu}` 와 같음) |
| `POST /v1/reviews` | 검토 시작 → 202 `{review_id}` (`pnu`, `as_of_date`, `audience`, `inputs`) |
| `GET /v1/reviews/{id}` | 진행 중이면 단계별 진행 상태, 끝나면 검토 결과 전체 (`review_result@1.0`) |
| `GET /v1/rules/{rule_id}/basis` | 근거 상세 — 근거 트리 + 원문 조문 + 국가법령정보센터 링크 |
| `GET /v1/regions` | 지원 지역 |
| `POST /v1/reviews/{id}/parking-simulations` | 주차장 배치 시뮬레이션 (지도 오버레이용 GeoJSON). 주차장 설치 가능 여부(`eligibility.status`)가 미확인(`MANUAL_CHECK`)이면 계산을 보류하고(`include_unverified=true` 로 참고 배치 요청 가능), 건설 불가(`NOT_PERMITTED`: 지목이 도로·하천 등 공공시설 용지이거나 승인된 용도 목록에 주차장 관련 용도가 없음)이면 계산하지 않고 경고 문구(`message`, 사유 코드 `PARKING_NOT_PERMITTED`)를 돌려준다. 기존 건물은 아래 '기존 건물을 피하는 배치' 참고 |
| `GET /v1/map/config` | 화면이 쓸 배경지도 타일 소스 — 브이월드 키가 있으면 `{"tiles": {"provider": "vworld", "normal", "satellite", "min_zoom", "max_zoom"}}`, 없으면 `{"tiles": null}` |
| `GET /v1/map/tiles/{layer}/{z}/{x}/{y}` | 배경지도 타일 이미지 (`layer` = `base`·`satellite`, 줌 6~19, 표준 XYZ 번호). 브이월드 타일을 서버 키로 대신 받아 준다 — `Cache-Control: public, max-age=86400` |
| **관리자** | |
| `GET /admin/extractions`, `GET /admin/rules`, `GET /admin/rules/{id}` | 추출 결과·검수 대기 규칙·원문 하이라이트 + 원장 초안 |
| `POST /admin/rules/{id}/approve\|reject\|edit` | 규칙 승인·반려·값 수정 |
| `POST /admin/ledgers/{id}/facts/{fact_key}`, `.../dismissals`, `.../approve` | 사실 원장 수정·후보 제외·승인 |
| `POST /admin/documents/{id}/refetch`, `POST /admin/extractions/run` | 원문 재수집(`LAWGO_OC`), AI 추출 실행(LLM) |
| `POST /admin/zones` | L4 특화구역 수동 등록 (고시, 경계 또는 PNU 목록) |
| `GET /admin/verifications/{report_id}`, `GET /admin/alerts`, `POST /admin/explanations/purge` | 사후 검증 보고서, 검수 알림, 설명 캐시 삭제 |

필지 응답의 `land_shape`(예: 정방형·가로장방·사다리형·부정형)·`terrain_height`(예: 평지·완경사)·`land_use_status`(예: 단독·상업용·주차장)는 브이월드 토지특성(`getLandCharacteristics`, 가장 최근 기준연도)의
`tpgrphFrmCodeNm`·`tpgrphHgCodeNm`·`ladUseSittnNm` 값입니다. 키는 늘 있고 값은 문자열 또는 `null` 입니다.

- **값 없음 표기**: 원천 값이 '지정되지않음'·'-'·빈 값(공백만 포함)이거나 필드가 없으면 `null` — 도로접면(`roadSideCodeNm` → `road_side`)과 같은 해석 규칙입니다 (`VWorld.specifiedName`).
  토지임야는 받았는데 토지특성에 그 필지 자료가 없을 때도 같습니다. 조회 실패가 아니므로 `road_side` 와 함께 이전 값을 `null` 로 덮고, 이것 때문에 `PARCEL_PARTIAL` 이 붙지는 않습니다.
- **저장**: DB 열을 늘리지 않고 필지 캐시의 `source_meta.land_attributes` 에 저장합니다. 이 항목이 생기기 전에 저장된 캐시는 다시 조회될 때(만료 30일 또는 `?refresh=true`)까지 `null` 입니다.
- **토지특성을 받지 못했을 때** (`PARCEL_PARTIAL`): 처음 조회면 세 값과 `road_side` 모두 `null` 입니다. 다시 조회할 때는 세 값이 늘 이전 값을 유지하지만 `road_side` 는 경우에 따라 다릅니다.

  | 다시 조회할 때 | `land_shape`·`terrain_height`·`land_use_status` | `road_side` |
  |---|---|---|
  | 토지임야·토지특성 모두 실패 (또는 지적도 조회 실패로 저장된 정보 표시) | 이전 값 | 이전 값 |
  | 토지특성만 실패하고 토지임야(`ladfrlList`)는 받은 부분 결과 | 이전 값 | **`null` 로 덮임** |

  두 번째 경우 `road_side` 를 덮는 것은 파이썬판부터의 동작이라 그대로 두었습니다 (검토의 도로 안내 문구가 이 값을 씀). 그래서 이때는 `road_side` 가 `null` 인데 `land_shape` 등에는 이전 값이 보일 수 있습니다
  (`ParcelLandAttributesTest` 가 두 경우를 확인).
- 검토 결과(`review_result`)의 `parcel` 에는 넣지 않습니다.

오류는 모두 `{"error": {"code", "message", "details"?}}` 형식입니다 (요청 제한 429 + `Retry-After`, 본문 상한 413, 대기열 상한 503).

배경지도 타일을 서버가 대신 받아 주는 이유: 필지 경계(브이월드 연속지적도)는 브이월드 배경지도 위에서만 건물·도로와 정확히 맞습니다 (OpenStreetMap·Esri 타일은 국내 지적과 6~10m 어긋남). 브이월드 타일 주소에는 인증키가 들어가므로 브라우저가 직접 부르지 않고 `/v1/map/tiles` 를 거칩니다. 타일 오류: 번호·레이어가 틀리면 422 `INVALID_REQUEST`, 그 타일이 없거나(서비스 제공영역 밖) 키가 설정되지 않았으면 404 `TILE_NOT_FOUND`, 브이월드 장애·시간 초과·키 오류는 503 `UPSTREAM_UNAVAILABLE`. 타일 주소는 `VWORLD_WMTS_URL`(기본 `https://api.vworld.kr`)로 바꿉니다 — 모의 서버를 쓸 때는 다른 브이월드 주소와 함께 모의 서버로 돌려야 합니다 (안 돌리면 모의 키로 실제 브이월드를 불러 타일이 전부 404).

### 기존 건물을 피하는 배치

배치를 계산할 때 브이월드 2D 데이터 API '도로명주소 건물'(`LT_C_SPBD`)에서 대지 경계 상자와 겹치는 건물 윤곽선을 받는다 (필지·경계 상자별로 24시간 메모리 캐시, 실패는 캐시하지 않음).

- **지적 좌표로 옮겨 비교**: 건물 윤곽선은 위성사진 기준이고 연속지적도는 동네마다 수 m~20 m 밀려 있으므로, 필지의 `display_shift`(아래 '지적선 ↔ 위성지도 보정')가 있으면 건물 조회 상자를 그만큼 옮기고 받은 윤곽선을 반대로 옮겨 지적 좌표에서 겹침을 본다. 응답의 건물 도형도 지적 좌표다.
- **대지 위 건물**: 대지와 겹친 면적이 윤곽선의 10% 이상이고 1㎡ 이상인 건물. 지적도와 건물 윤곽선은 1m 안팎 어긋날 수 있어, 경계를 살짝 넘은 이웃 건물은 뺀다. 건물관리번호 앞자리(최초 등록 때의 필지번호)는 합필·분할 뒤 필지번호와 다를 수 있어 쓰지 않는다.
- **요청** `existing_buildings`: `keep`(기본, 건물과 그 둘레 1.0m 를 빼고 배치) 또는 `ignore`(철거 가정, 건물을 무시). 다른 값은 422.
- **엔진**: 사용 가능 영역 = (대지를 setback 만큼 줄인 것) − (건물을 1.0m 키운 것). 진입로·차로는 건물 윤곽선을 지나지 못한다. 건물이 대지를 가르면 넓은 조각부터 4곳까지 따로 배치하고(조각마다 출입구 하나) 같은 주차 형식끼리 합쳐 대안 하나로 낸다. 이때 `layers.gate` 는 MultiPoint, `gate_opening` 은 MultiLineString, `usable_area` 는 MultiPolygon. 건물이 없으면 결과는 예전과 바이트까지 같다 (`EngineObstaclesTest`, 동등성 시험).
- **응답** (`simulated: true` 일 때만, 브이월드 키가 없으면 블록 없음):

```json
"existing_buildings": {
  "mode": "keep", "status": "applied", "count": 1, "area_m2": 98.6, "clearance_m": 1.0,
  "source": "브이월드 도로명주소 건물",
  "features": {"type": "FeatureCollection", "features": [{"type": "Feature", "geometry": {"type": "MultiPolygon", "coordinates": []},
               "properties": {"id": "건물관리번호", "name": "건물명", "floors": 2}}]}
}
```

`status`: `applied`(유지, 건물 있음) · `ignored`(철거 가정, 건물 있음) · `none`(대지 위 건물 없음) · `unavailable`(조회 실패, `features: null`, 건물 없이 계산). `params.existing_buildings` 에 요청 값을 돌려준다.
- **사유 코드**: `EXISTING_BUILDINGS_EXCLUDED`(건물을 뺐음), `SITE_SPLIT_BY_BUILDINGS`(갈라진 영역 여러 곳에 배치), `EXISTING_BUILDINGS_UNAVAILABLE`(조회 실패).
- **한계**: 도로명주소가 붙은 건물만 있다 (주소 없는 부속 건물·가설물, 조경·담장·나무는 없다). 둘레 1.0m 는 법규 값이 아니라 문 열림·보행 여유를 둔 참고값이다.
- **모의 데이터**: `data/mock/parcels.json` 의 `building_footprints` — S01(대지 모서리 단독주택), S07(대지를 가로질러 둘로 나누는 창고). 모의 서버는 `LT_C_SPBD` 의 BOX 검색만 지원한다.

### 지적선 ↔ 위성지도 보정 (`display_shift`)

브이월드 연속지적도(`LP_PA_CBND_BUBUN`)는 종이 지적도를 옮긴 것이라 위성사진·건물 윤곽선보다 동네마다 수 m~20 m 밀려 있다 (수성구에서 2~19 m 측정, 작은 필지일수록 눈에 띈다). 공식 좌표는 그대로 두고 **화면에 그릴 때만** 옮기도록 이동량을 추정해 준다.

- **추정** (`AlignmentEstimator`): 필지 중심 ±120 m 의 지적선과 건물 윤곽선(`LT_C_SPBD`)을 격자로 그려, 지적선을 (동, 북) 으로 옮겼을 때 건물 안쪽(가장자리 1 m 제외)을 가로지르는 양이 가장 작은 이동량을 찾는다. 1 m 격자로 ±25 m, 그 주변을 0.25 m 격자로. 같은 점수가 넓게 이어지면 그 가운데.
- **믿을 때만**: 지적·건물이 각각 12개 이상, 옮긴 점수가 원래의 60% 이하, 탐색 범위 끝이 아님. 아니면 `insufficient` 로 저장하고 `display_shift: null` (옮기지 않음). 1 m 안팎의 어긋남은 가려내지 못한다.
- **저장**: 필지 캐시 `source_meta.alignment` (`{v, status, east_m, north_m, score_ratio, cadastral_count, building_count, estimated_at}`). 경계가 바뀌지 않으면 다시 조회해도 그대로 쓰고, `v`(`CadastralAlignment.VERSION`)가 바뀌면 다시 추정한다. 조회 실패는 저장하지 않는다. 필지당 브이월드 2회(주변 필지 1페이지, 주변 필지가 12개 이상일 때만 건물 1페이지).
- **응답**: `GET /v1/parcels/{pnu}` 와 검토 결과 `parcel.location.display_shift` = `{"east_m": 5.0, "north_m": -19.0}` 또는 `null`. `geometry`·면적·검토·CAD(DXF)는 공식 지적 좌표 그대로다.

## 구조

Gradle 멀티 모듈입니다.

| 모듈 | 내용 |
|---|---|
| `common` | JSON 직렬화·해시, 반올림, 문자열 공백·코드포인트 도우미, HTTP 전송(응답 크기·시간 상한) |
| `external` | 도로명주소·브이월드·건축HUB 클라이언트, PNU, 용도지역 코드 |
| `legal` | 국가법령정보 원문 수집·해석 (DRF XML, 화면 HTML, 조문 구조), 수집 도구 |
| `parking` | 주차장 배치 시뮬레이션 엔진 |
| `ai` | LLM 호출(Anthropic·OpenAI·fake), 사후 검증기, JSON Schema 검증, 프롬프트·스키마 자원 |
| `db` | JPA 엔티티 22개·저장소, Flyway 마이그레이션 (H2·PostgreSQL) |
| `server` | Spring Boot 앱: API, 검토 엔진·설명·추출·검수 서비스, 보안 필터, CLI, 모의 공공 API 서버·종단 검증 도구 |

`data/` — 법령 원문 번들(`legal_sources`), 기록된 추출 결과·관할(`seed`), 모의 공공 API 의 예시 필지(`mock`).
`external`·`legal`·`parking`·`ai`·`common` 은 Spring 에 의존하지 않는 순수 자바 라이브러리입니다.

이 백엔드는 파이썬(FastAPI) 구현을 자바로 옮긴 것입니다 — 이식 규칙·알려진 차이는 [`docs/PORTING.md`](docs/PORTING.md), 대조 검증 기록은 [`docs/VERIFICATION.md`](docs/VERIFICATION.md).

## 보안

요청 제한(IP·경로 묶음별 토큰 버킷, 429 + Retry-After — 경로 변형·%인코딩에도 같은 묶음), 본문 크기 제한(청크 전송 포함 413), 관리자 토큰 상수 시간 비교 + 대입 잠금,
X-Forwarded-For 위조 방지(`TRUSTED_PROXY_HOPS`, 서버는 전달 헤더로 연결 주소를 바꾸지 않음), 보안 헤더·운영 HSTS,
운영에서 API 문서 비공개·약한 관리자 토큰이나 http 외부 API 주소면 시작 거부, 저장형 XSS 차단(http/https 링크만), 구역 경계 GeoJSON 검사,
계산식 화이트리스트 파서, 오류 응답에 내부 정보 미노출(Tomcat 단계 오류 포함), 인증키 로그 가림, 외부 응답 크기·시간 상한, XML 외부 엔티티·DTD 미처리.
컨테이너는 non-root·읽기 전용 루트 파일시스템, AWS 는 WAF·HTTPS·최소 권한 IAM (`deploy/aws`, [`docs/DEPLOY_AWS.md`](docs/DEPLOY_AWS.md)). 자세한 점검 기록은 [`docs/SECURITY.md`](docs/SECURITY.md).

## 프론트엔드(FE/) 연결

FE(React/Vite, `../FE`)는 이 서버의 공개 API(`/v1/...`)만 호출합니다. 개발 중에는 Vite 개발 서버가 `/v1` 을 이 서버(기본 `http://127.0.0.1:8000`,
`VITE_PROXY_TARGET` 로 변경)로 프록시하므로 브라우저 입장에서는 같은 origin 입니다. FE 를 따로 배포(정적 호스팅)하고 이 서버를 직접 부르게 하려면
`CORS_ORIGINS` 에 FE 의 origin 을 넣고(기본값에 `http://localhost:5173` 포함, AWS 는 `cors_origins` 변수) FE 빌드에 `VITE_API_BASE` 로 이 서버 주소를 줍니다.
FE 가 쓰는 호출: 주소 검색 → 필지 → `POST /v1/reviews` 폴링 → `POST /v1/reviews/{id}/parking-simulations`. 자세한 대응은 [`../FE/README.md`](../FE/README.md).

## 저장소에 두지 않는 것

API 키·토큰은 `.env`(미추적) 또는 AWS Secrets Manager 에만 둡니다. 로컬 DB·로그·검증 보고서는 `var/` (미추적).
