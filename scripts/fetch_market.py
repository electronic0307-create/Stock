#!/usr/bin/env python3
"""
나만의 주식 관제탑 — 시장 데이터 수집기
================================================
GitHub Actions(30분 주기) 또는 로컬에서 실행해 `data/market.json` 한 장을 만든다.
화면(index.html)은 이 JSON 하나만 읽는다.

설계 원칙
- 키 없이 바로 동작한다. FRED_API_KEY / ECOS_API_KEY 가 있으면 더 정확한 값으로 대체한다.
- 소스 하나가 깨져도 전체가 죽지 않는다. 실패한 소스는 sources[]에 ok=false로 남기고,
  화면은 "마지막 성공 시각"과 "출처"를 함께 보여준다(틀린 값을 새 값처럼 보이지 않게).
- 개인 계좌·보유 종목 정보는 이 파일에 넣지 않는다. 이 스크립트는 시장 데이터만 만든다.

사용:
    python scripts/fetch_market.py                 # data/market.json 생성
    python scripts/fetch_market.py --out /tmp/m.json --bars 120

의존성:
    pip install -r scripts/requirements.txt
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import math
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import requests

KST = timezone(timedelta(hours=9))
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


# ---------------------------------------------------------------------------
# 1. 종목 정의 (semi-pulse 에서 검증된 반도체 밸류체인 + 관심종목)
# ---------------------------------------------------------------------------

SEMI_CHAIN: List[Dict[str, str]] = [
    # 메모리
    {"sym": "005930.KS", "name": "삼성전자", "short": "005930", "market": "KOSPI", "group": "memory",
     "desc": "메모리 + 3nm GAA + 턴키 파운드리"},
    {"sym": "000660.KS", "name": "SK하이닉스", "short": "000660", "market": "KOSPI", "group": "memory",
     "desc": "HBM3E 12Hi 주력 메모리 대장주"},
    # 파운드리
    {"sym": "TSM", "name": "TSMC", "short": "TSM", "market": "NYSE", "group": "foundry",
     "desc": "선단 파운드리 + CoWoS 패키징"},
    # 장비(전공정)
    {"sym": "ASML", "name": "ASML", "short": "ASML", "market": "NASDAQ", "group": "equipment",
     "desc": "EUV 노광장비 독점"},
    {"sym": "LRCX", "name": "램리서치", "short": "LRCX", "market": "NASDAQ", "group": "equipment",
     "desc": "HARC 식각 · 3D낸드/TSV 장비"},
    {"sym": "240810.KQ", "name": "원익IPS", "short": "240810", "market": "KOSDAQ", "group": "equipment",
     "desc": "국내 최대 ALD/CVD 증착장비"},
    {"sym": "036930.KQ", "name": "주성엔지니어링", "short": "036930", "market": "KOSDAQ", "group": "equipment",
     "desc": "High-k 캐패시터 ALD"},
    {"sym": "403870.KQ", "name": "HPSP", "short": "403870", "market": "KOSDAQ", "group": "equipment",
     "desc": "고압 수소 어닐링 장비"},
    # 장비(후공정·패키징)
    {"sym": "042700.KS", "name": "한미반도체", "short": "042700", "market": "KOSPI", "group": "packaging",
     "desc": "HBM 적층 DUAL TC 본더"},
    {"sym": "009150.KS", "name": "삼성전기", "short": "009150", "market": "KOSPI", "group": "packaging",
     "desc": "FC-BGA 기판 · MLCC"},
    {"sym": "039030.KQ", "name": "이오테크닉스", "short": "039030", "market": "KOSDAQ", "group": "packaging",
     "desc": "레이저 그루빙/다이싱"},
    # 테스트
    {"sym": "058470.KQ", "name": "리노공업", "short": "058470", "market": "KOSDAQ", "group": "test",
     "desc": "초미세 테스트 핀 · 러버소켓"},
    {"sym": "095340.KQ", "name": "ISC", "short": "095340", "market": "KOSDAQ", "group": "test",
     "desc": "실리콘 러버 테스트 소켓"},
    # AI 가속기(팹리스)
    {"sym": "NVDA", "name": "NVIDIA", "short": "NVDA", "market": "NASDAQ", "group": "accelerator",
     "desc": "AI 가속기 · CUDA 플랫폼"},
    {"sym": "AMD", "name": "AMD", "short": "AMD", "market": "NASDAQ", "group": "accelerator",
     "desc": "MI350X 계열 AI 가속기"},
]

# 지수·ETF (개인 보유 목록이 아니라 시장 대표 지표)
INDEX_DEFS: List[Dict[str, str]] = [
    {"sym": "^NDX", "name": "나스닥100", "short": "NDX", "market": "NASDAQ", "group": "index"},
    {"sym": "^GSPC", "name": "S&P500", "short": "SPX", "market": "NYSE", "group": "index"},
    {"sym": "^SOX", "name": "필라델피아 반도체", "short": "SOX", "market": "NASDAQ", "group": "index"},
    {"sym": "^KS11", "name": "코스피", "short": "KOSPI", "market": "KOSPI", "group": "index"},
    {"sym": "^KQ11", "name": "코스닥", "short": "KOSDAQ", "market": "KOSDAQ", "group": "index"},
    {"sym": "QQQ", "name": "QQQ (나스닥100 ETF)", "short": "QQQ", "market": "NASDAQ", "group": "etf"},
    {"sym": "SOXX", "name": "SOXX (반도체 ETF)", "short": "SOXX", "market": "NASDAQ", "group": "etf"},
    {"sym": "069500.KS", "name": "KODEX 200", "short": "069500", "market": "KOSPI", "group": "etf"},
]



# 차트용 시계열(일봉) — 가벼운 용량(약 120봉 × 5종목)만 담는다
CHART_SETS: List[Tuple[str, str]] = [
    ("005930", "005930.KS"),
    ("000660", "000660.KS"),
    ("069500", "069500.KS"),
    ("NDX", "^NDX"),
    ("QQQ", "QQQ"),
]

# FOMC 일정은 공식 발표로 확인된 날짜만 수동 관리(틀린 날짜를 자동 생성하지 않는다)
FOMC_DATES = ["2026-12-09"]
BOK_RATE_MANUAL = {"value": 3.25, "as_of": "2026-11-26", "note": "한국은행 기준금리 인상(11-26) 보도 확인값"}


# ---------------------------------------------------------------------------
# 2. 지표 계산 (semi-pulse 의 RSI/볼린저/거래량 이상징후 로직 이식)
# ---------------------------------------------------------------------------

def rsi_wilder(closes: List[float], period: int = 14) -> Optional[float]:
    if len(closes) < period + 1:
        return None
    changes = [closes[i] - closes[i - 1] for i in range(1, len(closes))]
    gains = [max(c, 0.0) for c in changes]
    losses = [max(-c, 0.0) for c in changes]
    avg_gain = sum(gains[:period]) / period
    avg_loss = sum(losses[:period]) / period
    for i in range(period, len(changes)):
        avg_gain = (avg_gain * (period - 1) + gains[i]) / period
        avg_loss = (avg_loss * (period - 1) + losses[i]) / period
    if avg_loss == 0:
        return 100.0 if avg_gain > 0 else 50.0
    rs = avg_gain / avg_loss
    return 100 - (100 / (1 + rs))


def rsi_series(closes: List[float], period: int = 14) -> List[Optional[float]]:
    out: List[Optional[float]] = [None] * len(closes)
    if len(closes) < period + 1:
        return out
    changes = [closes[i] - closes[i - 1] for i in range(1, len(closes))]
    gains = [max(c, 0.0) for c in changes]
    losses = [max(-c, 0.0) for c in changes]
    avg_gain = sum(gains[:period]) / period
    avg_loss = sum(losses[:period]) / period

    def val(g: float, l: float) -> float:
        if l == 0:
            return 100.0 if g > 0 else 50.0
        return 100 - (100 / (1 + g / l))

    out[period] = val(avg_gain, avg_loss)
    for i in range(period, len(changes)):
        avg_gain = (avg_gain * (period - 1) + gains[i]) / period
        avg_loss = (avg_loss * (period - 1) + losses[i]) / period
        out[i + 1] = val(avg_gain, avg_loss)
    return out


def mean(xs: List[float]) -> float:
    return sum(xs) / len(xs) if xs else 0.0


def stdev(xs: List[float]) -> float:
    if len(xs) < 2:
        return 0.0
    m = mean(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / len(xs))


def r2(x: Optional[float], n: int = 2) -> Optional[float]:
    return None if x is None else round(float(x), n)


def series_stats(closes: List[float], volumes: List[float]) -> Dict[str, Any]:
    """20일선·60일선·볼린저·RSI·거래량 비율·이상징후."""
    n = len(closes)
    if n < 2:
        return {}
    last = closes[-1]
    prev = closes[-2]
    sma20 = mean(closes[-20:]) if n >= 20 else None
    sma60 = mean(closes[-60:]) if n >= 60 else None
    sd20 = stdev(closes[-20:]) if n >= 20 else None
    upper = sma20 + 2 * sd20 if sma20 is not None else None
    lower = sma20 - 2 * sd20 if sma20 is not None else None
    rsi = rsi_wilder(closes)

    vol_ratio = None
    if volumes:
        base = [v for v in volumes[-21:-1] if v]
        if base and volumes[-1] is not None:
            avg = mean(base)
            vol_ratio = (volumes[-1] / avg) if avg > 0 else None

    bb_pos = None
    if upper is not None and lower is not None and upper > lower:
        bb_pos = (last - lower) / (upper - lower)

    anomaly = None
    chg_pct = ((last / prev) - 1) * 100 if prev else 0.0
    if vol_ratio is not None and vol_ratio >= 2.0 and abs(chg_pct) < 1.5:
        anomaly = {"type": "FLOW", "badge": "FLOW", "desc": "거래량 급증 대비 주가 안정(분할 매집 흔적 추정)"}
    elif vol_ratio is not None and vol_ratio >= 2.0:
        anomaly = {"type": "VOL_SPIKE", "badge": "VOL SPIKE", "desc": f"20일 평균 대비 거래량 {int(vol_ratio * 100)}%"}
    elif upper and last >= upper * 1.02:
        anomaly = {"type": "BREAKOUT", "badge": "BREAKOUT", "desc": "볼린저 상단 2% 이상 돌파"}
    elif lower and last <= lower * 0.98:
        anomaly = {"type": "BREAKDOWN", "badge": "BREAKDOWN", "desc": "볼린저 하단 2% 이상 이탈"}

    hi52 = max(closes) if closes else last
    w20 = closes[-20:]
    return {
        "high20": round(max(w20), 4) if w20 else None,
        "low20": round(min(w20), 4) if w20 else None,
        "last": round(last, 4),
        "prev": round(prev, 4),
        "chg_pct": round(chg_pct, 2),
        "sma20": r2(sma20),
        "sma60": r2(sma60),
        "gap20_pct": round((last / sma20 - 1) * 100, 2) if sma20 else None,
        "bb_upper": r2(upper),
        "bb_lower": r2(lower),
        "bb_pos": r2(bb_pos, 3),
        "rsi14": r2(rsi, 1),
        "vol_ratio": r2(vol_ratio, 2),
        "high_52w_gap_pct": round((last / hi52 - 1) * 100, 1) if hi52 else None,
        "anomaly": anomaly,
    }


def build_chart(ohlc_in: List[List[float]], closes: List[float], volumes: List[float],
                times: List[str]) -> Dict[str, Any]:
    """lightweight-charts 가 바로 먹는 형태로 변환."""
    ohlc = []
    vol = []
    sma20s, sma60s, upper, lower, rsis = [], [], [], [], []
    rs = rsi_series(closes)
    for i, t in enumerate(times):
        c = closes[i]
        if c is None:
            continue
        o, h, l = ohlc_in[i]
        ohlc.append({"time": t, "open": round(o, 4), "high": round(h, 4),
                     "low": round(l, 4), "close": round(c, 4)})
        vol.append({"time": t, "value": round(volumes[i] or 0),
                    "color": "#ef444455" if c >= o else "#3b82f655"})
        if i + 1 >= 20:
            w = closes[i - 19:i + 1]
            m = mean(w)
            sd = stdev(w)
            sma20s.append({"time": t, "value": round(m, 4)})
            upper.append({"time": t, "value": round(m + 2 * sd, 4)})
            lower.append({"time": t, "value": round(m - 2 * sd, 4)})
        if i + 1 >= 60:
            sma60s.append({"time": t, "value": round(mean(closes[i - 59:i + 1]), 4)})
        if rs[i] is not None:
            rsis.append({"time": t, "value": round(rs[i], 2)})
    # 시가/고가/저가가 없으므로 종가 기준 캔들(도지)로 대체하지 않고, 종가선 + 밴드로 그린다.
    return {
        "close": [{"time": times[i], "value": round(c, 4)} for i, c in enumerate(closes) if c is not None],
        "candle": ohlc,
        "volume": vol,
        "sma20": sma20s,
        "sma60": sma60s,
        "bb_upper": upper,
        "bb_lower": lower,
        "rsi": rsis,
    }


# ---------------------------------------------------------------------------
# 3. 시세 수집 (yfinance)
# ---------------------------------------------------------------------------

def fetch_prices(symbols: List[str], period: str = "1y") -> Tuple[Dict[str, Dict[str, list]], List[str]]:
    """{sym: {dates, close, volume}} 반환. 실패 심볼 목록도 함께."""
    warnings: List[str] = []
    try:
        import pandas as pd
        import yfinance as yf
    except Exception as e:  # pragma: no cover
        return {}, [f"yfinance 미설치: {e}"]

    def _download(session=None):
        return yf.download(
            symbols, period=period, interval="1d", group_by="ticker",
            auto_adjust=False, progress=False, threads=True, session=session,
        )

    df = None
    for attempt, sess in enumerate([None, "curl"]):
        try:
            session = None
            if sess == "curl":
                from curl_cffi import requests as creq
                session = creq.Session(impersonate="chrome")
            df = _download(session)
            if df is not None and len(df):
                break
        except Exception as e:
            warnings.append(f"yfinance 시도{attempt + 1} 실패: {type(e).__name__}: {e}")
            time.sleep(2)
    if df is None or not len(df):
        return {}, warnings + ["yfinance 응답 없음"]

    out: Dict[str, Dict[str, list]] = {}
    missing: List[str] = []
    for sym in symbols:
        try:
            sub = df[sym] if len(symbols) > 1 else df
            sub = sub.dropna(subset=["Close"])
            if not len(sub):
                missing.append(sym)
                continue
            dates = [d.strftime("%Y-%m-%d") for d in sub.index.to_pydatetime()]
            closes = [float(v) for v in sub["Close"].tolist()]

            def col(name: str, fallback: List[float]) -> List[float]:
                if name not in sub:
                    return list(fallback)
                vals = sub[name].tolist()
                return [float(v) if v == v else f for v, f in zip(vals, fallback)]

            opens = col("Open", closes)
            highs = col("High", closes)
            lows = col("Low", closes)
            vols = col("Volume", [0.0] * len(closes))
            out[sym] = {"dates": dates, "close": closes, "volume": vols,
                        "ohlc": [[o, h, l] for o, h, l in zip(opens, highs, lows)]}
        except Exception as e:
            warnings.append(f"{sym} 파싱 실패: {type(e).__name__}")
            missing.append(sym)
    if missing:
        warnings.append("시세 누락: " + ", ".join(missing))
    return out, warnings


# ---------------------------------------------------------------------------
# 4. 매크로 소스들 (전부 키 없이 동작, 실패하면 사유를 남긴다)
# ---------------------------------------------------------------------------

def http_json(url: str, headers: Optional[Dict[str, str]] = None, timeout: int = 15):
    r = requests.get(url, headers={**{"User-Agent": UA}, **(headers or {})}, timeout=timeout)
    r.raise_for_status()
    return r.json()


def fetch_cnn_fng() -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    try:
        j = http_json(
            "https://production.dataviz.cnn.io/index/fearandgreed/graphdata",
            {"Origin": "https://edition.cnn.com", "Referer": "https://edition.cnn.com/",
             "Accept": "application/json"},
        )
        fg = j.get("fear_and_greed", {})
        score = fg.get("score")
        if score is None:
            return None, "응답에 score 없음"
        hist = (j.get("fear_and_greed_historical", {}) or {}).get("data", []) or []
        prev = fg.get("previous_close")
        if prev is None and len(hist) >= 2:
            prev = hist[-2].get("y")
        return {
            "score": round(float(score), 1),
            "prev": round(float(prev), 1) if prev is not None else None,
            "rating": fg.get("rating"),
            "at": fg.get("timestamp"),
            "history": [{"t": h.get("timestamp"), "v": round(float(h.get("y")), 1)}
                        for h in hist[-14:] if h.get("y") is not None],
        }, None
    except Exception as e:
        return None, f"CNN F&G 실패: {type(e).__name__}: {e}"


def fetch_crypto_fng() -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    try:
        j = http_json("https://api.alternative.me/fng/?limit=2")
        d = j.get("data", [])
        if not d:
            return None, "빈 응답"
        cur = d[0]
        prev = d[1] if len(d) > 1 else None
        return {
            "score": int(cur["value"]),
            "rating": cur.get("value_classification"),
            "prev": int(prev["value"]) if prev else None,
            "at": datetime.fromtimestamp(int(cur["timestamp"]), KST).isoformat(),
        }, None
    except Exception as e:
        return None, f"크립토 F&G 실패: {type(e).__name__}: {e}"


def fetch_usdkrw() -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Frankfurter(ECB 기준환율, 하루 1회) — yfinance 실패 시 백업."""
    try:
        j = http_json("https://api.frankfurter.dev/v1/latest?base=USD&symbols=KRW")
        v = (j.get("rates") or {}).get("KRW")
        if not v:
            return None, "KRW 없음"
        return {"value": round(float(v), 2), "as_of": j.get("date"), "source": "Frankfurter(ECB 기준환율)"}, None
    except Exception as e:
        return None, f"Frankfurter 실패: {type(e).__name__}: {e}"


