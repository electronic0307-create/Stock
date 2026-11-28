# 시장 관제탑

공포·탐욕지수, VIX, 나스닥100 20일선, 원/달러, 미 국채 10년물로 **시장 온도**를 읽고,
반도체 밸류체인 15종목과 주요 지수·차트, 다가오는 실적 일정과 국내 수급까지 한 화면에서 보는 정적 대시보드입니다.

TradingView Markets의 여백과 차트 중심 구성, Finviz의 정보 밀도를 기준으로 만들었습니다.
GitHub Pages + GitHub Actions 30분 배치 + TradingView 무료 위젯 + lightweight-charts(Apache-2.0)로 돌아가며,
서버비와 콜드스타트가 없습니다.

## 화면

상단 탭 세 개로 나뉩니다. **라이트가 기본**이고 헤더 오른쪽 스위치로 다크 테마로 바꿉니다.
상승은 빨강(`#F04452`), 하락은 파랑(`#2962FF`)입니다.

### 마켓 홈

- **내 관심 핀 바** — 종목 표의 ☆를 누르면 이 브라우저에만 저장되어 이 줄에 고정됩니다(최대 30개).
  별표가 없으면 줄 자체를 띄우지 않습니다. 누르면 그 종목 차트가 열립니다.
- **지수 알약 6종** — S&P 500 · 나스닥100 · 필라델피아 반도체 · 코스피 · 코스닥 · 원/달러.
  누르면 아래 대형 차트가 그 지수로 바뀝니다(1개월 / 3개월 / 6개월).
- **대형 차트** — 일봉 + 20/60일선 + 볼린저 + 거래량. lightweight-charts 직접 렌더링.
- **시장 온도** — 다섯 지표를 위험선호(+1) · 중립(0) · 위험회피(−1)로 채점해 합산.
  지표별 값과 상태를 얇은 수평 바로 표시.
- **오늘의 시황** — 3줄 요약(명사형 단문).
- **글로벌 머니 플로우 8자산** — 나스닥100 · 반도체지수 · 원/달러 · 미 10년물 · WTI · 금 · 비트코인 · 달러인덱스와
  24개 관측값 스파크라인.
- **헤드라인 10건 + TradingView 경제 캘린더** — 캘린더는 라이트/다크 테마를 따라갑니다.

### 반도체 · 스크리너

- **실적 D-Day** — NVIDIA · 브로드컴 · 마이크론 · TSMC · ASML · AMD · 램리서치 · 삼성전자 · SK하이닉스의
  다음 실적 예정일(D-Day 배지)과 직전 분기 EPS 서프라이즈(%). Yahoo Finance `earnings_dates` 실측값만 담고,
  예정일이 확인되지 않은 종목은 넣지 않습니다.
- **국내 수급** — 코스피 · 삼성전자 · SK하이닉스 · 한미반도체의 최근 5거래일 외국인·기관 순매수,
  연속 매수/매도 일수, 5일 톤 막대. 네이버 금융(모바일 API)에서 거래일별로 직접 조회합니다.
- **밸류체인 섹터 등락** — 테스트 · 전공정 장비 · 패키징 · 메모리 · 파운드리 · AI 가속기 평균과 상승 종목 수.
- **기술적 시그널** — 거래량 1.5배, 20일선 상향 돌파·하향 이탈, RSI 과매도(35 이하)·과열(70 이상).
  건수가 0인 조건은 회색 칩 한 줄로만 남깁니다.
- **종목 표** — 반도체 15종목 / 지수·ETF 8종 전환, 밸류체인 필터, 열 머리글 정렬, 행마다 ☆(내 관심).
  모바일에서는 핵심 4열만 남고 나머지는 종목명 아래 요약으로 들어갑니다.
- **상대강도 비교** — 최대 4종목을 기준일 100(수익률 %)으로 겹쳐 그리는 비교 차트.
  기본은 SK하이닉스 vs 삼성전자 vs NVIDIA vs SOX, 1·3·6개월 전환.
- **일봉 차트 10종** — 삼성전자 · SK하이닉스 · KODEX 200 · 나스닥100 · QQQ · SOX · NVIDIA · 마이크론 · TSMC · AMD (+ RSI14 패널).
- **S&P 500 섹터 히트맵** — TradingView 무료 위젯.

### 계산기

평단·물타기, 3분할 매수, 손익(수수료·세금·환율) 계산기. 입력값은 브라우저 안에서만 계산하며
어디에도 저장하지 않습니다.

**브라우저에 남는 것**: `localStorage`의 관심종목 코드 목록(`market.watch.v1`) 하나뿐입니다.
서버로 보내지 않고, 계좌·보유 수량·매입가는 어디에도 저장하지 않습니다.

## 배포 (Public 저장소 + GitHub Pages)

1. 이 폴더의 내용을 저장소 **루트**에 올립니다.

   ```bash
   git init
   git add .
   git commit -m "feat: 시장 관제탑"
   git branch -M main
   git remote add origin https://github.com/<계정>/<저장소>.git
   git push -u origin main
   ```

2. **워크플로 파일 추가** — 이 저장소는 GitHub App 권한 때문에 `.github/workflows/` 를 자동으로 푸시할 수 없습니다.
   저장소 웹에서 **Add file → Create new file** → 이름에 `.github/workflows/update-market.yml` 을 입력하고,
   이 저장소의 `docs/update-market.yml` 내용을 그대로 붙여 넣어 커밋하세요. (또는 GitHub App에 `Workflows` 권한을 주면 자동 푸시 가능)
