#!/usr/bin/env python3
"""
시장 관제탑 — 시장 데이터 수집기
================================================
GitHub Actions(30분 주기) 또는 로컬에서 실행해 `data/market.json` 한 장을 만든다.
화면(index.html)은 이 JSON 하나만 읽는다.

설계 원칙
- 키 없이 바로 동작한다. FRED_API_KEY / ECOS_API_KEY 가 있으면 더 정확한 값으로 대체한다.
- 소스 하나가 깨져도 전체가 죽지 않는다. 실패한 소스는 sources[]에 ok=false로 남기고,
  화면은 "마지막 성공 시각"과 "출처"를 함께 보여준다(틀린 값을 새 값처럼 보이지 않게).
- 계좌·보유 종목 정보는 이 파일에 넣지 않는다. 이 스크립트는 시장 데이터만 만든다.

사용:
    python scripts/fetch_market.py                 # data/market.json 생성
    python scripts/fetch_market.py --out /tmp/m.json --bars 120
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import math
import os
import re
import socket
import sys
import time
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from typing import Any, Dict, List, Optional, Tuple

import requests

KST = timezone(timedelta(hours=9))
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


# ---------------------------------------------------------------------------
# 1. 종목 정의 (반도체 밸류체인 15종목 + 지수·ETF)
# ---------------------------------------------------------------------------

SEMI_CHAIN: List[Dict[str, str]] = [
    # 메모리
    {"sym": "005930.KS", "name": "삼성전자", "short": "005930", "market": "KOSPI", "group": "memory",
     "desc": "메모리 · 파운드리"},
    {"sym": "000660.KS", "name": "SK하이닉스", "short": "000660", "market": "KOSPI", "group": "memory",
     "desc": "HBM · DRAM"},
    # 파운드리
    {"sym": "TSM", "name": "TSMC", "short": "TSM", "market": "NYSE", "group": "foundry",
     "desc": "선단 공정 · CoWoS"},
    # 장비(전공정)
    {"sym": "ASML", "name": "ASML", "short": "ASML", "market": "NASDAQ", "group": "equipment",
     "desc": "EUV 노광"},
    {"sym": "LRCX", "name": "램리서치", "short": "LRCX", "market": "NASDAQ", "group": "equipment",
     "desc": "식각 · 증착"},
    {"sym": "240810.KQ", "name": "원익IPS", "short": "240810", "market": "KOSDAQ", "group": "equipment",
     "desc": "ALD · CVD 증착"},
    {"sym": "036930.KQ", "name": "주성엔지니어링", "short": "036930", "market": "KOSDAQ", "group": "equipment",
     "desc": "ALD 장비"},
    {"sym": "403870.KQ", "name": "HPSP", "short": "403870", "market": "KOSDAQ", "group": "equipment",
     "desc": "고압 수소 어닐링"},
    # 장비(후공정·패키징)
    {"sym": "042700.KS", "name": "한미반도체", "short": "042700", "market": "KOSPI", "group": "packaging",
     "desc": "TC 본더"},
    {"sym": "009150.KS", "name": "삼성전기", "short": "009150", "market": "KOSPI", "group": "packaging",
     "desc": "FC-BGA · MLCC"},
    {"sym": "039030.KQ", "name": "이오테크닉스", "short": "039030", "market": "KOSDAQ", "group": "packaging",
     "desc": "레이저 그루빙"},
    # 테스트
    {"sym": "058470.KQ", "name": "리노공업", "short": "058470", "market": "KOSDAQ", "group": "test",
     "desc": "테스트 핀 · 소켓"},
    {"sym": "095340.KQ", "name": "ISC", "short": "095340", "market": "KOSDAQ", "group": "test",
     "desc": "실리콘 러버 소켓"},
    # AI 가속기
    {"sym": "NVDA", "name": "NVIDIA", "short": "NVDA", "market": "NASDAQ", "group": "accelerator",
     "desc": "GPU · CUDA"},
    {"sym": "AMD", "name": "AMD", "short": "AMD", "market": "NASDAQ", "group": "accelerator",
     "desc": "MI 시리즈 가속기"},
]

INDEX_DEFS: List[Dict[str, str]] = [
    {"sym": "^NDX", "name": "나스닥100", "short": "NDX", "market": "NASDAQ", "group": "index"},
    {"sym": "^GSPC", "name": "S&P500", "short": "SPX", "market": "NYSE", "group": "index"},
    {"sym": "^SOX", "name": "필라델피아 반도체", "short": "SOX", "market": "NASDAQ", "group": "index"},
    {"sym": "^KS11", "name": "코스피", "short": "KOSPI", "market": "KOSPI", "group": "index"},
    {"sym": "^KQ11", "name": "코스닥", "short": "KOSDAQ", "market": "KOSDAQ", "group": "index"},
    {"sym": "QQQ", "name": "QQQ", "short": "QQQ", "market": "NASDAQ", "group": "etf"},
    {"sym": "SOXX", "name": "SOXX", "short": "SOXX", "market": "NASDAQ", "group": "etf"},
    {"sym": "069500.KS", "name": "KODEX 200", "short": "069500", "market": "KOSPI", "group": "etf"},
]

# 섹터(밸류체인) 표시 순서
GROUP_LABEL = {
    "memory": "메모리",
    "foundry": "파운드리",
    "equipment": "전공정 장비",
    "packaging": "패키징",
    "test": "테스트",
    "accelerator": "AI 가속기",
}

# 지수 선물 2종 — 현물 지수와 따로 담아 마켓 홈 알약·차트에 연결한다(24시간 거래, 일봉은 정산가)
FUTURE_DEFS: List[Dict[str, str]] = [
    {"sym": "NQ=F", "name": "나스닥100 선물", "short": "NQ", "market": "CME", "group": "future",
     "desc": "E-mini Nasdaq 100"},
    {"sym": "ES=F", "name": "S&P500 선물", "short": "ES", "market": "CME", "group": "future",
     "desc": "E-mini S&P 500"},
]

# 차트용 시계열(일봉) — 약 120봉
CHART_SETS: List[Tuple[str, str, str]] = [
    ("005930", "005930.KS", "삼성전자"),
    ("000660", "000660.KS", "SK하이닉스"),
    ("069500", "069500.KS", "KODEX 200"),
    ("NDX", "^NDX", "나스닥100"),
    ("SPX", "^GSPC", "S&P 500"),
    ("SOX", "^SOX", "필라델피아 반도체"),
    ("KOSPI", "^KS11", "코스피"),
    ("KOSDAQ", "^KQ11", "코스닥"),
    ("USDKRW", "KRW=X", "원/달러"),
    ("QQQ", "QQQ", "QQQ"),
    ("NVDA", "NVDA", "NVIDIA"),
    ("MU", "MU", "마이크론"),
    ("TSM", "TSM", "TSMC"),
    ("AMD", "AMD", "AMD"),
    ("NQ", "NQ=F", "나스닥100 선물"),
    ("ES", "ES=F", "S&P500 선물"),
]

# 실적 발표 예정일·직전 EPS 서프라이즈를 조회할 종목 (실제 조회값만 담는다)
EARNINGS_DEFS: List[Dict[str, str]] = [
    {"sym": "NVDA", "name": "NVIDIA", "short": "NVDA", "market": "NASDAQ"},
    {"sym": "AVGO", "name": "브로드컴", "short": "AVGO", "market": "NASDAQ"},
    {"sym": "MU", "name": "마이크론", "short": "MU", "market": "NASDAQ"},
    {"sym": "TSM", "name": "TSMC", "short": "TSM", "market": "NYSE"},
    {"sym": "ASML", "name": "ASML", "short": "ASML", "market": "NASDAQ"},
    {"sym": "AMD", "name": "AMD", "short": "AMD", "market": "NASDAQ"},
    {"sym": "LRCX", "name": "램리서치", "short": "LRCX", "market": "NASDAQ"},
    {"sym": "005930.KS", "name": "삼성전자", "short": "005930", "market": "KOSPI"},
    {"sym": "000660.KS", "name": "SK하이닉스", "short": "000660", "market": "KOSPI"},
]

# 국내 수급(외국인·기관 최근 5거래일)을 조회할 종목 — 코스피 지수는 따로 조회한다
KR_FLOW_STOCKS: List[Dict[str, str]] = [
    {"code": "005930", "name": "삼성전자"},
    {"code": "000660", "name": "SK하이닉스"},
    {"code": "042700", "name": "한미반도체"},
]

# 국내 증시 대기 자금 — 금융투자협회 통계(공공데이터포털)를 공개 API로 보여주는 maedong.kr
KR_LIQUIDITY_SERIES: List[Dict[str, Any]] = [
    {"key": "deposit", "label": "투자자 예탁금", "unit": "조원", "digits": 1,
     "desc": "증권 계좌에 들어와 있는 대기 자금"},
    {"key": "credit_loan", "label": "신용융자 잔고", "unit": "조원", "digits": 1,
     "desc": "빚을 내서 산 주식 잔고"},
    {"key": "stock_loan", "label": "예탁증권담보융자", "unit": "조원", "digits": 1,
     "desc": "주식을 담보로 받은 대출"},
    {"key": "forced_sale", "label": "미수금 반대매매 비중", "unit": "%", "digits": 1,
     "desc": "미수금 대비 강제 처분 비중"},
]

# 미국 반도체 내부자 매매(SEC Form 4) — 미국 발행사만. TSM·ASML은 외국 민간 발행사라
# Form 4 의무가 없거나 공시 통화가 달라 금액을 섞을 수 없으므로 넣지 않는다.
INSIDER_DEFS: List[Dict[str, str]] = [
    {"code": "NVDA", "name": "NVIDIA"},
    {"code": "AMD", "name": "AMD"},
    {"code": "MU", "name": "마이크론"},
    {"code": "AVGO", "name": "브로드컴"},
    {"code": "LRCX", "name": "램리서치"},
    {"code": "AMAT", "name": "어플라이드"},
    {"code": "KLAC", "name": "KLA"},
    {"code": "INTC", "name": "인텔"},
]
INSIDER_WINDOW_DAYS = 60
INSIDER_MAX_FILINGS = 10  # 종목당 최근 Form 4 최대 건수(요청 수 제한)

# 글로벌 자산 8종 (자산 배분·머니 무브 파악용)
MONEY_FLOW: List[Dict[str, Any]] = [
    {"key": "ndx", "name": "나스닥100", "sym": "^NDX", "digits": 2, "cls": "지수"},
    {"key": "sox", "name": "필라델피아 반도체", "sym": "^SOX", "digits": 2, "cls": "지수"},
    {"key": "usdkrw", "name": "원/달러", "sym": "KRW=X", "digits": 1, "cls": "환율", "unit": "원"},
    {"key": "us10y", "name": "미 국채 10년", "sym": None, "digits": 2, "cls": "금리", "unit": "%"},
    {"key": "wti", "name": "WTI 유가", "sym": "CL=F", "digits": 2, "cls": "원자재", "unit": "$"},
    {"key": "gold", "name": "금", "sym": "GC=F", "digits": 1, "cls": "원자재", "unit": "$"},
    {"key": "btc", "name": "비트코인", "sym": "BTC-USD", "digits": 0, "cls": "디지털자산", "unit": "$"},
    {"key": "dxy", "name": "달러인덱스", "sym": "DX-Y.NYB", "digits": 2, "cls": "환율"},
]

# 뉴스 검색어 (구글 뉴스 RSS, 한국어)
NEWS_QUERIES: List[Tuple[str, str]] = [
    ("반도체 증시 OR 나스닥 OR 연준", "글로벌"),
    ("코스피 OR 삼성전자 OR SK하이닉스", "국내"),
]

# FOMC 일정은 공식 발표로 확인된 날짜만 수동 관리(틀린 날짜를 자동 생성하지 않는다)
FOMC_DATES = ["2026-12-09"]
BOK_RATE_MANUAL = {"value": 3.25, "as_of": "2026-11-26", "note": "한국은행 기준금리(11-26) 확인값"}


# ---------------------------------------------------------------------------
# 2. 지표 계산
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
    """20일선·60일선·볼린저·RSI·거래량 배수·20일선 크로스."""
    n = len(closes)
    if n < 2:
        return {}
    last = closes[-1]
    prev = closes[-2]
    sma20 = mean(closes[-20:]) if n >= 20 else None
    sma20_prev = mean(closes[-21:-1]) if n >= 21 else None
    sma60 = mean(closes[-60:]) if n >= 60 else None
    sd20 = stdev(closes[-20:]) if n >= 20 else None
    upper = sma20 + 2 * sd20 if sma20 is not None and sd20 is not None else None
    lower = sma20 - 2 * sd20 if sma20 is not None and sd20 is not None else None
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

    cross20 = None
    if sma20 is not None and sma20_prev is not None:
        if prev <= sma20_prev and last > sma20:
            cross20 = "up"
        elif prev >= sma20_prev and last < sma20:
            cross20 = "down"

    chg_pct = ((last / prev) - 1) * 100 if prev else 0.0
    hi52 = max(closes) if closes else last
    w20 = closes[-20:]
    return {
        "high20": round(max(w20), 4) if w20 else None,
        "low20": round(min(w20), 4) if w20 else None,
        "high_52w": round(hi52, 4) if hi52 else None,
        "last": round(last, 4),
        "prev": round(prev, 4),
        "chg_pct": round(chg_pct, 2),
        "sma20": r2(sma20),
        "sma20_prev": r2(sma20_prev),
        "sma60": r2(sma60),
        "gap20_pct": round((last / sma20 - 1) * 100, 2) if sma20 else None,
        "cross20": cross20,
        "bb_upper": r2(upper),
        "bb_lower": r2(lower),
        "bb_pos": r2(bb_pos, 3),
        "rsi14": r2(rsi, 1),
        "vol_ratio": r2(vol_ratio, 2),
        "high_52w_gap_pct": round((last / hi52 - 1) * 100, 1) if hi52 else None,
    }


def build_chart(ohlc_in: List[List[float]], closes: List[float], volumes: List[float],
                times: List[str]) -> Dict[str, Any]:
    """lightweight-charts 형식으로 변환."""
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
                    "color": "rgba(240,68,82,0.34)" if c >= o else "rgba(49,130,246,0.34)"})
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
    """{sym: {dates, close, volume, ohlc}} 반환. 실패 심볼 목록도 함께."""
    warnings: List[str] = []
    try:
        import pandas as pd  # noqa: F401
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
# 4. 매크로·뉴스 소스 (전부 키 없이 동작, 실패하면 사유를 남긴다)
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
            f"?series_id=DGS10&api_key={key}&file_type=json&sort_order=desc&limit=40"
        )
        obs = [o for o in j.get("observations", []) if o.get("value") not in (".", None)]
        if not obs:
            return None, "관측값 없음"
        cur = float(obs[0]["value"])
        prev = float(obs[5]["value"]) if len(obs) > 5 else None
        hist = [{"date": o["date"], "value": float(o["value"])} for o in reversed(obs[:30])]
        return {"value": cur, "prev": prev,
                "chg_5d": round(cur - prev, 2) if prev is not None else None,
                "as_of": obs[0]["date"], "source": "FRED DGS10", "history": hist}, None
    except Exception as e:
        return None, f"FRED 실패: {type(e).__name__}: {e}"


def fetch_us10y_treasury() -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """미 재무부 일별 국채 수익률 CSV (키 없음, 하루 1회 갱신)."""
    try:
        year = datetime.now(KST).year
        url = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
               f"daily-treasury-rates.csv/{year}/all?type=daily_treasury_yield_curve"
               f"&field_tdr_date_value={year}&page&_format=csv")
        r = requests.get(url, headers={"User-Agent": UA}, timeout=25)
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
        hist = [{"date": pdate(x["Date"]).strftime("%Y-%m-%d"), "value": float(x["10 Yr"])}
                for x in reversed(rows[:30]) if x.get("10 Yr")]
        return {"value": v, "prev": prev,
                "chg_5d": round(v - prev, 2) if prev is not None else None,
                "as_of": pdate(row["Date"]).strftime("%Y-%m-%d"),
                "source": "미 재무부 일별 국채수익률", "history": hist}, None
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


_GOOGLE_SUFFIX = re.compile(r"\s+-\s+[^-]{2,30}$")


def fetch_news(queries: List[Tuple[str, str]], limit: int = 10) -> Tuple[List[Dict[str, Any]], Optional[str]]:
    """구글 뉴스 RSS 검색 결과를 제목·출처·시각·링크로 정리한다."""
    seen: Dict[str, Dict[str, Any]] = {}
    errors: List[str] = []
    for query, topic in queries:
        try:
            url = ("https://news.google.com/rss/search?q="
                   + requests.utils.quote(query) + "&hl=ko&gl=KR&ceid=KR:ko")
            r = requests.get(url, headers={"User-Agent": UA}, timeout=20)
            r.raise_for_status()
            root = ET.fromstring(r.content)
            for it in root.findall(".//item"):
                title = (it.findtext("title") or "").strip()
                link = (it.findtext("link") or "").strip()
                pub = it.findtext("pubDate")
                src_el = it.find("source")
                source = (src_el.text or "").strip() if src_el is not None else ""
                if not title or not link:
                    continue
                if "youtube" in source.lower() or "youtube" in title.lower():
                    continue
                clean = _GOOGLE_SUFFIX.sub("", title) if source and title.endswith(source) else title
                key = re.sub(r"[^\w가-힣]", "", clean)[:40]
                if not key or key in seen:
                    continue
                published = None
                if pub:
                    try:
                        published = parsedate_to_datetime(pub).astimezone(KST).isoformat(timespec="minutes")
                    except Exception:
                        published = None
                seen[key] = {
                    "title": clean,
                    "source": source,
                    "published": published,
                    "link": link,
                    "topic": topic,
                }
        except Exception as e:
            errors.append(f"뉴스({topic}) 실패: {type(e).__name__}: {e}")
    items = sorted(seen.values(), key=lambda x: x.get("published") or "", reverse=True)[:limit]
    return items, ("; ".join(errors) if errors and not items else None)


# ---------------------------------------------------------------------------
# 4-b. 실적 일정(Yahoo) · 국내 수급(네이버 금융)
# ---------------------------------------------------------------------------

def _num_or_none(v: Any) -> Optional[float]:
    """NaN/None 을 None 으로. 표시용 숫자는 소수 2자리."""
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f):
        return None
    return round(f, 2)


def fetch_earnings(defs: List[Dict[str, str]], today: Optional[date] = None
                   ) -> Tuple[List[Dict[str, Any]], List[str]]:
    """다음 실적 발표 예정일과 직전 분기 EPS 서프라이즈(%)

    yfinance earnings_dates 를 쓴다. 예정일이 확인되지 않은 종목은 추정하지 않고 제외한다.
    """
    warns: List[str] = []
    out: List[Dict[str, Any]] = []
    today = today or datetime.now(KST).date()
    try:
        import yfinance as yf
    except Exception as e:  # pragma: no cover
        return [], [f"yfinance 미설치: {e}"]

    for d in defs:
        try:
            tk = yf.Ticker(d["sym"])
            rows: List[Tuple[Any, Any]] = []
            try:
                ed = tk.earnings_dates
                if ed is not None and len(ed):
                    rows = [(idx, row) for idx, row in ed.iterrows()]
            except Exception as e:
                warns.append(f"{d['short']} earnings_dates 실패: {type(e).__name__}")

            nxt: Optional[Tuple[str, Any]] = None
            last: Optional[Tuple[str, Any]] = None
            for idx, row in rows:
                try:
                    dt = idx.to_pydatetime()
                except Exception:
                    continue
                dstr = dt.strftime("%Y-%m-%d")
                rep = row.get("Reported EPS")
                has_rep = rep is not None and rep == rep  # NaN 아님
                if not has_rep:
                    if nxt is None and dt.date() >= today:
                        nxt = (dstr, row)
                elif last is None:
                    last = (dstr, row)

            if nxt is None:  # 예정일이 아직 없으면 캘린더로 보조 확인
                try:
                    cal = tk.calendar or {}
                    for x in (cal.get("Earnings Date") or []):
                        if hasattr(x, "strftime") and x >= today:
                            nxt = (x.strftime("%Y-%m-%d"), {})
                            break
                except Exception:
                    pass
            if nxt is None:
                warns.append(f"{d['short']} 다음 실적일 미확인")
                continue

            out.append({
                "code": d["short"],
                "sym": d["sym"],
                "name": d["name"],
                "market": d["market"],
                "date": nxt[0],
                "d_day": (datetime.strptime(nxt[0], "%Y-%m-%d").date() - today).days,
                "eps_est": _num_or_none(nxt[1].get("EPS Estimate")),
                "last_date": last[0] if last else None,
                "last_surprise": _num_or_none(last[1].get("Surprise(%)")) if last else None,
                "last_eps": _num_or_none(last[1].get("Reported EPS")) if last else None,
                "last_est": _num_or_none(last[1].get("EPS Estimate")) if last else None,
                "source": "Yahoo Finance earnings_dates",
            })
        except Exception as e:
            warns.append(f"{d['short']} 실적 조회 실패: {type(e).__name__}")

    out.sort(key=lambda x: x["date"])
    return out, warns


NAVER_MOBILE_HEADERS = {
    "User-Agent": ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
                   "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"),
    "Referer": "https://m.stock.naver.com/",
    "Accept": "application/json",
}


def _parse_int(s: Any) -> Optional[int]:
    """'+2,554,942' → 2554942 (부호 유지)."""
    if s is None:
        return None
    t = re.sub(r"[^0-9+\-]", "", str(s))
    if t in ("", "+", "-"):
        return None
    try:
        return int(t)
    except ValueError:
        return None


def _streak(vals: List[Optional[int]]) -> Optional[Dict[str, Any]]:
    """최신→과거 순 방향 값에서 같은 부호가 이어진 일수."""
    if not vals or vals[0] is None:
        return None
    v0 = vals[0]
    if v0 == 0:
        return {"dir": "flat", "n": 0}
    sign = 1 if v0 > 0 else -1
    n = 0
    for v in vals:
        if v is None:
            break
        if (v > 0 and sign > 0) or (v < 0 and sign < 0):
            n += 1
        else:
            break
    return {"dir": "buy" if sign > 0 else "sell", "n": n}


def _flow_block(code: str, name: str, unit: str, days: List[Dict[str, Any]]) -> Dict[str, Any]:
    """days: 최신 → 과거 순 거래일 목록."""
    f = [d.get("foreign") for d in days]
    i = [d.get("inst") for d in days]
    fv = [x for x in f if x is not None]
    iv = [x for x in i if x is not None]
    return {
        "code": code,
        "name": name,
        "unit": unit,
        "days": days,
        "foreign_sum": sum(fv) if fv else None,
        "inst_sum": sum(iv) if iv else None,
        "foreign_streak": _streak(f),
        "inst_streak": _streak(i),
    }


def fetch_kr_flows(trade_dates: List[str]) -> Tuple[Optional[Dict[str, Any]], List[str]]:
    """네이버 금융에서 코스피·주요 종목의 최근 5거래일 외국인·기관 순매수를 실제 조회.

    trade_dates 는 yfinance 코스피 일봉 날짜(오래된 → 최신)를 그대로 쓴다.
    실패한 날짜·종목은 값을 만들지 않고 빼둔다.
    """
    warns: List[str] = []
    dates = [d for d in trade_dates if d][-5:]

    # --- 코스피 지수 (억원) ---
    market: Optional[Dict[str, Any]] = None
    days: List[Dict[str, Any]] = []
    for ds in dates:
        try:
            j = http_json(f"https://m.stock.naver.com/api/index/KOSPI/trend?bizdate={ds.replace('-', '')}",
                          NAVER_MOBILE_HEADERS, timeout=12)
            days.append({
                "date": ds,
                "foreign": _parse_int(j.get("foreignValue")),
                "inst": _parse_int(j.get("institutionalValue")),
                "personal": _parse_int(j.get("personalValue")),
            })
        except Exception as e:
            warns.append(f"코스피 수급 {ds} 실패: {type(e).__name__}")
    if days:
        market = _flow_block("KOSPI", "코스피", "억원", list(reversed(days)))

    # --- 주요 종목 (주) ---
    stocks: List[Dict[str, Any]] = []
    for st in KR_FLOW_STOCKS:
        try:
            j = http_json(f"https://m.stock.naver.com/api/stock/{st['code']}/integration",
                          NAVER_MOBILE_HEADERS, timeout=12)
            rows = j.get("dealTrendInfos") or []
            sd: List[Dict[str, Any]] = []
            hold = None
            for r in rows[:5]:
                bd = str(r.get("bizdate") or "")
                if len(bd) != 8:
                    continue
                sd.append({
                    "date": f"{bd[:4]}-{bd[4:6]}-{bd[6:]}",
                    "foreign": _parse_int(r.get("foreignerPureBuyQuant")),
                    "inst": _parse_int(r.get("organPureBuyQuant")),
                })
                if hold is None:
                    hr = str(r.get("foreignerHoldRatio") or "").replace("%", "").strip()
                    hold = _num_or_none(hr)
            if not sd:
                warns.append(f"{st['name']} 수급 데이터 없음")
                continue
            blk = _flow_block(st["code"], st["name"], "주", sd)
            blk["hold_ratio"] = hold
            stocks.append(blk)
        except Exception as e:
            warns.append(f"{st['name']} 수급 실패: {type(e).__name__}")

    if not market and not stocks:
        return None, warns or ["네이버 금융 응답 없음"]

    all_dates = [d["date"] for d in (market["days"] if market else [])] + \
                [d["date"] for s in stocks for d in s["days"]]
    return {
        "as_of": max(all_dates) if all_dates else None,
        "source": "네이버 금융 (m.stock.naver.com)",
        "market": market,
        "stocks": stocks,
        "trading_days": len(dates),
    }, warns


# ---------------------------------------------------------------------------
# 4-c. 신용·유동성 지표 (메모리 현물가 · 국내 대기 자금 · 하이일드/Put-Call · 내부자)
# ---------------------------------------------------------------------------

def http_text(url: str, headers: Optional[Dict[str, str]] = None, timeout: int = 25) -> str:
    """HTML/CSV/XML 텍스트. IPv6 경로가 막힌 환경이면 IPv4로 한 번 더 시도한다."""
    hdrs = {**{"User-Agent": UA}, **(headers or {})}
    try:
        r = requests.get(url, headers=hdrs, timeout=timeout)
        r.raise_for_status()
        return r.text
    except Exception:
        orig = socket.getaddrinfo

        def ipv4_only(host, port, family=0, type=0, proto=0, flags=0):
            return orig(host, port, socket.AF_INET, type, proto, flags)

        socket.getaddrinfo = ipv4_only  # type: ignore[assignment]
        try:
            r = requests.get(url, headers=hdrs, timeout=timeout)
            r.raise_for_status()
            return r.text
        finally:
            socket.getaddrinfo = orig  # type: ignore[assignment]


def _table_rows(seg: str) -> List[Dict[str, Any]]:
    """stockhub 반도체 페이지의 현물가 표(항목·가격·전일대비)를 행 단위로 읽는다."""
    out: List[Dict[str, Any]] = []
    group = None
    for cells in re.findall(r"<tr[^>]*>((?:\s*<td[^>]*>.*?</td>\s*)+)\s*</tr>", seg, re.S):
        tds = re.findall(r"<td([^>]*)>(.*?)</td>", cells, re.S)
        if len(tds) == 1:  # DDR5 · DDR4 · TLC 같은 묶음 머리글
            group = re.sub(r"<[^>]+>", "", tds[0][1]).strip()
            continue
        if len(tds) < 3:
            continue
        item = re.sub(r"<[^>]+>", "", tds[0][1]).strip()
        pm = re.search(r"\$<!-- -->([\d.]+)", tds[1][1])
        if not item or not pm:
            continue
        price = float(pm.group(1))
        attrs3, body3 = tds[2]
        tm = re.search(r"vs (\d{4}-\d{2}-\d{2}): \$([\d.]+)", attrs3 + body3)
        cm = re.search(r"([+-][\d.]+)%", body3)
        prev = float(tm.group(2)) if tm else None
        chg = round((price / prev - 1) * 100, 2) if prev else (float(cm.group(1)) if cm else None)
        out.append({
            "group": group,
            "item": item,
            "price": price,
            "prev": prev,
            "prev_date": tm.group(1) if tm else None,
            "chg_pct": chg,
            "stale": "Data is stale" in attrs3,
        })
    return out


def fetch_memory_spot() -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """DRAM·NAND 현물가(DRAMeXchange 공개분). stockhub.kr 의 공개 표에서 직접 읽는다."""
    url = "https://stockhub.kr/en/semiconductor"
    try:
        h = http_text(url, {"Accept-Language": "en-US,en;q=0.9"}, timeout=25)
    except Exception as e:
        return None, f"메모리 현물가 실패: {type(e).__name__}: {e}"

    i_dram = h.find("DRAM Spot Prices")
    i_nand = h.find("NAND Flash Spot Prices</h2>")
    if i_dram < 0:
        return None, "메모리 현물가 표를 찾지 못함(페이지 구조 변경?)"
    if i_nand < 0:
        i_nand = len(h)
    dram_html, nand_html = h[i_dram:i_nand], h[i_nand:]

    def meta(seg: str) -> Tuple[Optional[str], Optional[str]]:
        m = re.search(r"As of:<!-- -->\s*<!-- -->(\d{4}-\d{2}-\d{2})<span[^>]*>\(<!-- -->source "
                      r"(\d{4}-\d{2}-\d{2}) · DRAMeXchange", seg)
        return (m.group(2), m.group(1)) if m else (None, None)  # (자료 기준일, 페이지 기준일)

    dram_src, dram_page = meta(dram_html)
    nand_src, nand_page = meta(nand_html)
    dram = _table_rows(dram_html)
    nand = _table_rows(nand_html)
    if not dram and not nand:
        return None, "현물가 행을 찾지 못함"

    return {
        "as_of": dram_src,
        "page_as_of": dram_page,
        "source": "DRAMeXchange (stockhub.kr 경유)",
        "url": url,
        "unit": "USD",
        "dram": dram,
        "nand": {"as_of": nand_src, "page_as_of": nand_page, "items": nand},
        "note": "현물가(spot)이며 고정거래가가 아니다. 전일 대비는 직전 발표일 기준.",
    }, None


def fetch_kr_liquidity() -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """투자자 예탁금·신용융자·반대매매 비중 — 금융투자협회 통계 공개 API(maedong.kr)."""
    items: List[Dict[str, Any]] = []
    errs: List[str] = []
    for s in KR_LIQUIDITY_SERIES:
        try:
            j = http_json(f"https://maedong.kr/api/v1/macro/{s['key']}", timeout=20)
            rows = [(str(r.get("date")), float(r.get("value")))
                    for r in (j.get("rows") or [])
                    if r.get("date") and r.get("value") is not None]
            if len(rows) < 2:
                errs.append(f"{s['label']} 관측값 부족")
                continue
            (d1, v1), (d0, v0) = rows[-1], rows[-2]
            items.append({
                "key": s["key"],
                "label": s["label"],
                "unit": s["unit"],
                "digits": s["digits"],
                "desc": s["desc"],
                "value": round(v1, 2),
                "as_of": d1,
                "prev": round(v0, 2),
                "prev_date": d0,
                "chg": round(v1 - v0, 2),
                "chg_pct": round((v1 / v0 - 1) * 100, 2) if v0 else None,
                "spark": sparkline([v for _, v in rows[-60:]]),
            })
        except Exception as e:
            errs.append(f"{s['label']} 실패: {type(e).__name__}")
    if not items:
        return None, "; ".join(errs) or "국내 대기 자금 응답 없음"
    return {
        "as_of": max(i["as_of"] for i in items),
        "source": "금융투자협회 통계 · 공공데이터포털 (maedong.kr 공개 API)",
        "items": items,
        "note": "협회 통계는 1~2영업일 늦게 확정된다.",
    }, ("; ".join(errs) if errs else None)


def _fred_csv(series_id: str) -> List[Tuple[str, float]]:
    txt = http_text(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={series_id}", timeout=15)
    out: List[Tuple[str, float]] = []
    for row in list(csv.reader(io.StringIO(txt)))[1:]:
        if len(row) < 2 or not row[0].strip():
            continue
        v = row[1].strip()
        if v in ("", "."):
            continue
        try:
            out.append((row[0].strip(), float(v)))
        except ValueError:
            continue
    return out


def _hy_from_fred(obs: List[Tuple[str, float]], source: str,
                  today: Optional[date] = None) -> Dict[str, Any]:
    obs = sorted(obs, key=lambda x: x[0])
    d1, v1 = obs[-1]
    cutoff = (datetime.strptime(d1, "%Y-%m-%d").date() - timedelta(days=30)).isoformat()
    back = [o for o in obs if o[0] <= cutoff]
    d0, v0 = (back[-1] if back else (None, None))
    today = today or datetime.now(KST).date()
    lag = (today - datetime.strptime(d1, "%Y-%m-%d").date()).days
    return {
        "value": round(v1, 2),
        "as_of": d1,
        "prev_1m": round(v0, 2) if v0 is not None else None,
        "prev_1m_date": d0,
        "chg_1m_bp": round((v1 - v0) * 100, 1) if v0 is not None else None,
        "lag_days": lag,
        "source": source,
    }


def fetch_hy_oas(key: Optional[str]) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """미국 하이일드 스프레드(ICE BofA HY OAS). FRED → 공개 요약 순서로 시도."""
    errs: List[str] = []
    if key:
        try:
            j = http_json("https://api.stlouisfed.org/fred/series/observations"
                          f"?series_id=BAMLH0A0HYM2&api_key={key}&file_type=json"
                          "&sort_order=desc&limit=80")
            obs = [(o["date"], float(o["value"])) for o in j.get("observations", [])
                   if o.get("value") not in (".", None)]
            if obs:
                return _hy_from_fred(obs, "FRED BAMLH0A0HYM2"), None
            errs.append("FRED API 관측값 없음")
        except Exception as e:
            errs.append(f"FRED API 실패: {type(e).__name__}")
    try:
        obs = _fred_csv("BAMLH0A0HYM2")
        if obs:
            return _hy_from_fred(obs, "FRED BAMLH0A0HYM2 (CSV)"), None
        errs.append("FRED CSV 비어 있음")
    except Exception as e:
        errs.append(f"FRED CSV 실패: {type(e).__name__}")

    # 마지막 보루: 공개 요약 페이지(하루 1회 갱신, 1개월 변화는 제공하지 않음)
    try:
        h = http_text("https://thestockcheck.com/pulse", timeout=30)
        i = h.find("Junk-bond spread")
        seg = h[i:i + 900] if i >= 0 else ""
        m = re.search(r"<strong>([\d.]+)%</strong>", seg)
        dm = re.search(r"as of<!-- -->\s*<!-- -->([A-Z][a-z]{2}) (\d{1,2}), (\d{4})", seg)
        if m and dm:
            dt = datetime.strptime(f"{dm.group(1)} {dm.group(2)} {dm.group(3)}", "%b %d %Y").date()
            return {
                "value": float(m.group(1)),
                "as_of": dt.isoformat(),
                "prev_1m": None,
                "prev_1m_date": None,
                "chg_1m_bp": None,
                "lag_days": (datetime.now(KST).date() - dt).days,
                "source": "ICE BofA US HY OAS (thestockcheck.com 경유)",
            }, ("; ".join(errs) if errs else None)
        errs.append("공개 요약에서 값 없음")
    except Exception as e:
        errs.append(f"공개 요약 실패: {type(e).__name__}")
    return None, "; ".join(errs)


def fetch_put_call() -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """CBOE 일별 Put/Call 비율. 실패하면 공개 요약 페이지로 대체한다."""
    errs: List[str] = []
    try:
        h = http_text("https://www.cboe.com/us/options/market_statistics/daily/", timeout=30)

        def ratio(name: str) -> Optional[float]:
            m = re.search(re.escape(name) + r'\\",\\"value\\":\\"([\d.]+)', h)
            return float(m.group(1)) if m else None

        total = ratio("TOTAL PUT/CALL RATIO")
        if total is not None:
            dm = re.search(r'selectedDate\\":\\"(\d{4}-\d{2}-\d{2})', h)
            return {
                "total": total,
                "equity": ratio("EQUITY PUT/CALL RATIO"),
                "index": ratio("INDEX PUT/CALL RATIO"),
                "etp": ratio("EXCHANGE TRADED PRODUCTS PUT/CALL RATIO"),
                "as_of": dm.group(1) if dm else None,
                "source": "CBOE 일별 시장통계",
            }, None
        errs.append("CBOE 응답에 비율 없음")
    except Exception as e:
        errs.append(f"CBOE 실패: {type(e).__name__}")

    try:
        h = http_text("https://thestockcheck.com/pulse", timeout=30)
        m = re.search(r"Total put/call <!-- -->([\d.]+)<!-- -->", h)
        pm = re.search(r"\(<!-- -->([+-])<!-- -->([\d.]+)<!-- --> vs the previous session\)", h)
        dm = re.search(r"Put/Call as of ([A-Z][a-z]{2}) (\d{1,2}), (\d{4})", h)
        if m:
            dt = None
            if dm:
                dt = datetime.strptime(f"{dm.group(1)} {dm.group(2)} {dm.group(3)}", "%b %d %Y").date()
            return {
                "total": float(m.group(1)),
                "equity": None,
                "index": None,
                "etp": None,
                "prev_chg": (float(pm.group(2)) * (1 if pm.group(1) == "+" else -1)) if pm else None,
                "as_of": dt.isoformat() if dt else None,
                "source": "CBOE 총 Put/Call (thestockcheck.com 경유)",
            }, ("; ".join(errs) if errs else None)
        errs.append("공개 요약에서 비율 없음")
    except Exception as e:
        errs.append(f"공개 요약 실패: {type(e).__name__}")
    return None, "; ".join(errs)


SEC_HEADERS = {
    # SEC 는 연락 가능한 형식의 User-Agent 를 요구한다. 저장소에 주소를 넣고 싶으면 바꿔도 된다.
    "User-Agent": "MarketDashboard/1.0 (market-dashboard@example.com)",
    "Accept-Encoding": "gzip, deflate",
}


def _sec_json(url: str) -> Any:
    r = requests.get(url, headers=SEC_HEADERS, timeout=20)
    r.raise_for_status()
    time.sleep(0.12)  # SEC 권고: 초당 10건 이하
    return r.json()


def _sec_text(url: str) -> str:
    r = requests.get(url, headers=SEC_HEADERS, timeout=20)
    r.raise_for_status()
    time.sleep(0.12)
    return r.text


def _form4_tx(root: ET.Element) -> List[Dict[str, Any]]:
    """Form 4 XML 에서 장내 매수(P)·매도(S)만 뽑는다(파생상품 제외)."""
    name = (root.findtext(".//reportingOwnerId/rptOwnerName") or "").strip()
    rel = root.find(".//reportingOwnerRelationship")
    title = ""
    if rel is not None:
        title = (rel.findtext("officerTitle") or "").strip()
        if not title:
            title = "이사" if rel.findtext("isDirector") == "1" else ""
        if rel.findtext("isTenPercentOwner") == "1":
            title = (title + " · 10% 주주").strip(" ·")
    out: List[Dict[str, Any]] = []
    for tr in root.findall(".//nonDerivativeTransaction"):
        code = (tr.findtext(".//transactionCoding/transactionCode") or "").strip()
        if code not in ("P", "S"):
            continue
        sh = _num_or_none(tr.findtext(".//transactionShares/value"))
        pr = _num_or_none(tr.findtext(".//transactionPricePerShare/value"))
        out.append({
            "date": (tr.findtext(".//transactionDate/value") or "").strip(),
            "code": code,
            "insider": name,
            "title": title,
            "shares": sh,
            "price": pr,
            "value": round(sh * pr, 2) if sh and pr else None,
        })
    return out


def fetch_insiders(today: Optional[date] = None) -> Tuple[Optional[Dict[str, Any]], List[str]]:
    """미국 반도체 주요 종목의 최근 Form 4 장내매수·매도 요약(SEC EDGAR 원문)."""
    warns: List[str] = []
    today = today or datetime.now(KST).date()
    cut = (today - timedelta(days=INSIDER_WINDOW_DAYS)).isoformat()
    try:
        tickers = _sec_json("https://www.sec.gov/files/company_tickers.json")
        cik_map = {v["ticker"].upper(): str(v["cik_str"]).zfill(10) for v in tickers.values()}
    except Exception as e:
        return None, [f"SEC 종목 색인 실패: {type(e).__name__}: {e}"]

    items: List[Dict[str, Any]] = []
    for d in INSIDER_DEFS:
        cik = cik_map.get(d["code"])
        if not cik:
            warns.append(f"{d['code']} CIK 없음")
            continue
        try:
            sub = _sec_json(f"https://data.sec.gov/submissions/CIK{cik}.json")
            recent = (sub.get("filings") or {}).get("recent") or {}
            forms, dates = recent.get("form") or [], recent.get("filingDate") or []
            accs, docs = recent.get("accessionNumber") or [], recent.get("primaryDocument") or []
            picks = [(dates[i], accs[i], docs[i]) for i in range(min(len(forms), len(dates), len(accs), len(docs)))
                     if forms[i] == "4" and dates[i] >= cut][:INSIDER_MAX_FILINGS]
        except Exception as e:
            warns.append(f"{d['code']} 공시 목록 실패: {type(e).__name__}")
            continue

        tx: List[Dict[str, Any]] = []
        for _, acc, doc in picks:
            accn = acc.replace("-", "")
            base = doc.split("/")[-1]
            url = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accn}/{base}"
            try:
                root = ET.fromstring(_sec_text(url).encode("utf-8"))
                tx.extend(_form4_tx(root))
            except Exception as e:
                warns.append(f"{d['code']} Form 4 파싱 실패: {type(e).__name__}")
        if not picks:
            continue

        buys = [t for t in tx if t["code"] == "P"]
        sells = [t for t in tx if t["code"] == "S"]
        buy_v = sum(t["value"] or 0 for t in buys) or None
        sell_v = sum(t["value"] or 0 for t in sells) or None
        last = max((t["date"] for t in tx), default=max(x[0] for x in picks))
        items.append({
            "code": d["code"],
            "name": d["name"],
            "filings": len(picks),
            "buys": len(buys),
            "sells": len(sells),
            "buy_insiders": len({t["insider"] for t in buys}),
            "sell_insiders": len({t["insider"] for t in sells}),
            "buy_shares": round(sum(t["shares"] or 0 for t in buys)) or None,
            "sell_shares": round(sum(t["shares"] or 0 for t in sells)) or None,
            "buy_value": round(buy_v) if buy_v else None,
            "sell_value": round(sell_v) if sell_v else None,
            "net_value": round((buy_v or 0) - (sell_v or 0)) if (buy_v or sell_v) else None,
            "last_date": last,
            "recent": sorted(tx, key=lambda t: (t["date"], t["value"] or 0), reverse=True)[:3],
        })

    if not items:
        return None, warns + ["최근 Form 4 없음"]
    return {
        "as_of": max(i["last_date"] for i in items),
        "window_days": INSIDER_WINDOW_DAYS,
        "source": "SEC EDGAR Form 4 (장내매수 P · 장내매도 S)",
        "items": items,
        "note": "임원·이사·10% 주주의 장내매매만 집계합니다. 스톡옵션 행사(M)·보상 지급(A)·세금 원천징수(F)는 제외.",
    }, warns


# ---------------------------------------------------------------------------
# 5. 파생 계산 (섹터 평균·스크리너·시장 온도·브리핑)
# ---------------------------------------------------------------------------

def pct(a: Optional[float], b: Optional[float]) -> Optional[float]:
    if a is None or not b:
        return None
    return round((a / b - 1) * 100, 2)


def sparkline(closes: List[float], n: int = 24) -> List[int]:
    """최근 n개 종가를 0~100 정수로 정규화 (SVG 폴리라인용)."""
    xs = [c for c in closes[-n:] if c is not None]
    if len(xs) < 2:
        return []
    lo, hi = min(xs), max(xs)
    if hi == lo:
        return [50] * len(xs)
    return [int(round((x - lo) / (hi - lo) * 100)) for x in xs]


def build_money_flow(prices: Dict[str, Dict[str, list]],
                     us10y: Optional[Dict[str, Any]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for d in MONEY_FLOW:
        item: Dict[str, Any] = {k: d.get(k) for k in ("key", "name", "cls", "digits", "unit")}
        if d["sym"] is None:  # 미 10년물은 재무부/FRED 시계열 사용
            if not us10y:
                continue
            hist = us10y.get("history") or []
            vals = [h["value"] for h in hist]
            item.update({
                "last": us10y.get("value"),
                "prev": us10y.get("prev"),
                "chg_pct": None,
                "chg_abs": us10y.get("chg_5d"),
                "chg_5d_pct": None,
                "spark": sparkline(vals),
                "as_of": us10y.get("as_of"),
                "source": us10y.get("source"),
            })
            out.append(item)
            continue
        p = prices.get(d["sym"])
        if not p or not p["close"]:
            continue
        closes = p["close"]
        last = closes[-1]
        prev = closes[-2] if len(closes) > 1 else None
        back5 = closes[-6] if len(closes) > 5 else None
        item.update({
            "last": round(last, 4),
            "prev": round(prev, 4) if prev else None,
            "chg_pct": pct(last, prev),
            "chg_5d_pct": pct(last, back5),
            "spark": sparkline(closes),
            "as_of": p["dates"][-1],
            "source": "Yahoo Finance",
        })
        out.append(item)
    return out


def build_sectors(semi: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for g, label in GROUP_LABEL.items():
        rows = [s for s in semi if s.get("group") == g]
        if not rows:
            continue
        chgs = [s["chg_pct"] for s in rows if s.get("chg_pct") is not None]
        up = sum(1 for c in chgs if c > 0)
        down = sum(1 for c in chgs if c < 0)
        leader = max(rows, key=lambda s: s.get("chg_pct") or -999)
        laggard = min(rows, key=lambda s: s.get("chg_pct") or 999)
        out.append({
            "group": g,
            "name": label,
            "avg_chg": round(mean(chgs), 2) if chgs else None,
            "count": len(rows),
            "up": up,
            "down": down,
            "leader": {"name": leader["name"], "short": leader["short"], "chg_pct": leader.get("chg_pct")},
            "laggard": {"name": laggard["name"], "short": laggard["short"], "chg_pct": laggard.get("chg_pct")},
        })
    out.sort(key=lambda x: (x["avg_chg"] is None, -(x["avg_chg"] or 0)))
    return out


def tag_item(it: Dict[str, Any]) -> List[Dict[str, str]]:
    tags: List[Dict[str, str]] = []
    rsi = it.get("rsi14")
    vol = it.get("vol_ratio")
    if rsi is not None and rsi <= 35:
        tags.append({"k": "oversold", "label": "과매도"})
    if rsi is not None and rsi >= 70:
        tags.append({"k": "overbought", "label": "과열"})
    if vol is not None and vol >= 1.5:
        tags.append({"k": "volume", "label": f"거래량 {vol:.1f}배"})
    if it.get("cross20") == "up":
        tags.append({"k": "cross_up", "label": "20일선 돌파"})
    if it.get("cross20") == "down":
        tags.append({"k": "cross_down", "label": "20일선 이탈"})
    return tags


def build_screener(semi: List[Dict[str, Any]]) -> Dict[str, List[Dict[str, Any]]]:
    def slim(s: Dict[str, Any]) -> Dict[str, Any]:
        return {k: s.get(k) for k in ("name", "short", "market", "group", "last", "chg_pct",
                                      "rsi14", "vol_ratio", "gap20_pct", "data_date")}

    def pick(pred) -> List[Dict[str, Any]]:
        rows = [s for s in semi if pred(s)]
        rows.sort(key=lambda s: (s.get("rsi14") if s.get("rsi14") is not None else 50))
        return [slim(s) for s in rows]

    return {
        "oversold": pick(lambda s: s.get("rsi14") is not None and s["rsi14"] <= 35),
        "overbought": pick(lambda s: s.get("rsi14") is not None and s["rsi14"] >= 70)[::-1],
        "volume": sorted([slim(s) for s in semi if (s.get("vol_ratio") or 0) >= 1.5],
                         key=lambda s: -(s.get("vol_ratio") or 0)),
        "cross_up": [slim(s) for s in semi if s.get("cross20") == "up"],
        "cross_down": [slim(s) for s in semi if s.get("cross20") == "down"],
    }


def build_drawdown(items: List[Dict[str, Any]], limit: int = 12) -> Optional[Dict[str, Any]]:
    """52주 종가 고점 대비 낙폭과 고점 회복 시 필요 상승률을 계산해 낙폭 큰 순으로 줄 세운다."""
    rows: List[Dict[str, Any]] = []
    for it in items:
        g = it.get("group")
        if g not in GROUP_LABEL and g not in ("index", "etf"):
            continue
        hi, last = it.get("high_52w"), it.get("last")
        if not hi or not last:
            continue
        rows.append({
            "short": it.get("short"),
            "name": it.get("name"),
            "market": it.get("market"),
            "group": GROUP_LABEL.get(g) or ("지수" if g == "index" else "ETF"),
            "last": last,
            "high_52w": hi,
            "chg_pct": it.get("chg_pct"),
            "dd_pct": round((last / hi - 1) * 100, 1),
            "recover_pct": round((hi / last - 1) * 100, 1),
            "data_date": it.get("data_date"),
        })
    if not rows:
        return None
    rows.sort(key=lambda r: r["dd_pct"])
    return {
        "as_of": max(r["data_date"] for r in rows if r.get("data_date")),
        "count": len(rows),
        "rows": rows[:limit],
        "source": "Yahoo Finance 일봉 종가 기준 52주 고점",
        "note": "52주 고점은 종가 기준(장중 고가 아님). 회복 시 필요 상승률은 고점까지의 거리.",
    }


def _fng_kr(rating: Optional[str]) -> str:
    if not rating:
        return ""
    m = {
        "extreme fear": "극단적 공포", "fear": "공포", "neutral": "중립",
        "greed": "탐욕", "extreme greed": "극단적 탐욕",
    }
    return m.get(str(rating).lower(), str(rating))


def compute_market_temp(fng_cnn: Optional[Dict[str, Any]], fng_crypto: Optional[Dict[str, Any]],
                        macro: Dict[str, Any], indices: Dict[str, Any]) -> Dict[str, Any]:
    """5개 지표를 위험선호(+1)/중립(0)/위험회피(-1)로 채점."""
    rows: List[Dict[str, Any]] = []
    if fng_cnn:
        s = fng_cnn["score"]
        tone = 1 if s > 55 else -1 if s < 45 else 0
        rows.append({"tone": tone, "label": "CNN 공포·탐욕", "value": f"{s:g}",
                     "read": _fng_kr(fng_cnn.get("rating")),
                     "note": "55 초과 위험선호 · 45 미만 위험회피"})
    vix = macro.get("vix")
    if vix:
        v = float(vix["value"])
        tone = 1 if v < 15 else 0 if v < 20 else -1
        read = "안정" if v < 15 else "보통" if v < 20 else "경계" if v < 30 else "공포"
        rows.append({"tone": tone, "label": "VIX", "value": f"{v:.2f}", "read": read,
                     "note": "20 미만 안정 · 20 이상 경계"})
    ndx = indices.get("ndx")
    if ndx and ndx.get("sma20"):
        g = ndx.get("gap20_pct") or 0
        tone = 1 if g >= 0.5 else -1 if g <= -0.5 else 0
        rows.append({"tone": tone, "label": "나스닥100 · 20일선", "value": f"{g:+.2f}%",
                     "read": "20일선 상회" if g >= 0 else "20일선 하회",
                     "note": f"20일선 {ndx['sma20']:,.2f}"})
    fx = macro.get("usdkrw")
    if fx:
        c5 = fx.get("chg_5d_pct")
        tone = 0 if c5 is None else (1 if c5 <= -1 else -1 if c5 >= 1 else 0)
        rows.append({"tone": tone, "label": "원/달러 (5일)",
                     "value": f"{c5:+.2f}%" if c5 is not None else f"{fx['value']:,.1f}",
                     "read": "원화 강세" if (c5 or 0) <= -1 else "원화 약세" if (c5 or 0) >= 1 else "보합",
                     "note": f"현재 {fx['value']:,.1f}원"})
    ty = macro.get("us10y")
    if ty:
        v = float(ty["value"])
        tone = 1 if v < 4.0 else -1 if v > 4.5 else 0
        rows.append({"tone": tone, "label": "미 국채 10년", "value": f"{v:.2f}%",
                     "read": "저금리" if v < 4.0 else "고금리" if v > 4.5 else "중립 구간",
                     "note": "4.0% 미만 완화 · 4.5% 초과 부담"})

    score = sum(r["tone"] for r in rows)
    up = sum(1 for r in rows if r["tone"] > 0)
    down = sum(1 for r in rows if r["tone"] < 0)
    verdict, state = "혼재", "hold"
    if score >= 2:
        verdict, state = "위험선호 우위", "risk_on"
    elif score <= -2:
        verdict, state = "위험회피 우위", "risk_off"
    if not rows:
        verdict, state = "데이터 없음", "hold"
    return {
        "score": score,
        "max_score": len(rows),
        "verdict": verdict,
        "state": state,
        "risk_on": up,
        "neutral": len(rows) - up - down,
        "risk_off": down,
        "rows": rows,
    }


def build_briefing(temp: Dict[str, Any], macro: Dict[str, Any], indices: Dict[str, Any],
                   sectors: List[Dict[str, Any]], semi: List[Dict[str, Any]],
                   fng_cnn: Optional[Dict[str, Any]], money_flow: List[Dict[str, Any]]) -> List[str]:
    """증권사 데일리 요약 형식의 3문장. 사실만, 명사형 단문."""
    lines: List[str] = []

    # 1) 지수 · 심리
    parts: List[str] = []
    ndx = indices.get("ndx")
    if ndx and ndx.get("last") is not None:
        seg = f"나스닥100 {ndx['last']:,.2f} ({ndx['chg_pct']:+.2f}%)"
        if ndx.get("sma20"):
            gap = ndx.get("gap20_pct") or 0
            seg += f", 20일선 {gap:+.2f}% {'상회' if gap >= 0 else '하회'}"
        parts.append(seg)
    if fng_cnn:
        parts.append(f"CNN 공포탐욕 {fng_cnn['score']:g} {_fng_kr(fng_cnn.get('rating'))}".strip())
    kospi = indices.get("kospi")
    if kospi and kospi.get("last") is not None:
        parts.append(f"코스피 {kospi['last']:,.2f} ({kospi['chg_pct']:+.2f}%)")
    if parts:
        lines.append(" · ".join(parts))

    # 2) 변동성 · 금리 · 환율
    parts = []
    vix = macro.get("vix")
    if vix:
        seg = f"VIX {float(vix['value']):.2f}"
        if vix.get("chg_pct") is not None:
            seg += f" ({vix['chg_pct']:+.1f}%)"
        parts.append(seg)
    ty = macro.get("us10y")
    if ty:
        seg = f"미 10년물 {float(ty['value']):.2f}%"
        if ty.get("chg_5d") is not None:
            seg += f" (5일 {ty['chg_5d']:+.2f}%p)"
        parts.append(seg)
    fx = macro.get("usdkrw")
    if fx:
        seg = f"원/달러 {float(fx['value']):,.1f}원"
        if fx.get("chg_5d_pct") is not None:
            seg += f" (5일 {fx['chg_5d_pct']:+.2f}%)"
        parts.append(seg)
    if parts:
        lines.append(" · ".join(parts))

    # 3) 섹터 · 종목 breadth
    parts = []
    if sectors:
        lead = sectors[0]
        if lead.get("avg_chg") is not None:
            parts.append(f"주도 섹터 {lead['name']} {lead['avg_chg']:+.2f}%")
        if len(sectors) > 1 and sectors[-1].get("avg_chg") is not None:
            parts.append(f"부진 {sectors[-1]['name']} {sectors[-1]['avg_chg']:+.2f}%")
    if semi:
        chgs = [s["chg_pct"] for s in semi if s.get("chg_pct") is not None]
        up = sum(1 for c in chgs if c > 0)
        down = sum(1 for c in chgs if c < 0)
        parts.append(f"반도체 15종목 중 상승 {up} · 하락 {down}")
        best = max(semi, key=lambda s: s.get("chg_pct") or -999)
        if (best.get("chg_pct") or 0) > 0:
            parts.append(f"{best['name']} {best['chg_pct']:+.2f}%")
    if parts:
        lines.append(" · ".join(parts))

    if not lines:
        lines = ["시장 데이터를 불러오지 못했습니다. 잠시 후 새로고침하세요."]
    return lines[:3]


def next_fomc(today: datetime) -> Optional[Dict[str, Any]]:
    for ds in FOMC_DATES:
        d = datetime.strptime(ds, "%Y-%m-%d").replace(tzinfo=KST)
        if d.date() >= today.date():
            return {"date": ds, "d_day": (d.date() - today.date()).days, "source": "공식 발표일 기준"}
    return None


# ---------------------------------------------------------------------------
# 6. 조립
# ---------------------------------------------------------------------------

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

    # --- 6-1. 시세 ---------------------------------------------------------
    all_defs = SEMI_CHAIN + INDEX_DEFS + FUTURE_DEFS
    syms = list(dict.fromkeys(d["sym"] for d in all_defs))
    extra = ([y for _, y, _ in CHART_SETS]
             + [d["sym"] for d in MONEY_FLOW if d.get("sym")]
             + ["^VIX", "^TNX", "JPY=X"])
    for s in extra:
        if s and s not in syms:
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

    # --- 6-2. 매크로 -------------------------------------------------------
    fng_cnn, e = fetch_cnn_fng()
    note("CNN Fear & Greed", bool(fng_cnn), e or "정상")
    if e:
        warnings.append(e)

    fng_crypto, e = fetch_crypto_fng()
    note("alternative.me 크립토 F&G", bool(fng_crypto), e or "정상")
    if e:
        warnings.append(e)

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
        t10 = None
        tp = prices.get("^TNX")
        if tp and len(tp["close"]) > 5:
            closes = tp["close"]
            prev5 = closes[-6]
            t10 = {
                "value": round(closes[-1], 3),
                "prev": round(closes[-2], 3),
                "chg_5d": round(closes[-1] - prev5, 2),
                "as_of": tp["dates"][-1],
                "source": "Yahoo Finance (^TNX)",
                "history": [{"date": d, "value": round(c, 3)} for d, c in zip(tp["dates"], closes)][-30:],
            }
        if t10:
            us10y = t10
            note("미 10년물 (Yahoo ^TNX)", True, t10["source"])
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
        warnings.append("한은 기준금리는 ECOS_API_KEY가 없어 확인값(3.25%)을 수동 표기합니다.")

    jpy = None
    jp = prices.get("JPY=X")
    if jp and jp["close"]:
        jpy = {"value": round(jp["close"][-1], 2),
               "chg_pct": pct(jp["close"][-1], jp["close"][-2] if len(jp["close"]) > 1 else None),
               "as_of": jp["dates"][-1]}

    macro_block = {
        "usdkrw": usdkrw,
        "us10y": us10y,
        "vix": vix,
        "jpy": jpy,
        "bok_rate": bok,
        "next_fomc": next_fomc(now),
    }

    # --- 6-3. 지수 블록 ----------------------------------------------------
    def idx_block(short: str) -> Optional[Dict[str, Any]]:
        it = by_short.get(short)
        if not it:
            return None
        keep = ["last", "prev", "chg_pct", "sma20", "sma60", "gap20_pct", "rsi14",
                "bb_upper", "bb_lower", "bb_pos", "vol_ratio", "high_52w", "high_52w_gap_pct", "data_date",
                "name", "short", "market", "sym", "group", "high20", "low20", "cross20"]
        return {k: it.get(k) for k in keep if k in it}

    indices = {k: idx_block(v) for k, v in
               [("ndx", "NDX"), ("spx", "SPX"), ("sox", "SOX"), ("kospi", "KOSPI"),
                ("kosdaq", "KOSDAQ"), ("qqq", "QQQ"), ("soxx", "SOXX"), ("kodex200", "069500"),
                ("nq_f", "NQ"), ("es_f", "ES")]}

    # --- 6-4. 차트 시계열 --------------------------------------------------
    charts: Dict[str, Any] = {}
    for code, sym, label in CHART_SETS:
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
            "name": label or next((d["name"] for d in all_defs if d["sym"] == sym), sym),
            "sym": sym,
            "stats": st,
            "data_date": p["dates"][-1],
            **build_chart(ohlc_in, [float(c) for c in closes], vols, times),
        }

    # --- 6-5. 파생 데이터 --------------------------------------------------
    semi = [it for it in items if it.get("group") in GROUP_LABEL]
    for s in semi:
        s["tags"] = tag_item(s)
    sectors = build_sectors(semi)
    screener = build_screener(semi)
    money_flow = build_money_flow(prices, us10y)
    news, e = fetch_news(NEWS_QUERIES, limit=10)
    note("구글 뉴스 RSS", bool(news), e or f"{len(news)}건")
    if e and not news:
        warnings.append(e)

    temp = compute_market_temp(fng_cnn, fng_crypto, macro_block, indices)
    briefing = build_briefing(temp, macro_block, indices, sectors, semi, fng_cnn, money_flow)
    drawdown = build_drawdown(items)
    if drawdown:
        note("52주 낙폭 (Yahoo 종가)", True, f"{drawdown['count']}종목 계산")
    else:
        note("52주 낙폭", False, "계산할 종가 없음")

    # --- 6-5b. 실적 일정 · 국내 수급 ----------------------------------------
    earnings, ewarn = fetch_earnings(EARNINGS_DEFS, now.date())
    warnings.extend(ewarn)
    note("실적 발표 일정 (Yahoo)", bool(earnings),
         f"{len(earnings)}종목" + (f" · {ewarn[-1]}" if ewarn else ""))

    kp_idx = prices.get("^KS11")
    kr_flows, kwarn = fetch_kr_flows((kp_idx or {}).get("dates", [])[-5:])
    warnings.extend(kwarn)
    if kr_flows:
        note("국내 수급 (네이버 금융)", True,
             f"코스피 {'/'.join(d['date'][5:] for d in (kr_flows.get('market') or {}).get('days', [])) or '–'} · "
             f"종목 {len(kr_flows.get('stocks', []))}개")
    else:
        note("국내 수급 (네이버 금융)", False, (kwarn[-1] if kwarn else "수집 실패"))

    # --- 6-5c. 신용·유동성·현물가 지표 --------------------------------------
    memory_spot, e = fetch_memory_spot()
    if memory_spot:
        note("DRAM·NAND 현물가 (DRAMeXchange)", True,
             f"DRAM {len(memory_spot['dram'])}종 · NAND {len(memory_spot['nand']['items'])}종 · {memory_spot.get('as_of')}")
    else:
        note("DRAM·NAND 현물가 (DRAMeXchange)", False, e or "수집 실패")
        warnings.append(e or "메모리 현물가 수집 실패")

    kr_liquidity, e = fetch_kr_liquidity()
    if kr_liquidity:
        note("국내 대기 자금 (금융투자협회)", True,
             f"{len(kr_liquidity['items'])}계열 · {kr_liquidity['as_of']}" +
             (f" · {e}" if e else ""))
    else:
        note("국내 대기 자금 (금융투자협회)", False, e or "수집 실패")
        warnings.append(e or "국내 대기 자금 수집 실패")

    hy_oas, e = fetch_hy_oas(fred_key)
    if hy_oas:
        note("하이일드 스프레드 (ICE BofA HY OAS)", True,
             f"{hy_oas['value']}% · {hy_oas['as_of']} · {hy_oas['source']}")
        if e:  # FRED 직접 조회가 막혀 공개 요약으로 대체한 경우
            warnings.append("하이일드 스프레드: FRED 직접 조회 실패 → " + e)
    else:
        note("하이일드 스프레드 (ICE BofA HY OAS)", False, e or "수집 실패")
        warnings.append(e or "하이일드 스프레드 수집 실패")

    put_call, e = fetch_put_call()
    if put_call:
        note("CBOE Put/Call", True,
             f"총 {put_call['total']} · {put_call.get('as_of')} · {put_call['source']}")
        if e:
            warnings.append("Put/Call: CBOE 직접 조회 실패 → " + e)
    else:
        note("CBOE Put/Call", False, e or "수집 실패")
        warnings.append(e or "Put/Call 수집 실패")

    insider, iwarn = fetch_insiders(now.date())
    warnings.extend(iwarn)
    note("미국 반도체 내부자 (SEC Form 4)", bool(insider),
         f"{len(insider['items'])}종목 · 최근 {INSIDER_WINDOW_DAYS}일" if insider
         else (iwarn[-1] if iwarn else "수집 실패"))

    # --- 6-6. 저장 ---------------------------------------------------------
    as_of = now.isoformat(timespec="seconds")
    payload = {
        "schema": 4,
        "generated_at": as_of,
        "as_of": as_of,
        "stale_after_min": 90,
        "timezone": "Asia/Seoul",
        "note": "시장 데이터만 담습니다. 계좌·보유 종목·개인 기록은 포함하지 않습니다.",
        "market": {
            "temp": temp,
            "briefing": briefing,
        },
        "fng_cnn": fng_cnn,
        "fng_crypto": fng_crypto,
        "macro": macro_block,
        "macro_credit": {
            "hy_oas": hy_oas,
            "put_call": put_call,
            "note": "하이일드 스프레드는 FRED 조회일 기준, Put/Call은 직전 거래일 기준입니다.",
        },
        "memory_spot": memory_spot,
        "kr_liquidity": kr_liquidity,
        "insider": insider,
        "drawdown": drawdown,
        "money_flow": money_flow,
        "news": news,
        "sectors": sectors,
        "screener": screener,
        "earnings": earnings,
        "kr_flows": kr_flows,
        "indices": indices,
        "semi": semi,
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
        print(f"     종목 {len(items)} · 차트 {len(charts)} · 뉴스 {len(news)} · 소스 성공 {len(ok)} / 실패 {len(bad)}")
        print("     지표: " + " · ".join(filter(None, [
            f"DRAM {len(memory_spot['dram'])}종" if memory_spot else None,
            f"예탁금 {kr_liquidity['items'][0]['value']}조" if kr_liquidity else None,
            f"HY {hy_oas['value']}%" if hy_oas else None,
            f"P/C {put_call['total']}" if put_call else None,
            f"내부자 {len(insider['items'])}종목" if insider else None,
            f"낙폭 {drawdown['count']}종목" if drawdown else None,
        ])))
        if bad:
            print("     실패: " + ", ".join(bad))
        print("     브리핑: " + " / ".join(briefing))
        for w in warnings:
            print("     ! " + w)
    return 0


if __name__ == "__main__":
    sys.exit(main())