def fetch_us10y_fred(key: Optional[str]) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    if not key:
        return None, "FRED_API_KEY 없음(건너뜀)"
    try:
        j = http_json(
            "https://api.stlouisfed.org/fred/series/observations"
            f"?series_id=DGS10&api_key={key}&file_type=json&sort_order=desc&limit=10"
        )
        obs = [o for o in j.get("observations", []) if o.get("value") not in (".", None)]
        if not obs:
            return None, "관측값 없음"
        cur = float(obs[0]["value"])
        prev = float(obs[5]["value"]) if len(obs) > 5 else None
        return {"value": cur, "prev": prev,
                "chg_5d": round(cur - prev, 2) if prev is not None else None,
                "as_of": obs[0]["date"], "source": "FRED DGS10"}, None
    except Exception as e:
        return None, f"FRED 실패: {type(e).__name__}: {e}"


def fetch_us10y_treasury() -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """미 재무부 일별 국채 수익률 CSV (키 없음, 하루 1회 갱신)."""
    try:
        year = datetime.now(KST).year
        url = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
               f"daily-treasury-rates.csv/{year}/all?type=daily_treasury_yield_curve"
               f"&field_tdr_date_value={year}&page&_format=csv")
        r = requests.get(url, headers={"User-Agent": UA}, timeout=20)
        r.raise_for_status()
        rows = list(csv.DictReader(io.StringIO(r.text)))
        if not rows:
            return None, "CSV 비어 있음"

        def pdate(s: str) -> datetime:
            return datetime.strptime(s, "%m/%d/%Y")

        rows.sort(key=lambda x: pdate(x["Date"]), reverse=True)
        row = rows[0]
        v = float(row.get("10 Yr"))
        prev = float(rows[5]["10 Yr"]) if len(rows) > 5 else None
        return {"value": v, "prev": prev,
                "chg_5d": round(v - prev, 2) if prev is not None else None,
                "as_of": pdate(row["Date"]).strftime("%Y-%m-%d"),
                "source": "미 재무부 일별 국채수익률"}, None
    except Exception as e:
        return None, f"재무부 CSV 실패: {type(e).__name__}: {e}"