3. 저장소 **Settings → Pages → Build and deployment → Source**를 **GitHub Actions**로 설정합니다.
4. **Actions** 탭에서 `update-market-and-deploy`를 한 번 수동 실행(`Run workflow`).
5. `https://<계정>.github.io/<저장소>/` 가 열리고, 이후 30분마다 자동 갱신됩니다.

선택: **Settings → Secrets and variables → Actions**에 `FRED_API_KEY`, `ECOS_API_KEY`를 넣으면
미 10년물이 FRED 값으로, 한은 기준금리가 ECOS 실측값으로 바뀝니다(없으면 재무부 CSV + 수동값 표기).

> **함정 회피**: `GITHUB_TOKEN`으로 커밋만 하면 Pages 빌드가 트리거되지 않습니다.
> 그래서 워크플로가 같은 실행 안에서 `upload-pages-artifact` → `deploy-pages`까지 수행합니다.
> 스케줄은 공개 저장소에서 60일 활동이 없으면 꺼지므로, 매월 1일에 데이터 커밋을 남겨 유지합니다.

## 로컬 실행

```bash
python scripts/fetch_market.py   # data/market.json 생성 (키 없이 동작)
python -m http.server 8000       # http://localhost:8000
```

`fetch`를 쓰므로 `index.html`을 파일로 직접 열지 말고 **HTTP 서버로** 여세요.

## 데이터 소스 · 한계

| 값 | 소스 | 갱신 | 비고 |
|---|---|---|---|
| 지수·종목·ETF 일봉 | Yahoo Finance (yfinance) | 지연 | 비공식. 실패해도 파일 전체를 죽이지 않고 소스별 실패를 기록 |
| 차트 시계열 | Yahoo Finance | 지연 | 삼성전자 · SK하이닉스 · KODEX 200 · 나스닥100 · S&P 500 · SOX · 코스피 · 코스닥 · 원/달러 · QQQ · NVDA · 마이크론 · TSMC · AMD (각 120봉) |
| 실적 예정일 · EPS 서프라이즈 | Yahoo Finance `earnings_dates` | 지연 | 다음 예정일이 확인된 종목만. 미확인은 제외 |
| 국내 수급(외국인·기관) | 네이버 금융 `m.stock.naver.com` 모바일 API | 장 마감 후 | 코스피는 억원, 종목은 주. 5거래일 합계·연속 일수 계산 |
| CNN 공포·탐욕 | `production.dataviz.cnn.io` (비공식) | 장중 | 언제든 깨질 수 있음 |
| 크립토 F&G | Alternative.me | 5분 | 공식 API |
| 원/달러 | Yahoo `KRW=X` → Frankfurter(ECB) 백업 | 수시/일 1회 | |
| 미 10년물 | FRED `DGS10` → 미 재무부 일별 CSV | 일 1회 | 5영업일 변화도 함께 계산 |
| 한은 기준금리 | ECOS `722Y001/0101000` → 수동값 | 월/수동 | 키 없으면 "수동 입력값"으로 명시 |
| 뉴스 | Google 뉴스 RSS | 30분 | 한국어 검색어 2종, 10건 |
| 위젯 | TradingView 무료 위젯 | 지연 | 경제 캘린더 · S&P 500 섹터 히트맵 |

- **실시간 호가·체결은 제공하지 않습니다.** 30분 배치 + 일봉 기준입니다.
- **국내(KRX) 데이터**: KRX 정보데이터시스템은 로그인 필수, 금융위 API는 공공누리 4유형(비상업·재배포 금지)입니다.
  이 사이트는 Yahoo의 `.KS/.KQ` 지연 시세와 네이버 금융의 투자자별 매매동향(공개 화면)만 사용합니다.
- 비공식 소스는 반드시 깨집니다. 화면은 항상 **출처·데이터 기준일·생성 시각**을 보여주고,
  값이 오래되면 `갱신 지연`으로 표시합니다. 틀린 값을 새 값처럼 보여주지 않는 것이 이 화면의 규칙입니다.
- 검색엔진에는 잡히지 않도록 `noindex`(메타 태그·robots.txt)를 걸어 두었습니다. 필요 없으면 지우세요.

## 구조

```
index.html                 화면 (마켓 홈 / 반도체·스크리너 / 계산기)
assets/app.css             테마 (라이트 기본 · 다크 토글, CSS 변수)
assets/app.js              데이터 로드 · 지수 전환 · 차트 · 표 · 비교 차트 · 관심종목 · 계산기
vendor/lightweight-charts  Apache-2.0, v4.1.3 (CDN 장애 대비 로컬 보관)
data/market.json           배치 산출물 (개인 데이터 없음)
scripts/fetch_market.py    데이터 수집기 (키 없이 동작)
.github/workflows/…        30분 갱신 + Pages 배포
robots.txt                 검색엔진 차단
docs/update-market.yml     Pages 배포 워크플로 사본(웹 UI 에 붙여넣기용)
```

## 면책

이 화면은 투자 판단을 대신하지 않습니다. 지표를 정해진 구간으로 채점해 요약할 뿐이며 매매 권유가 아닙니다.
투자 판단과 그 결과의 책임은 이용자에게 있습니다.
