/* ==========================================================================
   시장 관제탑 — glossary.js
   지표 이름 옆 (?)/점선 밑줄을 누르면 열리는 용어 해설 카드.
   app.js가 window.MARKET_DATA에 넣어 둔 현재 데이터로 "현재 상태" 한 줄을 만든다.
   해설 문구는 이 파일 안에만 있고, 어디로도 보내지 않는다.
   ========================================================================== */
(function () {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  function nf(v, d) {
    if (v == null || Number.isNaN(Number(v))) return '–';
    return new Intl.NumberFormat('ko-KR', {
      minimumFractionDigits: d == null ? 0 : d,
      maximumFractionDigits: d == null ? 0 : d,
    }).format(Number(v));
  }
  function pctText(v, d) {
    if (v == null || Number.isNaN(Number(v))) return '–';
    return (Number(v) > 0 ? '+' : '') + Number(v).toFixed(d == null ? 2 : d) + '%';
  }
  function md(iso) {
    if (!iso) return '–';
    const p = String(iso).slice(0, 10).split('-');
    return p.length === 3 ? p[1] + '-' + p[2] : String(iso);
  }
  const FNG_KR = {
    'extreme fear': '극단적 공포', fear: '공포', neutral: '중립',
    greed: '탐욕', 'extreme greed': '극단적 탐욕',
  };
  const has = (v) => v != null && !Number.isNaN(Number(v));

  /* 국내 대기 자금 항목 한 줄 */
  function liqLine(d, key, unit) {
    const k = d.kr_liquidity;
    const it = ((k && k.items) || []).find((x) => x.key === key);
    if (!it || !has(it.value)) return null;
    const head = '현재 ' + nf(it.value, it.digits == null ? 1 : it.digits) + unit;
    let tail = '';
    if (has(it.chg)) {
      const sign = Number(it.chg) > 0 ? '+' : '';
      tail = it.unit === '%'
        ? ' · 전일 ' + sign + Number(it.chg).toFixed(1) + '%p'
        : ' · 전일 ' + sign + Number(it.chg).toFixed(1) + '조';
    }
    return head + tail + (it.as_of ? ' (' + md(it.as_of) + ' 기준)' : '');
  }

  function semiStock(d) {
    const list = d.semi || [];
    return list.find((s) => s.short === '005930') || list[0] || null;
  }

  /* ------------------------------------------------------------- 해설 사전 */
  const TERMS = {
    /* ------------------------------------------------ 마켓 홈 · 시장 온도 */
    fng: {
      title: 'CNN 공포·탐욕 지수',
      what: '미국 CNN이 주가 모멘텀, 신용 스프레드, 변동성, 안전자산 수요 등 7가지 지표를 묶어 투자 심리를 0에서 100 사이로 나타낸 값입니다. 낮으면 겁먹은 시장, 높으면 들뜬 시장입니다.',
      how: [
        '0~24 극단적 공포 · 25~44 공포',
        '45~55 중립 · 56~75 탐욕 · 76~100 극단적 탐욕',
        '보통 반대로 움직여서, 극단적 공포를 바닥 신호로 읽기도 합니다.',
      ],
      now(d) {
        const f = d.fng_cnn;
        if (!f || !has(f.score)) return null;
        const rating = FNG_KR[String(f.rating || '').toLowerCase()] || f.rating || '';
        return '현재 ' + Number(f.score).toFixed(1) + '/100 · ' + rating +
          (has(f.prev) ? ' (전일 ' + Number(f.prev).toFixed(1) + ')' : '');
      },
    },
    vix: {
      title: 'VIX · 변동성 지수',
      what: 'S&P 500 옵션 가격에 반영된 앞으로 30일의 예상 변동성을 숫자로 만든 것입니다. 흔히 "공포지수"라고 부르며, 시장이 놀라면 오르고 잠잠하면 내려갑니다.',
      how: [
        '20 미만 — 안정',
        '20~30 — 경계',
        '30 이상 — 공포',
        '10 근처는 매우 잠잠한 상태, 40을 넘으면 패닉에 가까운 수준입니다.',
      ],
      now(d) {
        const v = d.macro && d.macro.vix;
        if (!v || !has(v.value)) return null;
        const n = Number(v.value);
        const zone = n >= 30 ? '공포' : n >= 20 ? '경계' : '안정';
        return '현재 ' + n.toFixed(2) + ' → ' + zone +
          (has(v.chg_pct) ? ' (전일 대비 ' + pctText(v.chg_pct, 1) + ')' : '');
      },
    },
    ndx20: {
      title: '나스닥100 20일선 이격도',
      what: '나스닥100 지수가 최근 20거래일 평균 가격(20일선)에서 얼마나 떨어져 있는지를 %로 나타낸 값입니다. 20일선은 한 달치 흐름의 기준선이라, 위에 있으면 최근 흐름이 살아 있다는 뜻입니다.',
      how: [
        '0% 위 — 20일선 상회(단기 상승 흐름)',
        '0% 아래 — 20일선 하회(단기 조정)',
        '±5%를 넘으면 단기 과열·과매도로 보기도 합니다.',
      ],
      now(d) {
        const n = d.indices && d.indices.ndx;
        if (!n || !has(n.gap20_pct)) return null;
        const g = Number(n.gap20_pct);
        return '나스닥100 ' + nf(n.last, 2) + ' · 20일선 ' + nf(n.sma20, 2) +
          ' → ' + Math.abs(g).toFixed(2) + '% ' + (g >= 0 ? '위' : '아래');
      },
    },
    usdkrw: {
      title: '원/달러 환율',
      what: '1달러를 사는 데 필요한 원화 금액입니다. 숫자가 오르면 원화 가치가 떨어진(약세) 것이고, 외국인 자금이 국내 주식을 팔고 나갈 때 함께 오르는 경우가 많습니다.',
      how: [
        '상승 — 원화 약세(수입 물가·외국인 이탈 부담)',
        '하락 — 원화 강세(원화 자산에 유리)',
        '하루 ±0.3% 안쪽은 거의 보합으로 봅니다.',
      ],
      now(d) {
        const x = d.macro && d.macro.usdkrw;
        if (!x || !has(x.value)) return null;
        let tail = '';
        if (has(x.chg_5d_pct)) {
          const c = Number(x.chg_5d_pct);
          tail = ' · 5일 ' + pctText(c) + ' (' + (Math.abs(c) < 0.3 ? '보합' : c > 0 ? '원화 약세' : '원화 강세') + ')';
        }
        return '현재 ' + nf(x.value, 1) + '원' + tail;
      },
    },
    us10y: {
      title: '미 국채 10년물 금리',
      what: '미국 정부가 10년 만기로 돈을 빌릴 때 주는 금리입니다. 세계 자산 가격의 기준이 되는 금리로, 오르면 주식(특히 성장주)에 부담이 됩니다.',
      how: [
        '4.0% 미만 — 완화적',
        '4.0~4.5% — 중립',
        '4.5% 초과 — 고금리 부담',
        '짧은 기간에 급하게 오를수록 주가에는 더 부담입니다.',
      ],
      now(d) {
        const v = d.macro && d.macro.us10y;
        if (!v || !has(v.value)) return null;
        const n = Number(v.value);
        return '현재 ' + n.toFixed(2) + '% → ' + (n > 4.5 ? '고금리 구간' : n < 4.0 ? '완화 구간' : '중립 구간');
      },
    },
    hy_oas: {
      title: '하이일드 스프레드 (HY OAS)',
      what: '신용등급이 낮은(투자 부적격) 회사채 금리에서 미국 국채 금리를 뺀 차이입니다. 위험한 회사가 돈을 빌릴 때 이자를 얼마나 더 줘야 하는지를 보여줘서, 신용 시장의 불안 온도계로 씁니다.',
      how: [
        '3.5% 미만 — 안정',
        '3.5~4.5% — 보통',
        '4.5% 이상 — 경계(자금 조달 부담)',
        '갑자기 벌어지면 신용 경색 신호로 봅니다.',
      ],
      now(d) {
        const h = d.macro_credit && d.macro_credit.hy_oas;
        if (!h || !has(h.value)) return null;
        const n = Number(h.value);
        const zone = n < 3.5 ? '안정' : n < 4.5 ? '보통' : '경계';
        const lag = has(h.lag_days) && Number(h.lag_days) >= 3 ? ' · ' + h.lag_days + '일 지연' : '';
        return '현재 ' + n.toFixed(2) + '% → ' + zone + ' (' + md(h.as_of) + ' 기준' + lag + ')';
      },
    },
    putcall: {
      title: 'Put/Call 비율',
      what: '옵션 시장에서 하락에 베팅하는 풋옵션 거래량을 상승에 베팅하는 콜옵션 거래량으로 나눈 값입니다. 1보다 크면 하락 베팅이 더 많았다는 뜻입니다.',
      how: [
        '0.8 미만 — 낙관 우위',
        '0.8~1.0 — 중립',
        '1.0 이상 — 공포 우위',
        '한쪽으로 너무 쏠리면 반대로 움직이는 역지표로도 봅니다.',
      ],
      now(d) {
        const p = d.macro_credit && d.macro_credit.put_call;
        if (!p || !has(p.total)) return null;
        const n = Number(p.total);
        const parts = ['전체 ' + n.toFixed(2)];
        if (has(p.equity)) parts.push('주식 ' + Number(p.equity).toFixed(2));
        if (has(p.index)) parts.push('지수 ' + Number(p.index).toFixed(2));
        return parts.join(' · ') + ' → ' + (n >= 1 ? '공포 우위' : n >= 0.8 ? '중립' : '낙관 우위');
      },
    },

    /* ------------------------------------------------ 마켓 홈 · 대기 자금 */
    deposit: {
      title: '투자자 예탁금',
      what: '고객이 증권 계좌에 넣어 둔 현금, 즉 주식을 사려고 대기 중인 돈입니다. 늘면 시장에 들어올 수 있는 매수 여력이 커진 것으로 봅니다.',
      how: [
        '증가 — 대기 자금 유입(매수 여력 확대)',
        '감소 — 자금이 빠지거나 이미 주식으로 이동',
        '절대 금액보다 최근 방향과 추세를 보는 편이 낫습니다.',
      ],
      now: (d) => liqLine(d, 'deposit', '조원'),
    },
    credit_loan: {
      title: '신용융자 잔고',
      what: '증권사에서 돈을 빌려 주식을 산 금액의 합계입니다. 빚투 규모를 보여주며, 많이 늘어난 상태에서 주가가 밀리면 반대매매(강제 청산) 위험이 커집니다.',
      how: [
        '증가 — 빚을 내서 투자하는 분위기',
        '감소 — 빚을 갚는 디레버리징 진행',
        '예탁금 대비 비율로 보면 과열 정도를 더 잘 볼 수 있습니다.',
      ],
      now: (d) => liqLine(d, 'credit_loan', '조원'),
    },
    stock_loan: {
      title: '예탁증권담보융자',
      what: '보유한 주식을 담보로 증권사에서 현금을 빌린 금액입니다. 주식을 팔지 않고 돈을 끌어다 쓰는 방식이라, 신용융자와 함께 개인의 빚 부담을 보여줍니다.',
      how: [
        '증가 — 주식을 담보로 한 자금 수요가 커짐',
        '감소 — 담보 대출을 갚는 중',
        '신용융자와 합쳐서 개인 부채 총량으로 보기도 합니다.',
      ],
      now: (d) => liqLine(d, 'stock_loan', '조원'),
    },
    forced_sale: {
      title: '미수금 반대매매 비중',
      what: '주식을 사고 결제일까지 돈을 넣지 못한 미수금 가운데, 증권사가 다음 날 주식을 강제로 팔아 회수한 비율입니다. 높으면 그만큼 투자자들이 밀려났다는 뜻입니다.',
      how: [
        '1% 안팎 — 평소 수준',
        '2% 이상 — 위험 신호로 보는 경우가 많음',
        '거래일마다 크게 튀기도 해서 하루치보다 며칠 흐름으로 봅니다.',
      ],
      now: (d) => liqLine(d, 'forced_sale', '%'),
    },

    /* ---------------------------------------------------- 반도체 · 스크리너 */
    surprise: {
      title: '실적 서프라이즈',
      what: '실제로 발표된 분기 주당순이익(EPS)이 시장 예상치보다 얼마나 더 나왔는지를 %로 나타낸 값입니다. 플러스면 예상보다 잘 나온 것, 마이너스면 못 미친 것입니다.',
      how: [
        '+5% 이상 — 어닝 서프라이즈',
        '0% 근처 — 예상에 부합',
        '마이너스 — 어닝 쇼크 쪽',
        '발표 전에 기대가 이미 반영됐다면, 좋은 실적에도 주가가 빠지기도 합니다.',
      ],
      now(d) {
        const list = (d.earnings || []).filter((e) => has(e.last_surprise))
          .sort((a, b) => String(b.last_date || '').localeCompare(String(a.last_date || '')))
          .slice(0, 2);
        if (!list.length) return null;
        return list.map((e) => e.name + ' ' + pctText(e.last_surprise) + ' (' + md(e.last_date) + ')').join(' · ');
      },
    },
    memory_spot: {
      title: '메모리 현물가 (DRAM·NAND)',
      what: 'DRAM과 NAND 칩을 그때그때 거래할 때 붙는 현물(스팟) 가격입니다. 메모리 회사 실적보다 먼저 움직여서 업황을 가장 빠르게 보여주는 지표로 씁니다.',
      how: [
        '전일 대비 상승 — 수요가 강하다는 신호',
        '하락 — 재고·수요 부담',
        'DDR5·DDR4·NAND 등 품목별로 따로 보고, 고정거래가보다 먼저 방향이 나타납니다.',
      ],
      now(d) {
        const m = d.memory_spot;
        const dram = (m && m.dram) || [];
        if (!dram.length) return null;
        const pick = [dram[0], dram.find((r) => r.group === 'DDR4')].filter(Boolean);
        const seen = new Set();
        return pick.filter((r) => (seen.has(r.item) ? false : seen.add(r.item))).map((r) =>
          r.item + ' ' + Number(r.price).toFixed(3) + '달러' +
          (has(r.chg_pct) ? ' (' + pctText(r.chg_pct) + ')' : '')).join(' · ');
      },
    },
    krflow: {
      title: '외국인·기관 5일 수급',
      what: '최근 5거래일 동안 외국인과 기관이 그 종목(또는 시장)을 순매수(+)했는지 순매도(−)했는지 합한 금액입니다. 개인과 반대로 움직이는 경우가 많아 수급 방향을 볼 때 씁니다.',
      how: [
        '+ — 순매수(사들이는 중), − — 순매도',
        '금액이 클수록 힘이 세고, 며칠 연속인지도 함께 봅니다.',
        '외국인과 기관이 같이 사면 수급이 좋다고 읽습니다.',
      ],
      now(d) {
        const k = d.kr_flows;
        const m = k && k.market;
        if (!m || !has(m.foreign_sum)) return null;
        const f = (v) => (Number(v) > 0 ? '+' : '') + nf(v, 0) + '억';
        return '코스피 외국인 5일 ' + f(m.foreign_sum) + ' · 기관 ' + f(m.inst_sum) +
          (m.as_of ? ' (' + md(m.as_of) + ' 기준)' : '');
      },
    },
    drawdown: {
      title: '52주 고점 대비 낙폭',
      what: '지난 1년 중 가장 높았던 종가에서 지금 가격이 얼마나 내려와 있는지를 %로 나타낸 값입니다. 낙폭이 크면 고점 대비 많이 싸졌다는 뜻이지만, 그만큼 실적이 꺾였을 수도 있습니다.',
      how: [
        '0%에 가까움 — 고점 근처',
        '−20% 이상 — 통상 조정, −40% 이상 — 큰 하락',
        '"회복 시"는 지금 가격에서 다시 고점까지 가는 데 필요한 상승률입니다.',
      ],
      now(d) {
        const k = d.drawdown;
        const r = ((k && k.rows) || [])[0];
        if (!r || !has(r.dd_pct)) return null;
        return '낙폭 1위 ' + r.name + ' ' + Number(r.dd_pct).toFixed(1) + '% (고점 ' + nf(r.high_52w, 0) +
          '원 → 현재 ' + nf(r.last, 0) + '원)' + (k.count ? ' · ' + k.count + '종목 중' : '');
      },
    },
    rsi: {
      title: 'RSI14 · 상대강도지수',
      what: '최근 14거래일 동안 오른 날의 힘과 내린 날의 힘을 비교해 0에서 100 사이로 나타낸 지표입니다. 70을 넘으면 너무 뜨거운 상태, 30 아래면 너무 차가운 상태로 봅니다.',
      how: [
        '70 이상 — 과열(조정 가능성)',
        '35 이하 — 이 화면의 과매도 기준',
        '일반적으로는 30 이하를 과매도로 봅니다. 50 위/아래로 추세 방향을 나누기도 합니다.',
      ],
      now(d) {
        const parts = [];
        const ndx = d.indices && d.indices.ndx;
        if (ndx && has(ndx.rsi14)) parts.push('나스닥100 ' + ndx.rsi14);
        const s = semiStock(d);
        if (s && has(s.rsi14)) parts.push(s.name + ' ' + s.rsi14);
        return parts.length ? parts.join(' · ') : null;
      },
    },
    bollinger: {
      title: '볼린저밴드',
      what: '20일 이동평균선 위아래로 표준편차의 두 배만큼 띠를 그린 것입니다. 가격이 띠 위쪽에 붙으면 과열, 아래쪽에 붙으면 과매도로 보지만, 띠가 넓어졌다 좁아졌다 하며 변동성도 함께 보여줍니다.',
      how: [
        '밴드 상단 근처 — 단기 과열',
        '밴드 하단 근처 — 단기 과매도',
        '밴드 폭이 크게 좁아지면 변동이 커지기 전 신호로 보기도 합니다.',
      ],
      now(d) {
        const s = semiStock(d);
        if (!s || !has(s.bb_pos)) return null;
        return s.name + ' 밴드 내 위치 ' + Math.round(Number(s.bb_pos) * 100) + '% (하단 ' +
          nf(s.bb_lower, 0) + '원 ~ 상단 ' + nf(s.bb_upper, 0) + '원)';
      },
    },
    sma20: {
      title: '20일선 (20일 이동평균)',
      what: '최근 20거래일 종가의 평균입니다. 한 달치 흐름의 기준선으로, 주가가 위에 있으면 단기 상승, 아래에 있으면 단기 조정으로 봅니다.',
      how: [
        '주가 > 20일선 — 단기 상승 흐름',
        '주가 < 20일선 — 단기 조정',
        '20일선이 꺾는 방향으로 추세를 확인합니다.',
      ],
      now(d) {
        const parts = [];
        const n = d.indices && d.indices.ndx;
        if (n && has(n.sma20)) parts.push('나스닥100 ' + nf(n.sma20, 2));
        const s = semiStock(d);
        if (s && has(s.sma20)) {
          parts.push(s.name + ' ' + nf(s.sma20, 0) + '원' + (has(s.gap20_pct) ? ' (현재가 ' + pctText(s.gap20_pct) + ')' : ''));
        }
        return parts.length ? parts.join(' · ') : null;
      },
    },
    sma60: {
      title: '60일선 (60일 이동평균)',
      what: '최근 60거래일(약 3개월) 종가의 평균입니다. 20일선보다 느리게 움직여서 중기 추세의 기준으로 보고, 20일선과 교차하는지로 추세 전환을 판단하기도 합니다.',
      how: [
        '주가 > 60일선 — 중기 상승 흐름',
        '주가 < 60일선 — 중기 조정',
        '20일선이 60일선을 위로 뚫으면 골든크로스, 아래로 뚫으면 데드크로스라고 부릅니다.',
      ],
      now(d) {
        const parts = [];
        const n = d.indices && d.indices.ndx;
        if (n && has(n.sma60)) parts.push('나스닥100 ' + nf(n.sma60, 2));
        const s = semiStock(d);
        if (s && has(s.sma60)) parts.push(s.name + ' ' + nf(s.sma60, 0) + '원');
        return parts.length ? parts.join(' · ') : null;
      },
    },
  };

  /* ------------------------------------------------------------- 팝오버 UI */
  const SHEET_Q = '(max-width: 640px)';
  let pop = null;
  let scrim = null;
  let opener = null;
  let key = null;

  function ensureNodes() {
    if (pop) return;
    pop = document.createElement('div');
    pop.className = 'gloss';
    pop.id = 'gloss-pop';
    pop.hidden = true;
    pop.tabIndex = -1;
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-modal', 'false');
    pop.setAttribute('aria-labelledby', 'gloss-title');
    document.body.appendChild(pop);

    scrim = document.createElement('div');
    scrim.className = 'gloss-scrim';
    scrim.hidden = true;
    document.body.appendChild(scrim);

    scrim.addEventListener('click', () => close());

    pop.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-gloss-close]')) close();
    });
  }

  function body(t) {
    const d = window.MARKET_DATA || null;
    let now = null;
    if (t.now && d) {
      try { now = t.now(d); } catch (e) { now = null; }
    }
    return `<div class="gloss__head">
        <div class="gloss__id">
          <p class="gloss__kicker">용어 해설</p>
          <h2 class="gloss__title" id="gloss-title">${esc(t.title)}</h2>
        </div>
        <button type="button" class="gloss__close" data-gloss-close aria-label="닫기">
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.6 2.6l6.8 6.8M9.4 2.6l-6.8 6.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"></path></svg>
        </button>
      </div>
      <div class="gloss__sec">
        <h3>이게 뭔가요?</h3>
        <p>${esc(t.what)}</p>
      </div>
      <div class="gloss__sec">
        <h3>숫자 읽는 법</h3>
        <ul class="gloss__how">${(t.how || []).map((h) => `<li>${esc(h)}</li>`).join('')}</ul>
      </div>
      ${now ? `<div class="gloss__now"><h3>현재 상태</h3><p>${esc(now)}</p></div>` : ''}`;
  }

  function isSheet() {
    return window.matchMedia(SHEET_Q).matches;
  }

  function place() {
    if (!pop || pop.hidden || !opener) return;
    const sheet = isSheet();
    pop.classList.toggle('gloss--sheet', sheet);
    scrim.hidden = !sheet;
    if (sheet) {
      pop.style.left = '';
      pop.style.top = '';
      return;
    }
    const r = opener.getBoundingClientRect();
    const pad = 12;
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    let left = r.left + r.width / 2 - w / 2;
    left = Math.max(pad, Math.min(left, window.innerWidth - w - pad));
    let top = r.bottom + 8;
    if (top + h > window.innerHeight - pad) {
      const above = r.top - h - 8;
      top = above >= pad ? above : Math.max(pad, window.innerHeight - h - pad);
    }
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
  }

  function onKey(ev) {
    if (ev.key === 'Escape' || ev.key === 'Esc') {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    }
  }

  function onScroll() {
    if (!pop || pop.hidden) return;
    if (pop.classList.contains('gloss--sheet')) return;
    place();
  }

  function open(k, el) {
    const t = TERMS[k];
    if (!t) return;
    ensureNodes();
    if (opener && opener !== el) opener.setAttribute('aria-expanded', 'false');
    key = k;
    opener = el;
    pop.innerHTML = body(t);
    pop.hidden = false;
    pop.style.visibility = 'hidden';
    place();
    pop.style.visibility = '';
    el.setAttribute('aria-expanded', 'true');
    try { pop.focus({ preventScroll: true }); } catch (e) { pop.focus(); }
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
  }

  function close() {
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    scrim.hidden = true;
    pop.style.left = '';
    pop.style.top = '';
    if (opener) {
      opener.setAttribute('aria-expanded', 'false');
      try { opener.focus({ preventScroll: true }); } catch (e) { /* noop */ }
    }
    opener = null;
    key = null;
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', place);
  }

  /* 위임: 다른 화면이 다시 그려져도 그대로 동작한다.
     캡처 단계에서 처리해 표 머리글 정렬 같은 상위 클릭을 막는다. */
  document.addEventListener('click', function (ev) {
    const target = ev.target && ev.target.closest ? ev.target.closest('[data-term]') : null;
    if (target) {
      ev.preventDefault();
      ev.stopPropagation();
      const k = target.getAttribute('data-term');
      if (pop && !pop.hidden && opener === target) close();
      else open(k, target);
      return;
    }
    if (pop && !pop.hidden) {
      if (ev.target === scrim) return;
      if (!pop.contains(ev.target)) close();
    }
  }, true);
})();