def fetch_vix_fred(key: Optional[str]) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    if not key:
        return None, "FRED_API_KEY 없음(건너뜀)"
    try:
        j = http_json(
            "https://api.stlouisfed.org/fred/series/observations"
            f"?series_id=VIXCLS&api_key={key}&file_type=json&sort_order=desc&limit=5"
        )
        obs = [o for o in j.get("observations", []) if o.get("value") not in (".", None)]
        if not obs:
            return None, "관측값 없음"
        return {"value": float(obs[0]["value"]), "as_of": obs[0]["date"], "source": "FRED VIXCLS"}, None
    except Exception as e:
        return None, f"FRED VIX 실패: {type(e).__name__}: {e}"


def fetch_bok_rate(key: Optional[str]) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """한국은행 ECOS 기준금리(722Y001/0101000). 키 없으면 수동값으로 대체."""
    if not key:
        return None, "ECOS_API_KEY 없음(건너뜀)"
    try:
        end = datetime.now(KST).strftime("%Y%m%d")
        start = (datetime.now(KST) - timedelta(days=120)).strftime("%Y%m%d")
        url = (f"https://ecos.bok.or.kr/api/StatisticSearch/{key}/json/kr/1/10/"
               f"722Y001/D/{start}/{end}/0101000")
        j = http_json(url)
        rows = (j.get("StatisticSearch") or {}).get("row", [])
        if not rows:
            return None, "ECOS 행 없음"
        last = rows[-1]
        return {"value": float(last["DATA_VALUE"]), "as_of": last["TIME"], "source": "한국은행 ECOS"}, None
    except Exception as e:
        return None, f"ECOS 실패: {type(e).__name__}: {e}"


