# 📈 시장 관제탑

공포·탐욕지수, VIX, 나스닥100 20일선, 원/달러, 미 국채 10년물로 **시장 온도**를 읽고,
반도체 밸류체인 15종목과 주요 지수·차트를 한 화면에서 보는 정적 대시보드입니다.
GitHub Pages(무료) + GitHub Actions 30분 배치 + TradingView 무료 위젯 + lightweight-charts(Apache-2.0)로 돌아가며, 서버비와 콜드스타트가 없습니다.

## 화면

**① 시장 온도**
- 다섯 지표(CNN 공포·탐욕 / VIX / 나스닥100 20일선 / 원·달러 5일 / 미 10년물)를 각각
  **위험선호(+1) · 중립(0) · 위험회피(−1)** 로 채점해 합산 → `위험선호 우위 / 혼재·중립 / 위험회피 우위`
- 지표별 값·해석 구간·데이터 출처를 카드로. (매수·매도 추천이 아니라 시장 상태 요약입니다)
- 나스닥100 기술적 위치(20/60일선, RSI14, 볼린저, 최근 20일 고가·저가, 52주 고점 대비)
- TradingView 경제 캘린더(FOMC·CPI·금통위)

**② 반도체 · 지수**
- 미국 티커 테이프, 미국 차트(QQQ·SOXX·NVDA), S&P500 섹터 히트맵 (TradingView 무료 위젯)
- 일봉 차트 직접 렌더링: 나스닥100 · QQQ · 삼성전자 · SK하이닉스 · KODEX 200
  (캔들 + 20/60일선 + 볼린저 + 거래량 + RSI14)
- 반도체 밸류체인 15종목 표: 현재가·등락률·RSI14·20일선 괴리·볼린저 위치·거래량 배수·이상징후 배지
- 주요 지수·ETF 표: 나스닥100, S&P500, 필라델피아 반도체, 코스피, 코스닥, QQQ, SOXX, KODEX 200

**이 사이트에 없는 것**: 계좌·보유 종목·개인 기록·개인 설정. 브라우저 저장(localStorage)도 쓰지 않습니다.
화면은 시장 데이터만 보여줍니다.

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
| CNN 공포·탐욕 | `production.dataviz.cnn.io` (비공식) | 장중 | 언제든 깨질 수 있음 |
| 크립토 F&G | Alternative.me | 5분 | 공식 API |
| 원/달러 | Yahoo `KRW=X` → Frankfurter(ECB) 백업 | 수시/일 1회 | |
| 미 10년물 | FRED `DGS10` → 미 재무부 일별 CSV | 일 1회 | 5영업일 변화도 함께 계산 |
| 한은 기준금리 | ECOS `722Y001/0101000` → 수동값 | 월/수동 | 키 없으면 "수동 입력값"으로 명시 |
| 위젯 | TradingView 무료 위젯 | 지연 | 지수(NDX·VIX·US10Y)는 위젯 무료 범위에서 값이 비어 ETF·종목으로 대체 |

- **실시간 호가·체결은 제공하지 않습니다.** 30분 배치 + 일봉 기준입니다.
- **국내(KRX) 데이터**: KRX 정보데이터시스템은 로그인 필수, 금융위 API는 공공누리 4유형(비상업·재배포 금지)입니다.
  이 사이트는 Yahoo의 `.KS/.KQ` 지연 시세만 사용합니다.
- 비공식 소스는 반드시 깨집니다. 화면은 항상 **출처·데이터 기준일·생성 시각**을 보여주고,
  값이 오래되면 `데이터 지연`으로 표시합니다. 틀린 값을 새 값처럼 보여주지 않는 것이 이 화면의 규칙입니다.
- 검색엔진에는 잡히지 않도록 `noindex`(메타 태그·robots.txt)를 걸어 두었습니다. 필요 없으면 지우세요.

## 구조

```
index.html                 화면 (① 시장 온도 / ② 반도체·지수)
assets/app.css             테마
assets/app.js              데이터 로드·시장 온도 계산·차트·테이블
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