def next_fomc(today: datetime) -> Optional[Dict[str, Any]]:
    for ds in FOMC_DATES:
        d = datetime.strptime(ds, "%Y-%m-%d").replace(tzinfo=KST)
        if d.date() >= today.date():
            return {"date": ds, "d_day": (d.date() - today.date()).days, "source": "수동 관리(공식 발표일 기준)"}
    return None


# ---------------------------------------------------------------------------
# 5. 조립
# ---------------------------------------------------------------------------

def pct(a: Optional[float], b: Optional[float]) -> Optional[float]:
    if a is None or not b:
        return None
    return round((a / b - 1) * 100, 2)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/market.json")
    ap.add_argument("--period", default="1y")
    ap.add_argument("--bars", type=int, default=120, help="차트에 담을 최근 일봉 수")
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()

    now = datetime.now(KST)
    sources: List[Dict[str, Any]] = []
    warnings: List[str] = []

    def note(src: str, ok: bool, detail: str = "", at: Optional[str] = None):
        sources.append({"id": src, "ok": ok, "detail": detail,
                        "at": at or now.strftime("%Y-%m-%dT%H:%M:%S%z")})

    # --- 5-1. 시세 ---------------------------------------------------------
    all_defs = SEMI_CHAIN + INDEX_DEFS
    syms = list(dict.fromkeys(d["sym"] for d in all_defs))
    for s in [y for _, y in CHART_SETS] + ["KRW=X", "^VIX"]:
        if s not in syms:
            syms.append(s)

    prices, pwarn = fetch_prices(syms, period=args.period)
    warnings.extend(pwarn)
    note("yfinance", bool(prices), f"{len(prices)}/{len(syms)} 종목 수신" +
         (f" · {pwarn[-1]}" if pwarn else ""))

    def stats_for(sym: str) -> Dict[str, Any]:
        p = prices.get(sym)
        if not p:
            return {}
        return series_stats(p["close"], p["volume"])

    items: List[Dict[str, Any]] = []
    for d in all_defs:
        st = stats_for(d["sym"])
        if not st:
            continue
        items.append({**{k: v for k, v in d.items()}, **st, "data_date": prices[d["sym"]]["dates"][-1]})

    by_short = {it["short"]: it for it in items}

    # --- 5-2. 매크로 -------------------------------------------------------
    fng_cnn, e = fetch_cnn_fng()
    note("CNN Fear & Greed(비공식)", bool(fng_cnn), e or "정상")
    if e:
        warnings.append(e)

    fng_crypto, e = fetch_crypto_fng()
    note("alternative.me 크립토 F&G", bool(fng_crypto), e or "정상")
    if e:
        warnings.append(e)

    # 원/달러: yfinance(KRW=X) 우선, 없으면 Frankfurter
    usdkrw = None
    kp = prices.get("KRW=X")
    if kp:
        closes = kp["close"]
        vals = [c for c in closes[-6:] if c]
        usdkrw = {
            "value": round(closes[-1], 2),
            "prev": round(closes[-2], 2) if len(closes) > 1 else None,
            "chg_pct": pct(closes[-1], closes[-2] if len(closes) > 1 else None),
            "chg_5d_pct": pct(closes[-1], vals[0] if len(vals) > 1 else None),
            "as_of": kp["dates"][-1],
            "source": "Yahoo Finance (KRW=X)",
        }
        note("USD/KRW (Yahoo)", True, "정상")
    else:
        fx, e = fetch_usdkrw()
        if fx:
            usdkrw = {"value": fx["value"], "prev": None, "chg_pct": None, "chg_5d_pct": None,
                      "as_of": fx["as_of"], "source": fx["source"]}
        note("USD/KRW (Frankfurter 백업)", bool(fx), e or "정상")

    fred_key = os.environ.get("FRED_API_KEY")
    ecos_key = os.environ.get("ECOS_API_KEY")

    us10y = None
    t10, e = fetch_us10y_fred(fred_key)
    if t10:
        us10y = t10
        note("미 10년물 (FRED)", True, t10["source"])
    else:
        t10, e2 = fetch_us10y_treasury()
        if t10:
            us10y = t10
            note("미 10년물 (재무부 CSV)", True, t10["source"])
        else:
            note("미 10년물", False, f"{e} / {e2}")

    vix = None
    vp = prices.get("^VIX")
    if vp and vp["close"]:
        vix = {"value": round(vp["close"][-1], 2),
               "prev": round(vp["close"][-2], 2) if len(vp["close"]) > 1 else None,
               "chg_pct": pct(vp["close"][-1], vp["close"][-2] if len(vp["close"]) > 1 else None),
               "as_of": vp["dates"][-1], "source": "Yahoo Finance (^VIX)"}
        note("VIX (Yahoo)", True, "정상")
    else:
        vf, e = fetch_vix_fred(fred_key)
        if vf:
            vix = {"value": vf["value"], "prev": None, "chg_pct": None, "as_of": vf["as_of"], "source": vf["source"]}
        note("VIX (FRED 백업)", bool(vf), e or "정상")

    bok, e = fetch_bok_rate(ecos_key)
    if bok:
        note("한국은행 기준금리 (ECOS)", True, bok["source"])
    else:
        bok = {**BOK_RATE_MANUAL, "source": "수동 입력값"}
        note("한국은행 기준금리 (수동)", False, e or "키 없음 → 수동값 사용")
        warnings.append("한은 기준금리는 ECOS_API_KEY가 없어 2026-11-26 확인값(3.25%)을 수동 표기합니다.")

    # --- 5-3. 지수 블록 ----------------------------------------------------
    def idx_block(short: str) -> Optional[Dict[str, Any]]:
        it = by_short.get(short)
        if not it:
            return None
        keep = ["last", "prev", "chg_pct", "sma20", "sma60", "gap20_pct", "rsi14",
                "bb_upper", "bb_lower", "bb_pos", "vol_ratio", "high_52w_gap_pct", "data_date",
                "name", "short", "market", "sym", "group", "high20", "low20"]
        return {k: it.get(k) for k in keep if k in it}

    indices = {k: idx_block(v) for k, v in
               [("ndx", "NDX"), ("spx", "SPX"), ("sox", "SOX"), ("kospi", "KOSPI"),
                ("kosdaq", "KOSDAQ"), ("qqq", "QQQ"), ("soxx", "SOXX"), ("kodex200", "069500")]}

    # --- 5-4. 차트 시계열 --------------------------------------------------
    charts: Dict[str, Any] = {}
    for code, sym in CHART_SETS:
        p = prices.get(sym)
        if not p:
            continue
        n = max(30, args.bars)
        closes = p["close"][-n:]
        vols = (p["volume"] or [0] * len(p["close"]))[-n:]
        times = p["dates"][-n:]
        ohlc_in = (p.get("ohlc") or [[c, c, c] for c in p["close"]])[-n:]
        st = series_stats(p["close"], p["volume"])
        charts[code] = {
            "name": next((d["name"] for d in all_defs if d["sym"] == sym), sym),
            "sym": sym,
            "stats": st,
            "data_date": p["dates"][-1],
            **build_chart(ohlc_in, [float(c) for c in closes], vols, times),
        }

    # --- 5-5. 저장 ---------------------------------------------------------
    as_of = now.isoformat(timespec="seconds")
    payload = {
        "schema": 1,
        "generated_at": as_of,
        "as_of": as_of,
        "stale_after_min": 90,
        "timezone": "Asia/Seoul",
        "note": "시장 데이터만 담습니다. 계좌·보유 종목·개인 기록은 포함하지 않습니다.",
        "fng_cnn": fng_cnn,
        "fng_crypto": fng_crypto,
        "macro": {
            "usdkrw": usdkrw,
            "us10y": us10y,
            "vix": vix,
            "bok_rate": bok,
            "next_fomc": next_fomc(now),
        },
        "indices": indices,
        "semi": [it for it in items if it.get("group") in ("memory", "foundry", "equipment", "packaging", "test", "accelerator")],
        "indices_list": [it for it in items if it.get("group") in ("index", "etf")],
        "charts": charts,
        "sources": sources,
        "warnings": warnings,
    }

    out_path = args.out
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    tmp = out_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, out_path)

    size_kb = os.path.getsize(out_path) / 1024
    if not args.quiet:
        ok = [s["id"] for s in sources if s["ok"]]
        bad = [s["id"] for s in sources if not s["ok"]]
        print(f"[ok] {out_path}  {size_kb:.1f} KB  ({as_of})")
        print(f"     종목 {len(items)}개 · 차트 {len(charts)}개 · 소스 성공 {len(ok)} / 실패 {len(bad)}")
        if bad:
            print("     실패: " + ", ".join(bad))
        for w in warnings:
            print("     ! " + w)
    return 0


if __name__ == "__main__":
    sys.exit(main())
