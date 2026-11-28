/* ==========================================================================
   시장 관제탑 — app.js
   data/market.json 하나를 읽어 화면을 그린다.
   계좌·보유 종목·개인 기록은 다루지 않으며 브라우저 저장소도 쓰지 않는다.
   ========================================================================== */
(function () {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* 용어 해설 트리거 — 클릭/키보드 처리는 assets/glossary.js가 위임으로 받는다. */
  const term = (k, label) => `<button type="button" class="term" data-term="${k}" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(label || k)} 설명 보기"><span aria-hidden="true">?</span></button>`;

  const NF = {};
  function fmt(v, d = 0) {
    if (v == null || Number.isNaN(Number(v))) return '–';
    const k = 'd' + d;
    if (!NF[k]) NF[k] = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
    return NF[k].format(Number(v));
  }
  function pct(v, d = 2) {
    if (v == null || Number.isNaN(Number(v))) return '–';
    return (Number(v) > 0 ? '+' : '') + Number(v).toFixed(d) + '%';
  }
  function signed(v, d = 2) {
    if (v == null || Number.isNaN(Number(v))) return '–';
    return (Number(v) > 0 ? '+' : '') + Number(v).toFixed(d);
  }
  function cls(v) {
    if (v == null || Number.isNaN(Number(v)) || Number(v) === 0) return 'flat';
    return Number(v) > 0 ? 'up' : 'down';
  }
  const GROUP = {
    memory: '메모리', foundry: '파운드리', equipment: '전공정 장비',
    packaging: '패키징', test: '테스트', accelerator: 'AI 가속기',
  };
  const FNG_KR = {
    'extreme fear': '극단적 공포', fear: '공포', neutral: '중립',
    greed: '탐욕', 'extreme greed': '극단적 탐욕',
  };
  const fngKr = (r) => FNG_KR[String(r || '').toLowerCase()] || r || '';

  const state = {
    data: null,
    tab: 'home',
    homeCode: 'NDX',
    range: { home: '6m' },
    table: 'semi',
    filter: 'all',
    sort: {
      semi: { key: 'chg_pct', dir: -1 },
      index: { key: 'chg_pct', dir: -1 },
    },
    chartCode: '005930',
    cmp: { codes: ['000660', '005930', 'NVDA', 'SOX'], range: '3m' },
    watch: [],
  };

  /* ------------------------------------------------- 관심종목 (localStorage)
     화면 설정만 브라우저에 저장한다. 종목 코드 외에는 아무것도 담지 않고
     서버·저장소로 보내지 않는다. */
  const WATCH_KEY = 'market.watch.v1';

  function readWatch() {
    try {
      const arr = JSON.parse(localStorage.getItem(WATCH_KEY) || '[]');
      if (!Array.isArray(arr)) return [];
      return arr.filter((x) => typeof x === 'string' && /^[0-9A-Z]{4,8}$/.test(x)).slice(0, 30);
    } catch (e) {
      return [];
    }
  }

  function writeWatch(list) {
    try { localStorage.setItem(WATCH_KEY, JSON.stringify(list)); } catch (e) { /* 저장 불가 환경 */ }
  }

  state.watch = readWatch();

  const root = document.documentElement;
  const theme = () => (root.dataset.theme === 'dark' ? 'dark' : 'light');

  /* ------------------------------------------------------------------ 테마 */
  function setTheme(next) {
    root.dataset.theme = next;
    const btn = $('#theme-toggle');
    if (btn) btn.setAttribute('aria-checked', next === 'dark' ? 'true' : 'false');
    const meta = $('#meta-theme');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#131722' : '#FFFFFF');
    resetWidgets();
    if (state.data) {
      if (state.tab === 'home') drawHome();
      if (state.tab === 'semi') drawSemi();
    }
    mountWidgets();
  }

  /* ------------------------------------------------------------------ 탭 */
  function setTab(name, push) {
    const panel = $('#panel-' + name);
    if (!panel) return;
    state.tab = name;
    $$('.tab').forEach((b) => {
      const on = b.dataset.tab === name;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $$('.panel').forEach((p) => { p.hidden = p.id !== 'panel-' + name; });
    if (push !== false && history.replaceState) history.replaceState(null, '', '#' + name);
    document.title = '시장 관제탑 — ' + ({ home: '마켓 홈', semi: '반도체 · 스크리너', calc: '계산기' }[name] || '마켓 홈');
    if (name === 'home') drawHome();
    if (name === 'semi') drawSemi();
    mountWidgets();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  /* ------------------------------------------------------------ 공통 포맷 */
  function dataDate() {
    const d = state.data;
    const it = d && d.indices && (d.indices.ndx || d.indices.spx);
    return (it && it.data_date) || '–';
  }
  function md(iso) {
    if (!iso) return '–';
    const p = String(iso).slice(0, 10).split('-');
    return p.length === 3 ? p[1] + '-' + p[2] : iso;
  }
  function genStamp() {
    const d = state.data;
    if (!d || !d.as_of) return '–';
    const t = new Date(d.as_of);
    const p2 = (n) => String(n).padStart(2, '0');
    return `${p2(t.getMonth() + 1)}-${p2(t.getDate())} ${p2(t.getHours())}:${p2(t.getMinutes())}`;
  }
  function newsTime(iso) {
    const t = new Date(iso);
    if (Number.isNaN(t.getTime())) return '';
    const now = new Date();
    if (t.toDateString() === now.toDateString()) {
      return t.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
    }
    return String(t.getMonth() + 1).padStart(2, '0') + '.' + String(t.getDate()).padStart(2, '0');
  }
  function dps(code) {
    if (code === 'USDKRW') return 1;
    if (/^\d{6}$/.test(code)) return 0;
    return 2;
  }

  /* ---------------------------------------------------------------- 상태 표시 */
  function statusUi() {
    const d = state.data;
    const stamp = $('#stamp');
    const text = $('#stamp-text');
    if (!stamp || !text) return;
    if (!d) {
      stamp.className = 'stamp is-error';
      text.textContent = '데이터 없음';
      return;
    }
    const ageMin = (Date.now() - new Date(d.as_of).getTime()) / 60000;
    const stale = ageMin > (d.stale_after_min || 90);
    stamp.className = 'stamp' + (stale ? ' is-stale' : '');
    text.textContent = (stale ? '갱신 지연 · ' : '') + genStamp() + ' 기준';
  }
  function notice(msg) {
    const b = $('#notice');
    if (!b) return;
    if (!msg) { b.hidden = true; b.textContent = ''; return; }
    b.hidden = false;
    b.textContent = msg;
  }

  /* ------------------------------------------------------------------ 스파크 */
  function starSvg(on) {
    return `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.7l1.93 3.91 4.32.63-3.13 3.05.74 4.3L8 11.55l-3.86 2.04.74-4.3L1.75 6.24l4.32-.63L8 1.7z" ${on ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"'}></path></svg>`;
  }

  function sparkline(values, tone, clsName) {
    if (!values || values.length < 2) return '';
    const w = 120, h = 34;
    const step = w / (values.length - 1);
    const pts = values.map((v, i) =>
      `${(i * step).toFixed(2)},${(h - 2 - (clamp(v, 0, 100) / 100) * (h - 6)).toFixed(2)}`).join(' ');
    return `<svg class="${clsName || 'flow__spark'} ${tone}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.4"
        stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"></polyline>
    </svg>`;
  }

  /* ==================================================================
     마켓 홈
     ================================================================== */
  const TAPE = [
    { code: 'SPX', key: 'spx', name: 'S&P 500', badge: 'S&P' },
    { code: 'ES', key: 'es_f', name: 'S&P 선물', badge: 'ES' },
    { code: 'NDX', key: 'ndx', name: '나스닥100', badge: 'NDX' },
    { code: 'NQ', key: 'nq_f', name: '나스닥 선물', badge: 'NQ' },
    { code: 'SOX', key: 'sox', name: '필라 반도체', badge: 'SOX' },
    { code: 'KOSPI', key: 'kospi', name: '코스피', badge: 'KOSPI' },
    { code: 'KOSDAQ', key: 'kosdaq', name: '코스닥', badge: 'KOSDAQ' },
    { code: 'USDKRW', key: null, name: '원/달러', badge: 'KRW' },
  ];

  function tapeValue(code, key) {
    const d = state.data;
    if (key) {
      const it = d.indices && d.indices[key];
      if (!it) return null;
      return { last: it.last, chg: it.chg_pct, dp: 2 };
    }
    const x = d.macro && d.macro.usdkrw;
    if (!x) return null;
    return { last: x.value, chg: x.chg_pct, dp: 1 };
  }

  function renderTape() {
    const wrap = $('#tape');
    if (!wrap) return;
    wrap.innerHTML = TAPE.map((t) => {
      const v = tapeValue(t.code, t.key);
      if (!v) return '';
      const on = state.homeCode === t.code;
      return `<button type="button" class="pill ${on ? 'is-on' : ''}" data-code="${t.code}" aria-pressed="${on}">
        <span class="pill__badge">${esc(t.badge)}</span>
        <span class="pill__body">
          <span class="pill__name">${esc(t.name)}</span>
          <span class="pill__line"><b class="pill__num">${fmt(v.last, v.dp)}</b><span class="pill__chg ${cls(v.chg)}">${pct(v.chg)}</span></span>
        </span>
      </button>`;
    }).join('');
    $$('#tape .pill').forEach((b) => {
      b.addEventListener('click', () => {
        state.homeCode = b.dataset.code;
        renderTape();
        drawHome();
      });
    });
  }

  /* ------------------------------------------------------- 내 관심 핀 바 */
  function itemIndex() {
    const d = state.data;
    const map = new Map();
    (d.semi || []).concat(d.indices_list || []).forEach((it) => {
      if (it && it.short) map.set(it.short, it);
    });
    return map;
  }

  function renderPinbar() {
    const bar = $('#pinbar');
    const box = $('#pinbar-items');
    if (!bar || !box || !state.data) return;
    const map = itemIndex();
    const items = state.watch.map((c) => map.get(c)).filter(Boolean);
    if (!items.length) {
      bar.hidden = true;
      box.innerHTML = '';
      return;
    }
    bar.hidden = false;
    box.innerHTML = items.map((it) => {
      const dp = priceDp(it);
      return `<button type="button" class="pinchip" data-code="${esc(it.short)}" title="${esc(it.name)} 차트 보기">
        <span class="pinchip__name">${esc(it.name)}</span>
        <b>${fmt(it.last, dp)}</b>
        <span class="${cls(it.chg_pct)}">${pct(it.chg_pct)}</span>
      </button>`;
    }).join('');
    $$('#pinbar .pinchip').forEach((b) => {
      b.addEventListener('click', () => {
        const code = b.dataset.code;
        if (state.data.charts && state.data.charts[code]) state.chartCode = code;
        setTab('semi');
      });
    });
  }

  function toggleWatch(code) {
    const i = state.watch.indexOf(code);
    if (i >= 0) state.watch.splice(i, 1);
    else {
      state.watch.push(code);
      if (state.watch.length > 30) state.watch.shift();
    }
    writeWatch(state.watch);
    renderTable();
    renderPinbar();
  }

  function drawHome() {
    if (!state.data) return;
    const code = state.homeCode;
    drawChart('home', code, false);
    renderHomeQuote(code);
  }

  const SYM_LABEL = {
    SPX: 'SPX', NDX: 'NDX', SOX: 'SOX', KOSPI: 'KOSPI', KOSDAQ: 'KOSDAQ', USDKRW: 'USD/KRW',
  };

  function symLabel(code) {
    if (SYM_LABEL[code]) return SYM_LABEL[code];
    const d = state.data;
    const cd = d.charts && d.charts[code];
    return ((cd && cd.sym) || code).replace(/^\^/, '');
  }

  function renderHomeQuote(code) {
    const d = state.data;
    const cd = d.charts && d.charts[code];
    if (!cd) return;
    const dp = dps(code);
    const st = cd.stats || {};
    $('#main-name').textContent = cd.name;
    $('#main-meta').textContent = `${symLabel(code)} · ${md(cd.data_date)} 종가`;
    $('#main-last').textContent = fmt(st.last, dp);
    const chg = $('#main-chg');
    chg.textContent = pct(st.chg_pct);
    chg.className = cls(st.chg_pct);
    $$('#ranges button').forEach((b) => b.classList.toggle('is-on', b.dataset.range === state.range.home));
  }

  /* ---------------------------------------------------- 시장 온도 · 브레스 */
  function renderPulse() {
    const d = state.data;
    const t = (d.market && d.market.temp) || {};
    const rows = t.rows || [];
    const fng = d.fng_cnn;
    const m = d.macro || {};
    const ndx = (d.indices && d.indices.ndx) || null;

    $('#temp-score').textContent = t.score == null ? '–' : (t.score > 0 ? '+' : '') + t.score;
    $('#temp-verdict').textContent = t.verdict || '–';
    $('#temp-cells').innerHTML = rows.map((r) =>
      `<i class="${r.tone > 0 ? 'tone-up' : r.tone < 0 ? 'tone-down' : 'tone-flat'}"></i>`).join('');
    $('#temp-note').textContent = rows.length
      ? `위험선호 ${t.risk_on || 0} · 중립 ${t.neutral || 0} · 위험회피 ${t.risk_off || 0} · ${rows.length}개 지표로 채점`
      : '–';

    const items = [];

    if (fng) {
      items.push({
        name: 'CNN 공포·탐욕',
        term: 'fng',
        value: Number(fng.score).toFixed(1),
        unit: '/100',
        state: fngKr(fng.rating),
        tone: fng.score >= 55 ? 'up' : fng.score <= 45 ? 'down' : 'flat',
        pos: clamp(fng.score, 0, 100),
        marks: [25, 75],
        lo: '0 공포',
        hi: '100 탐욕',
      });
    }
    if (m.vix && m.vix.value != null) {
      const v = Number(m.vix.value);
      items.push({
        name: 'VIX 변동성',
        term: 'vix',
        value: v.toFixed(2),
        unit: '',
        state: v >= 30 ? '공포' : v >= 20 ? '경계' : '안정',
        tone: v >= 20 ? 'down' : 'up',
        pos: clamp(((v - 10) / 40) * 100, 0, 100),
        marks: [25, 50],
        lo: '10 안정',
        hi: '50 공포',
      });
    }
    if (ndx && ndx.gap20_pct != null) {
      const g = Number(ndx.gap20_pct);
      items.push({
        name: '나스닥100 · 20일선',
        term: 'ndx20',
        value: pct(g),
        unit: '',
        state: g >= 0 ? '20일선 상회' : '20일선 하회',
        tone: g >= 0 ? 'up' : 'down',
        center: clamp(50 + g * 5, 0, 100),
        marks: [50],
        lo: '-10%',
        hi: '+10%',
      });
    }
    if (m.usdkrw && m.usdkrw.value != null) {
      const x = m.usdkrw;
      const c5 = x.chg_5d_pct;
      items.push({
        name: '원/달러 · 5일',
        term: 'usdkrw',
        value: fmt(x.value, 1),
        unit: '원',
        state: (t.rows && t.rows[3] && t.rows[3].read) || (c5 == null ? '–' : Math.abs(c5) < 0.3 ? '보합' : c5 > 0 ? '원화 약세' : '원화 강세'),
        tone: c5 == null || Math.abs(c5) < 0.3 ? 'flat' : c5 > 0 ? 'down' : 'up',
        center: clamp(50 + (c5 || 0) * 25, 0, 100),
        marks: [50],
        lo: '5일 -2%',
        hi: '+2%',
      });
    }
    if (m.us10y && m.us10y.value != null) {
      const v = Number(m.us10y.value);
      items.push({
        name: '미 국채 10년',
        term: 'us10y',
        value: v.toFixed(2) + '%',
        unit: '',
        state: v > 4.5 ? '고금리' : v < 4.0 ? '완화' : '중립',
        tone: v > 4.5 ? 'down' : v < 4.0 ? 'up' : 'flat',
        pos: clamp(((v - 3) / 3) * 100, 0, 100),
        marks: [33.3, 50],
        lo: '3.0%',
        hi: '6.0%',
      });
    }

    const cred = d.macro_credit || {};
    if (cred.hy_oas && cred.hy_oas.value != null) {
      const h = cred.hy_oas;
      const v = Number(h.value);
      const lag = h.lag_days != null && h.lag_days >= 3 ? ` · ${h.lag_days}일 지연` : '';
      items.push({
        name: '하이일드 스프레드',
        term: 'hy_oas',
        value: v.toFixed(2),
        unit: '%',
        state: v < 3.5 ? '안정' : v < 4.5 ? '보통' : '경계',
        tone: v < 3.5 ? 'up' : v > 4.5 ? 'down' : 'flat',
        pos: clamp(((v - 2) / 6) * 100, 0, 100),
        marks: [25, 41.7],
        lo: '2%',
        hi: '8%',
        sub: h.chg_1m_bp != null ? `1개월 ${signed(h.chg_1m_bp, 0)}bp` : md(h.as_of) + lag,
      });
    }
    if (cred.put_call && cred.put_call.total != null) {
      const p = cred.put_call;
      const v = Number(p.total);
      items.push({
        name: 'Put/Call 비율',
        term: 'putcall',
        value: v.toFixed(2),
        unit: '',
        state: v >= 1.0 ? '공포 우위' : v >= 0.8 ? '중립' : '낙관 우위',
        tone: v >= 1.0 ? 'down' : v < 0.8 ? 'up' : 'flat',
        pos: clamp(((v - 0.5) / 0.9) * 100, 0, 100),
        marks: [33.3, 55.6],
        lo: '0.5 낙관',
        hi: '1.4 공포',
        sub: [p.equity != null ? `주식 ${Number(p.equity).toFixed(2)}` : null, md(p.as_of)].filter(Boolean).join(' · '),
      });
    }

    $('#breadth').innerHTML = items.map((it) => {
      let fill;
      if (it.center != null) {
        const c = it.center;
        const left = c >= 50 ? 50 : c;
        const width = Math.max(0.6, Math.abs(c - 50));
        fill = `<i class="${'tone-' + (it.tone === 'up' ? 'up' : it.tone === 'down' ? 'down' : 'flat')}" style="left:${left.toFixed(1)}%;width:${width.toFixed(1)}%"></i>`;
      } else {
        fill = `<i class="tone-${it.tone}" style="left:0;width:${Math.max(0.6, it.pos).toFixed(1)}%"></i>`;
      }
      const marks = (it.marks || []).map((p) => `<b style="left:calc(${p}% - 0.5px)"></b>`).join('');
      return `<div class="breadth__item">
        <div class="breadth__top">
          <span class="breadth__name">${esc(it.name)}</span>${it.term ? term(it.term, it.name) : ''}
          <span class="breadth__state ${it.tone === 'up' ? 'up' : it.tone === 'down' ? 'down' : 'flat'}">${esc(it.state)}</span>
        </div>
        <p class="breadth__value">${it.value}${it.unit ? `<small>${esc(it.unit)}</small>` : ''}${it.sub ? `<em>${esc(it.sub)}</em>` : ''}</p>
        <div class="breadth__bar">${fill}${marks}</div>
        <div class="breadth__scale"><span>${esc(it.lo)}</span><span>${esc(it.hi)}</span></div>
      </div>`;
    }).join('');
  }

  /* ------------------------------------------------ 국내 대기 자금 (예탁금) */
  function renderLiquidity() {
    const d = state.data;
    const box = $('#liq');
    const meta = $('#liq-meta');
    if (!box) return;
    const k = d.kr_liquidity;
    if (!k || !(k.items || []).length) {
      box.innerHTML = '<p class="signals__empty">국내 대기 자금을 불러오지 못했습니다. (금융투자협회 통계 응답 없음)</p>';
      if (meta) meta.textContent = '';
      return;
    }
    box.innerHTML = k.items.map((it) => {
      const isPp = it.unit === '%';
      const delta = isPp
        ? signed(it.chg, 1) + '%p'
        : signed(it.chg, 1) + '조';
      const tone = cls(it.chg);
      const pctTxt = !isPp && it.chg_pct != null ? ` (${pct(it.chg_pct)})` : '';
      return `<article class="liq__cell">
        <div class="liq__top"><span class="liq__name">${esc(it.label)}</span>${term(it.key, it.label)}<span class="liq__unit">${esc(it.unit)}</span></div>
        <p class="liq__val">${fmt(it.value, it.digits)}<span class="liq__chg ${tone}">${delta}${pctTxt}</span></p>
        ${sparkline(it.spark, tone, 'liq__spark')}
        <p class="liq__note">${esc(it.desc || '')}</p>
      </article>`;
    }).join('');
    if (meta) meta.textContent = `${md(k.as_of)} 기준 · 60일 흐름`;
  }

  /* ------------------------------------------------------- 메모리 현물가 */
  function memRows(rows) {
    let group = null;
    return rows.map((r) => {
      const head = r.group && r.group !== group ? `<div class="mem__group">${esc(r.group)}</div>` : '';
      group = r.group;
      return head + `<div class="mem__row">
        <span class="mem__name">${esc(r.item)}</span>
        <b class="mem__price">${Number(r.price).toFixed(3)}</b>
        <span class="mem__chg ${r.chg_pct == null ? 'flat' : cls(r.chg_pct)}">${r.chg_pct == null ? '–' : pct(r.chg_pct)}</span>
      </div>`;
    }).join('');
  }

  function renderMemorySpot() {
    const d = state.data;
    const dramBox = $('#mem-dram');
    const nandBox = $('#mem-nand');
    const meta = $('#mem-meta');
    if (!dramBox || !nandBox) return;
    const m = d.memory_spot;
    if (!m || !(m.dram || []).length) {
      dramBox.innerHTML = '<p class="signals__empty">현물가를 불러오지 못했습니다. (DRAMeXchange 공개분 응답 없음)</p>';
      nandBox.innerHTML = '';
      if (meta) meta.textContent = '';
      return;
    }
    const head = `<div class="mem__row mem__row--head"><span class="mem__name">항목</span><span class="mem__price">현물가</span><span class="mem__chg">전일</span></div>`;
    dramBox.innerHTML = `<p class="mem__title">DRAM <small>USD · ${md(m.as_of)} 기준</small></p>${head}${memRows(m.dram)}`;

    const nand = m.nand || {};
    const keep = (nand.items || []).filter((r) => r.group !== 'MicroSD');
    if (keep.length) {
      const stale = keep.every((r) => r.stale);
      nandBox.innerHTML = `<p class="mem__title">NAND <small>USD · ${md(nand.as_of)} 기준${stale ? ' · 갱신 지연' : ''}</small></p>${head}${memRows(keep)}`;
    } else {
      nandBox.innerHTML = '';
    }
    if (meta) meta.textContent = `DRAMeXchange · 전일 대비`;
  }

  /* --------------------------------------------------- 미국 반도체 내부자 */
  function sharesTxt(n) {
    if (n == null) return '';
    if (n >= 10000) return (n / 10000).toFixed(1) + '만주';
    return fmt(n, 0) + '주';
  }

  function moneyTxt(v) {
    if (v == null) return '–';
    const a = Math.abs(v);
    const sign = v > 0 ? '+' : v < 0 ? '-' : '';
    if (a >= 1e6) return sign + '$' + (a / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return sign + '$' + Math.round(a / 1e3) + 'K';
    return sign + '$' + fmt(a, 0);
  }

  function renderInsiders() {
    const d = state.data;
    const box = $('#insider');
    const meta = $('#ins-meta');
    if (!box) return;
    const k = d.insider;
    if (!k || !(k.items || []).length) {
      box.innerHTML = '<p class="signals__empty">내부자 공시를 불러오지 못했습니다. (SEC EDGAR 응답 없음)</p>';
      if (meta) meta.textContent = '';
      return;
    }
    const rows = k.items.slice().sort((a, b) => (a.net_value || 0) - (b.net_value || 0));
    const cell = (n, shares, tone) => (n
      ? `<span class="ins__cell ${tone}">${n}건<small>${sharesTxt(shares)}</small></span>`
      : '<span class="ins__cell flat">–</span>');
    box.innerHTML = `<div class="ins__row ins__row--head">
        <span class="ins__name">종목</span><span class="ins__cell">장내 매수</span>
        <span class="ins__cell">장내 매도</span><span class="ins__cell">순액</span>
        <span class="ins__who">최근 거래</span><span class="ins__date">최근일</span>
      </div>` + rows.map((it) => {
      const last = (it.recent || [])[0];
      const who = last
        ? `${esc(last.insider)} · ${last.code === 'P' ? '매수' : '매도'} ${sharesTxt(last.shares)}`
        : '공시만 있음';
      return `<div class="ins__row">
        <span class="ins__name">${esc(it.name)}${it.code && it.code !== it.name ? `<small>${esc(it.code)}</small>` : ''}</span>
        ${cell(it.buys, it.buy_shares, 'up')}
        ${cell(it.sells, it.sell_shares, 'down')}
        <span class="ins__cell ins__net ${cls(it.net_value)}">${moneyTxt(it.net_value)}</span>
        <span class="ins__who">${who}</span>
        <span class="ins__date">${md(it.last_date)}</span>
      </div>`;
    }).join('');
    if (meta) meta.textContent = `최근 ${k.window_days}일 · SEC Form 4`;
  }

  /* --------------------------------------------------- 52주 고점 대비 낙폭 */
  function renderDrawdown() {
    const d = state.data;
    const box = $('#drawdown');
    const meta = $('#dd-meta');
    if (!box) return;
    const k = d.drawdown;
    if (!k || !(k.rows || []).length) {
      box.innerHTML = '<p class="signals__empty">낙폭을 계산할 종가가 없습니다.</p>';
      if (meta) meta.textContent = '';
      return;
    }
    const rows = k.rows;
    const worst = Math.max(...rows.map((r) => Math.abs(r.dd_pct)), 10);
    box.innerHTML = `<div class="dd__row dd__row--head">
        <span class="dd__name">종목</span><span class="dd__track"></span>
        <span class="dd__val">고점 대비</span><span class="dd__rec">회복 시</span>
      </div>` + rows.map((r) => `<div class="dd__row">
        <span class="dd__name">${esc(r.name)}<small>${esc(r.group)}</small></span>
        <span class="dd__track"><i style="width:${(Math.abs(r.dd_pct) / worst * 100).toFixed(1)}%"></i></span>
        <span class="dd__val ${cls(r.dd_pct)}">${Number(r.dd_pct).toFixed(1)}%</span>
        <span class="dd__rec">+${Number(r.recover_pct).toFixed(0)}%</span>
      </div>`).join('');
    if (meta) meta.textContent = `${md(k.as_of)} 종가 · ${k.count}종목 중 상위 ${rows.length}`;
  }

  function renderBriefing() {
    const d = state.data;
    const lines = (d.market && d.market.briefing) || [];
    $('#briefing').innerHTML = lines.length
      ? lines.map((l, i) => `<li><b>${String(i + 1).padStart(2, '0')}</b><p>${esc(l)}</p></li>`).join('')
      : '<li><b>–</b><p>시황 데이터를 불러오지 못했습니다.</p></li>';
    $('#brief-time').textContent = dataDate() !== '–' ? md(dataDate()) + ' 종가 기준' : '';
  }

  function renderFlows() {
    const d = state.data;
    const items = d.money_flow || [];
    const wrap = $('#flows');
    if (!wrap) return;
    if (!items.length) {
      wrap.innerHTML = '<p class="signals__empty">자산 데이터를 불러오지 못했습니다.</p>';
      return;
    }
    wrap.innerHTML = items.map((a) => {
      const isY = a.key === 'us10y';
      const chg = isY ? (d.macro && d.macro.us10y ? d.macro.us10y.chg_5d : null) : a.chg_pct;
      const tone = isY
        ? (chg == null ? 'flat' : chg > 0 ? 'down' : 'up')
        : cls(a.chg_pct);
      const value = isY ? Number(a.last).toFixed(2) + '%' : fmt(a.last, a.digits == null ? 2 : a.digits);
      let delta = '';
      if (isY) {
        delta = chg == null ? '–' : `5일 ${signed(chg, 2)}%p`;
      } else if (a.chg_pct != null) {
        delta = pct(a.chg_pct);
      }
      const five = isY ? '' : (a.chg_5d_pct == null ? '' : `<span>5일 ${pct(a.chg_5d_pct, 1)}</span>`);
      return `<article class="flow">
        <div class="flow__top">
          <span class="flow__name">${esc(a.name)}</span>
          <span class="flow__cls">${esc(a.cls || '')}</span>
        </div>
        <p class="flow__price">${value}</p>
        <p class="flow__chg"><span class="${tone}">${delta}</span>${five}</p>
        ${sparkline(a.spark, tone)}
      </article>`;
    }).join('');
    $('#flows-meta').textContent = `${items.length}개 자산 · ${md(dataDate())} 종가`;
  }

  function renderNews() {
    const d = state.data;
    const news = d.news || [];
    const wrap = $('#news');
    if (!wrap) return;
    if (!news.length) {
      wrap.innerHTML = '<li class="news__empty">헤드라인을 불러오지 못했습니다.</li>';
      return;
    }
    wrap.innerHTML = news.map((n) => `<li><a href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">
      <time>${esc(newsTime(n.published))}</time>
      <span class="t">${esc(n.title)}</span>
      <span class="s">${esc(n.source || '')}</span>
    </a></li>`).join('');
    $('#news-meta').textContent = `구글 뉴스 · ${news.length}건`;
  }

  function renderHomeHead() {
    const d = state.data;
    const t = new Date(d.as_of);
    const date = t.toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
    $('#home-date').textContent = date;
    $('#home-basis').textContent = `${md(dataDate())} 종가 기준 · ${genStamp()} 갱신`;
    $('#home-note').textContent = '';
  }

  /* ==================================================================
     차트
     ================================================================== */
  const charts = {};

  function chartPalette() {
    const dark = theme() === 'dark';
    return {
      text: dark ? '#868B98' : '#787B86',
      grid: dark ? 'rgba(255,255,255,0.045)' : '#F0F3FA',
      border: dark ? '#2A2E39' : '#E0E3EB',
      cross: dark ? 'rgba(134,139,152,0.45)' : 'rgba(120,123,134,0.5)',
      crossBg: dark ? '#363A45' : '#131722',
      up: dark ? '#F04452' : '#F04452',
      down: dark ? '#4C8DFF' : '#2962FF',
      volUp: dark ? 'rgba(240,68,82,0.4)' : 'rgba(240,68,82,0.28)',
      volDown: dark ? 'rgba(76,141,255,0.4)' : 'rgba(41,98,255,0.28)',
      ma20: '#D9A441',
      ma60: dark ? '#6B7080' : '#A6AAB6',
      band: dark ? 'rgba(134,139,152,0.4)' : 'rgba(178,181,190,0.6)',
      rsi: dark ? '#7EA6FF' : '#2962FF',
      font: getComputedStyle(document.body).fontFamily,
    };
  }

  function chartBase(host, pal) {
    return {
      layout: {
        background: { type: 'solid', color: 'transparent' },
        textColor: pal.text,
        fontSize: 10,
        fontFamily: pal.font,
      },
      grid: { vertLines: { color: pal.grid }, horzLines: { color: pal.grid } },
      rightPriceScale: { borderColor: pal.border, scaleMargins: { top: 0.08, bottom: 0.24 } },
      timeScale: {
        borderColor: pal.border, rightOffset: 2, barSpacing: 5, fixLeftEdge: true,
        tickMarkFormatter: (time, type) => {
          let y = null, m = null, d = null;
          if (typeof time === 'string' && time.length >= 10) {
            const p = time.slice(0, 10).split('-').map(Number);
            y = p[0]; m = p[1]; d = p[2];
          } else if (time && typeof time === 'object' && time.month != null) {
            y = time.year; m = time.month; d = time.day;
          } else if (typeof time === 'number') {
            const dt = new Date(time * 1000);
            y = dt.getUTCFullYear(); m = dt.getUTCMonth() + 1; d = dt.getUTCDate();
          }
          if (m == null) return '';
          if (type === 0) return String(y);
          if (type === 1) return m + '월';
          return String(d);
        },
      },
      crosshair: {
        mode: LightweightCharts.CrosshairMode.Normal,
        vertLine: { color: pal.cross, width: 1, labelBackgroundColor: pal.crossBg },
        horzLine: { color: pal.cross, width: 1, labelBackgroundColor: pal.crossBg },
      },
      handleScale: { axisPressedMouseMove: false },
      width: host.clientWidth,
      height: host.clientHeight,
    };
  }

  function legendHtml(cd, dp) {
    const st = cd.stats || {};
    return [
      `<span><b>${esc(cd.name)}</b> ${esc(md(cd.data_date))} 종가</span>`,
      `<span><i style="background:#D9A441"></i>20일선 <b>${fmt(st.sma20, dp)}</b></span>`,
      `<span><i style="background:${theme() === 'dark' ? '#6B7080' : '#A6AAB6'}"></i>60일선 <b>${fmt(st.sma60, dp)}</b></span>`,
      `<span><i style="background:${theme() === 'dark' ? '#3A3F4B' : '#D5D8E0'}"></i>볼린저 <b>${fmt(st.bb_lower, dp)} – ${fmt(st.bb_upper, dp)}</b></span>`,
      `<span>RSI14 <b>${st.rsi14 == null ? '–' : st.rsi14}</b></span>`,
    ].join('');
  }

  function visibleBars(key) {
    const r = state.range[key] || '6m';
    return { '1m': 22, '3m': 66, '6m': 120 }[r] || 120;
  }

  function applyRange(key) {
    const c = charts[key];
    if (!c || !c.chart) return;
    const cd = state.data.charts[key === 'home' ? state.homeCode : state.chartCode];
    if (!cd) return;
    const len = cd.candle.length;
    const n = visibleBars(key);
    const from = Math.max(0, len - n);
    try { c.chart.timeScale().setVisibleLogicalRange({ from: from - 0.5, to: len - 0.5 }); } catch (e) { /* noop */ }
  }

  function drawChart(key, code, withRsi) {
    const d = state.data;
    if (!d || !d.charts || typeof LightweightCharts === 'undefined') return;
    const cd = d.charts[code];
    if (!cd) return;
    const host = $(key === 'home' ? '#main-chart' : '#semi-chart');
    const rsiHost = withRsi ? $('#semi-rsi') : null;
    const legendHost = $(key === 'home' ? '#main-legend' : '#semi-legend');
    if (!host || !host.clientWidth) return;

    if (charts[key]) {
      try { if (charts[key].ro) charts[key].ro.disconnect(); } catch (e) { /* noop */ }
      try { if (charts[key].chart) charts[key].chart.remove(); } catch (e) { /* noop */ }
      try { if (charts[key].rsi) charts[key].rsi.remove(); } catch (e) { /* noop */ }
      charts[key] = null;
      host.innerHTML = '';
      if (rsiHost) rsiHost.innerHTML = '';
    }

    const pal = chartPalette();
    const dp = dps(code);
    const chart = LightweightCharts.createChart(host, chartBase(host, pal));

    const candle = chart.addCandlestickSeries({
      upColor: pal.up, downColor: pal.down, wickUpColor: pal.up, wickDownColor: pal.down,
      borderVisible: false, priceLineVisible: true, lastValueVisible: true,
      priceLineColor: pal.cross, priceLineStyle: LightweightCharts.LineStyle.Dotted,
      priceFormat: { type: 'custom', formatter: (v) => fmt(v, dp), minMove: dp ? (dp === 1 ? 0.1 : 0.01) : 1 },
    });
    candle.setData(cd.candle);

    const line = (data, color, width, style) => {
      if (!data || !data.length) return null;
      const s = chart.addLineSeries({
        color, lineWidth: width || 1, priceLineVisible: false, lastValueVisible: false,
        crosshairMarkerVisible: false, lineStyle: style == null ? LightweightCharts.LineStyle.Solid : style,
      });
      s.setData(data);
      return s;
    };
    line(cd.sma20, pal.ma20, 1.6);
    line(cd.sma60, pal.ma60, 1.1);
    line(cd.bb_upper, pal.band, 1, LightweightCharts.LineStyle.Dashed);
    line(cd.bb_lower, pal.band, 1, LightweightCharts.LineStyle.Dashed);

    const vol = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', priceLineVisible: false, lastValueVisible: false });
    vol.setData((cd.volume || []).map((v, i) => {
      const c = cd.candle[i];
      return Object.assign({}, v, { color: c && c.close >= c.open ? pal.volUp : pal.volDown });
    }));
    vol.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

    try { chart.timeScale().fitContent(); } catch (e) { /* noop */ }
    const nBars = visibleBars(key);
    const fromBar = Math.max(0, cd.candle.length - nBars);
    try { chart.timeScale().setVisibleLogicalRange({ from: fromBar - 0.5, to: cd.candle.length - 0.5 }); } catch (e) { /* noop */ }

    let rsiChart = null;
    if (withRsi && rsiHost) {
      rsiChart = LightweightCharts.createChart(rsiHost, Object.assign({}, chartBase(rsiHost, pal), {
        width: rsiHost.clientWidth,
        height: rsiHost.clientHeight,
        rightPriceScale: { borderColor: pal.border, scaleMargins: { top: 0.16, bottom: 0.16 } },
        timeScale: { visible: false, borderColor: pal.border, rightOffset: 2, barSpacing: 5, fixLeftEdge: true },
        handleScroll: false,
        handleScale: false,
      }));
      const rs = rsiChart.addLineSeries({
        color: pal.rsi, lineWidth: 1.3, priceLineVisible: false, lastValueVisible: false,
        priceFormat: { type: 'custom', formatter: (v) => String(Math.round(v)), minMove: 0.1 },
      });
      rs.setData(cd.rsi || []);
      [30, 70].forEach((v) => rs.createPriceLine({
        price: v, color: pal.band, lineWidth: 1,
        lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: false, title: '',
      }));
      try { rsiChart.timeScale().setVisibleLogicalRange(chart.timeScale().getVisibleLogicalRange()); } catch (e) { /* noop */ }
      try {
        chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
          if (r) { try { rsiChart.timeScale().setVisibleLogicalRange(r); } catch (e) { /* noop */ } }
        });
      } catch (e) { /* noop */ }
    }

    const ro = new ResizeObserver(() => {
      try {
        chart.applyOptions({ width: host.clientWidth, height: host.clientHeight });
        if (rsiChart && rsiHost) rsiChart.applyOptions({ width: rsiHost.clientWidth, height: rsiHost.clientHeight });
      } catch (e) { /* noop */ }
    });
    if (host) ro.observe(host);

    charts[key] = { chart, rsi: rsiChart, ro, code };
    if (legendHost) legendHost.innerHTML = legendHtml(cd, dp);
  }

  function drawSemi() {
    if (!state.data) return;
    drawChart('semi', state.chartCode, true);
    renderChartChips();
    renderCompareChips();
    drawCompare();
  }

  const CHART_ORDER = ['005930', '000660', '069500', 'NDX', 'QQQ', 'SOX', 'NVDA', 'MU', 'TSM', 'AMD'];
  const CHART_LABEL = {
    '005930': '삼성전자', '000660': 'SK하이닉스', '069500': 'KODEX 200',
    NDX: '나스닥100', QQQ: 'QQQ', SOX: 'SOX', NVDA: 'NVIDIA',
    MU: '마이크론', TSM: 'TSMC', AMD: 'AMD',
  };

  function renderChartChips() {
    const d = state.data;
    if (!d || !d.charts) return;
    const codes = CHART_ORDER.filter((c) => d.charts[c]);
    if (!d.charts[state.chartCode]) state.chartCode = codes[0];
    if (codes.indexOf(state.chartCode) < 0) codes.unshift(state.chartCode);
    $('#chart-chips').innerHTML = codes.map((c) =>
      `<button type="button" class="chip ${state.chartCode === c ? 'is-on' : ''}" data-code="${c}">${esc(CHART_LABEL[c] || d.charts[c].name)}</button>`).join('');
    $$('#chart-chips .chip').forEach((b) => {
      b.addEventListener('click', () => {
        state.chartCode = b.dataset.code;
        renderChartChips();
        drawChart('semi', state.chartCode, true);
      });
    });
  }

  /* ==================================================================
     반도체 · 스크리너
     ================================================================== */
  function renderSectors() {
    const d = state.data;
    const rows = d.sectors || [];
    const wrap = $('#sectors');
    if (!wrap) return;
    if (!rows.length) {
      wrap.innerHTML = '<p class="signals__empty">섹터 데이터를 불러오지 못했습니다.</p>';
      return;
    }
    const maxAbs = Math.max.apply(null, rows.map((r) => Math.abs(r.avg_chg || 0)).concat([1]));
    wrap.innerHTML = rows.map((s) => {
      const tone = cls(s.avg_chg);
      const w = clamp(Math.abs(s.avg_chg || 0) / maxAbs, 0.02, 1) * 100;
      return `<div class="sector">
        <span class="sector__name">${esc(s.name)}</span>
        <div class="sector__track"><i class="${tone === 'up' ? 'tone-up' : tone === 'down' ? 'tone-down' : 'tone-flat'}" style="width:${w.toFixed(1)}%"></i></div>
        <span class="sector__value ${tone}">${pct(s.avg_chg)}</span>
        <span class="sector__meta"><span>${s.up}/${s.count} 상승</span><span class="sector__lead"> · ${esc(s.leader.name)} ${pct(s.leader.chg_pct, 1)}</span></span>
      </div>`;
    }).join('');
    const lead = rows.slice().sort((a, b) => b.avg_chg - a.avg_chg)[0];
    $('#sector-meta').textContent = lead ? `주도 ${lead.name} ${pct(lead.avg_chg)}` : '';
  }

  const SIGNALS = [
    { k: 'volume', label: '거래량 1.5배', tone: 'up' },
    { k: 'cross_up', label: '20일선 상향 돌파', tone: 'up', term: 'sma20' },
    { k: 'oversold', label: 'RSI 과매도', tone: 'down', term: 'rsi' },
    { k: 'overbought', label: 'RSI 과열', tone: 'up', term: 'rsi' },
    { k: 'cross_down', label: '20일선 하향 이탈', tone: 'down', term: 'sma20' },
  ];

  function renderSignals() {
    const d = state.data;
    const sc = d.screener || {};
    const total = SIGNALS.reduce((n, s) => n + ((sc[s.k] || []).length), 0);
    $('#signal-chips').innerHTML = SIGNALS.map((s) => {
      const n = (sc[s.k] || []).length;
      return `<span class="sigchip ${n ? '' : 'is-zero'}">${esc(s.label)} <b>${n}</b>${s.term ? term(s.term, s.label) : ''}</span>`;
    }).join('');
    $('#signal-meta').textContent = total ? `${total}건 · ${md(dataDate())} 종가` : `${md(dataDate())} 종가`;

    if (!total) {
      $('#signal-table').innerHTML = '<p class="signals__empty">오늘 조건에 맞는 종목이 없습니다. 조건은 RSI 35 이하 · 70 이상, 거래량 1.5배, 20일선 돌파·이탈입니다.</p>';
      return;
    }

    const map = new Map();
    SIGNALS.forEach((s) => {
      (sc[s.k] || []).forEach((it) => {
        const cur = map.get(it.short) || { it, hits: [] };
        cur.hits.push(s);
        map.set(it.short, cur);
      });
    });
    const rows = Array.from(map.values()).sort((a, b) => (b.it.chg_pct || 0) - (a.it.chg_pct || 0));

    $('#signal-table').innerHTML = `<table class="tbl tbl--signals">
      <thead><tr>
        <th>종목</th><th>시그널</th><th>현재가</th><th>등락률</th><th class="col-hide">RSI14${term('rsi', 'RSI14')}</th>
      </tr></thead>
      <tbody>${rows.map(({ it, hits }) => `<tr>
        <td><span class="nm">${esc(it.name)}</span><span class="cd">${esc(it.short)}</span></td>
        <td><span class="siglist">${hits.map((h) => `<span class="tag ${h.tone}">${esc(h.label)}</span>`).join('')}</span></td>
        <td>${fmt(it.last, /^\d{6}$/.test(it.short) ? 0 : 2)}</td>
        <td class="${cls(it.chg_pct)}">${pct(it.chg_pct)}</td>
        <td class="col-hide">${it.rsi14 == null ? '–' : it.rsi14}</td>
      </tr>`).join('')}</tbody>
    </table>`;
  }

  /* --------------------------------------------------------------- 종목 표 */
  const TABLE_COLS = {
    semi: [
      { key: 'name', label: '종목', type: 'name' },
      { key: 'last', label: '현재가', type: 'price' },
      { key: 'chg_pct', label: '등락률', type: 'pct' },
      { key: 'rsi14', label: 'RSI14', type: 'raw', term: 'rsi' },
      { key: 'gap20_pct', label: '20일선', type: 'pct', hide: true, term: 'sma20' },
      { key: 'vol_ratio', label: '거래량', type: 'vol', hide: true },
      { key: 'tags', label: '시그널', type: 'tags', hide: true },
    ],
    index: [
      { key: 'name', label: '종목', type: 'name' },
      { key: 'last', label: '현재가', type: 'price' },
      { key: 'chg_pct', label: '등락률', type: 'pct' },
      { key: 'rsi14', label: 'RSI14', type: 'raw', term: 'rsi' },
      { key: 'gap20_pct', label: '20일선', type: 'pct', hide: true, term: 'sma20' },
      { key: 'high_52w_gap_pct', label: '52주 고점', type: 'pct', hide: true, term: 'drawdown' },
    ],
  };

  function priceDp(it) {
    if (it.group === 'etf' && /^\d{6}$/.test(it.short)) return 0;
    if (/^\d{6}$/.test(it.short)) return 0;
    return 2;
  }

  function rowValue(col, it) {
    const dp = priceDp(it);
    switch (col.type) {
      case 'price': return fmt(it.last, dp);
      case 'pct': return `<span class="${cls(it[col.key])}">${pct(it[col.key])}</span>`;
      case 'raw': return it[col.key] == null ? '–' : it[col.key];
      case 'vol': return it.vol_ratio == null ? '–' : it.vol_ratio.toFixed(2) + '배';
      case 'tags': {
        const tags = it.tags || [];
        return tags.length
          ? `<span class="siglist">${tags.map((t) => `<span class="tag ${t.k === 'oversold' || t.k === 'cross_down' ? 'down' : 'up'}">${esc(t.label)}</span>`).join('')}</span>`
          : '<span class="none">–</span>';
      }
      default: return '';
    }
  }

  function renderGroupFilters() {
    const d = state.data;
    const list = d.semi || [];
    const box = $('#group-filters');
    if (!box) return;
    if (state.table !== 'semi') { box.innerHTML = ''; box.hidden = true; return; }
    box.hidden = false;
    const groups = ['all'].concat(Object.keys(GROUP));
    box.innerHTML = groups.map((g) => {
      const n = g === 'all' ? list.length : list.filter((x) => x.group === g).length;
      if (g !== 'all' && !n) return '';
      return `<button type="button" class="chip ${state.filter === g ? 'is-on' : ''}" data-filter="${g}">${g === 'all' ? '전체' : esc(GROUP[g])}<small>${n}</small></button>`;
    }).join('');
    $$('#group-filters .chip').forEach((b) => {
      b.addEventListener('click', () => { state.filter = b.dataset.filter; renderTable(); });
    });
  }

  function renderTable() {
    const d = state.data;
    const view = state.table;
    const cols = TABLE_COLS[view];
    const sort = state.sort[view];
    let rows;
    if (view === 'semi') {
      rows = (d.semi || []).slice();
      if (state.filter !== 'all') rows = rows.filter((x) => x.group === state.filter);
    } else {
      rows = (d.indices_list || []).slice();
    }
    rows.sort((a, b) => {
      const x = a[sort.key], y = b[sort.key];
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x - y) * sort.dir;
    });

    renderGroupFilters();
    $$('#table-views button').forEach((b) => b.classList.toggle('is-on', b.dataset.view === view));

    const head = cols.map((c) => {
      if (c.type === 'name') return `<th>${esc(c.label)}</th>`;
      if (c.type === 'tags') return `<th class="${c.hide ? 'col-hide' : ''}">${esc(c.label)}</th>`;
      const on = sort.key === c.key;
      const ar = on ? `<span class="ar">${sort.dir < 0 ? '▼' : '▲'}</span>` : '';
      return `<th class="${(on ? 'is-sorted ' : '') + (c.hide ? 'col-hide' : '')}" data-key="${c.key}">${esc(c.label)}${c.term ? term(c.term, c.label) : ''}${ar}</th>`;
    }).join('');

    const body = rows.map((it) => {
      const dp = priceDp(it);
      const on = state.watch.indexOf(it.short) >= 0;
      const sub = view === 'semi'
        ? `20일선 ${pct(it.gap20_pct, 1)} · 거래량 ${it.vol_ratio == null ? '–' : it.vol_ratio.toFixed(2) + '배'}`
        : `20일선 ${pct(it.gap20_pct, 1)} · 52주 ${pct(it.high_52w_gap_pct, 1)}`;
      return `<tr>
        <td><button type="button" class="star ${on ? 'is-on' : ''}" data-star="${esc(it.short)}"
            aria-pressed="${on}" aria-label="${esc(it.name)} ${on ? '관심종목 해제' : '관심종목 추가'}" title="${on ? '관심종목 해제' : '관심종목 추가'}">${starSvg(on)}</button><span class="nm">${esc(it.name)}</span><span class="cd">${esc(it.short)}</span><span class="sub">${esc(sub)}</span></td>
        ${cols.slice(1).map((c) => `<td class="${c.hide ? 'col-hide' : ''}">${rowValue(c, it)}</td>`).join('')}
      </tr>`;
    }).join('');

    $('#stock-table').innerHTML = `<table class="tbl">
      <thead><tr>${head}</tr></thead>
      <tbody>${body || `<tr><td colspan="${cols.length}" class="none">표시할 종목이 없습니다.</td></tr>`}</tbody>
    </table>`;

    $$('#stock-table th[data-key]').forEach((th) => {
      th.addEventListener('click', () => {
        const k = th.dataset.key;
        if (sort.key === k) sort.dir *= -1;
        else { sort.key = k; sort.dir = -1; }
        renderTable();
      });
    });

    $('#table-meta').textContent = `${rows.length}종목 · ${md(dataDate())} 종가`;

    $$('#stock-table [data-star]').forEach((b) => {
      b.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        toggleWatch(b.dataset.star);
      });
    });
    const hint = $('#stock-hint');
    if (hint) hint.hidden = state.watch.length > 0;
  }

  function renderSemiHead() {
    const d = state.data;
    $('#semi-basis').textContent = `반도체 ${(d.semi || []).length}종목 · 지수·ETF ${(d.indices_list || []).length}종`;
    const t = d.market && d.market.temp;
    $('#semi-temp').textContent = t ? `시장 온도 ${t.score > 0 ? '+' : ''}${t.score} · ${t.verdict}` : '';
  }

  /* ------------------------------------------------------- 실적 D-Day */
  function ddayOf(iso) {
    if (!iso) return null;
    const t = new Date(iso + 'T00:00:00');
    if (Number.isNaN(t.getTime())) return null;
    const n = new Date();
    const today = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    return Math.round((t - today) / 86400000);
  }

  function renderEarnings() {
    const d = state.data;
    const wrap = $('#earnings');
    const meta = $('#earn-meta');
    if (!wrap) return;
    const list = (d.earnings || []).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    if (!list.length) {
      wrap.innerHTML = '<p class="signals__empty">실적 일정을 불러오지 못했습니다.</p>';
      if (meta) meta.textContent = '';
      return;
    }
    wrap.innerHTML = list.map((e) => {
      const dd = ddayOf(e.date);
      const badge = dd == null ? '미정' : dd === 0 ? 'D-DAY' : dd > 0 ? 'D-' + dd : 'D+' + (-dd);
      const sur = e.last_surprise;
      return `<article class="earn__item">
        <div class="earn__top">
          <span class="earn__name">${esc(e.name)}</span>
          <span class="earn__dday ${dd != null && dd <= 7 ? 'is-soon' : ''}">${badge}</span>
        </div>
        <p class="earn__date">${md(e.date)}<span class="sep"></span>${esc(e.code)}</p>
        <p class="earn__sur"><span>직전 서프라이즈${term('surprise', '실적 서프라이즈')}</span><b class="${cls(sur)}">${sur == null ? '–' : pct(sur)}</b></p>
      </article>`;
    }).join('');
    const near = list[0];
    if (meta) meta.textContent = near ? `다음 ${md(near.date)} ${near.name} · Yahoo Finance` : 'Yahoo Finance';
  }

  /* ------------------------------------------------ 국내 수급 (5거래일) */
  function flowValue(v, unit) {
    if (v == null || Number.isNaN(Number(v))) return '–';
    if (unit === '억원') return (v > 0 ? '+' : '') + fmt(v, 0) + '억';
    const man = v / 10000;
    const txt = Math.abs(man) >= 100 ? fmt(Math.round(man), 0) : man.toFixed(1);
    return (v > 0 ? '+' : '') + txt + '만';
  }

  function streakText(st, who) {
    if (!st) return `<span class="kf__st flat">${who} –</span>`;
    if (!st.n) return `<span class="kf__st flat">${who} 보합</span>`;
    return `<span class="kf__st ${st.dir === 'buy' ? 'up' : 'down'}">${who} ${st.n}일 ${st.dir === 'buy' ? '매수' : '매도'}</span>`;
  }

  function flowStrip(days, key, unit) {
    const cells = days.slice().reverse().map((x) =>
      `<i class="${cls(x[key])}" title="${esc(x.date)} ${flowValue(x[key], unit)}"></i>`).join('');
    return `<span class="kf__strip">${cells}</span>`;
  }

  function renderKrFlows() {
    const d = state.data;
    const wrap = $('#kr-flows');
    const meta = $('#krflow-meta');
    if (!wrap) return;
    const k = d.kr_flows;
    if (!k || (!k.market && !(k.stocks || []).length)) {
      wrap.innerHTML = '<p class="signals__empty">국내 수급을 불러오지 못했습니다. (외부 소스 응답 없음)</p>';
      if (meta) meta.textContent = '';
      return;
    }
    const map = itemIndex();
    const rows = (k.market ? [k.market] : []).concat(k.stocks || []);
    const item = (r) => {
      const q = map.get(r.code);
      const chg = q ? q.chg_pct : null;
      return `<div class="kf">
      <span class="kf__name">${esc(r.name)}<small>${esc(r.unit)}</small></span>
      <span class="kf__chg ${cls(chg)}">${pct(chg)}</span>
      <span class="kf__val kf__val--f ${cls(r.foreign_sum)}">${flowValue(r.foreign_sum, r.unit)}</span>
      <span class="kf__val kf__val--i ${cls(r.inst_sum)}">${flowValue(r.inst_sum, r.unit)}</span>
      <span class="kf__trend">${flowStrip(r.days || [], 'foreign', r.unit)}${flowStrip(r.days || [], 'inst', r.unit)}</span>
      <span class="kf__streaks">${streakText(r.foreign_streak, '외')}${streakText(r.inst_streak, '기')}</span>
    </div>`;
    };
    wrap.innerHTML = `<div class="kf kf--head">
      <span class="kf__name">종목</span><span class="kf__chg">등락</span><span class="kf__val--f">외국인 5일${term('krflow', '외국인 5일 수급')}</span>
      <span class="kf__val--i">기관 5일${term('krflow', '기관 5일 수급')}</span><span class="kf__trend">5일 흐름</span><span class="kf__streaks">연속</span>
    </div>${rows.map(item).join('')}`;
    if (meta) meta.textContent = `${k.as_of ? md(k.as_of) + ' 기준' : ''} · 네이버 금융`;
  }

  /* ------------------------------------------------ 상대강도 비교 차트 */
  const CMP_ORDER = ['000660', '005930', 'NVDA', 'SOX', 'MU', 'TSM', 'AMD', 'QQQ', 'NDX', '069500', 'KOSPI'];
  const CMP_LABEL = {
    '000660': 'SK하이닉스', '005930': '삼성전자', NVDA: 'NVIDIA', SOX: 'SOX', MU: '마이크론',
    TSM: 'TSMC', AMD: 'AMD', QQQ: 'QQQ', NDX: '나스닥100', '069500': 'KODEX 200', KOSPI: '코스피',
  };
  const CMP_COLORS = {
    light: ['#2962FF', '#F04452', '#D9A441', '#0FA47F'],
    dark: ['#4C8DFF', '#F04452', '#D9A441', '#2BB596'],
  };
  const cmpState = {};

  function cmpSeries(code, n) {
    const d = state.data;
    const cd = d.charts && d.charts[code];
    if (!cd || !cd.candle || cd.candle.length < 2) return null;
    const bars = cd.candle.slice(-n);
    if (bars.length < 2) return null;
    const base = bars[0].close;
    if (!base) return null;
    const last = bars[bars.length - 1].close;
    return {
      name: cd.name,
      points: bars.map((b) => ({ time: b.time, value: Math.round((b.close / base - 1) * 10000) / 100 })),
      ret: (last / base - 1) * 100,
    };
  }

  function renderCompareChips() {
    const d = state.data;
    const box = $('#cmp-chips');
    if (!box || !d || !d.charts) return;
    const codes = CMP_ORDER.filter((c) => d.charts[c]);
    box.innerHTML = codes.map((c) => {
      const idx = state.cmp.codes.indexOf(c);
      return `<button type="button" class="chip ${idx >= 0 ? 'is-on' : ''}" data-ccode="${c}" aria-pressed="${idx >= 0}">${esc(CMP_LABEL[c] || c)}${idx >= 0 ? `<small>${idx + 1}</small>` : ''}</button>`;
    }).join('');
    $$('#cmp-chips .chip').forEach((b) => {
      b.addEventListener('click', () => {
        const code = b.dataset.ccode;
        const i = state.cmp.codes.indexOf(code);
        if (i >= 0) state.cmp.codes.splice(i, 1);
        else if (state.cmp.codes.length >= 4) { flashCmp('최대 4종목까지 겹쳐 볼 수 있습니다. 하나를 끄고 누르세요.'); return; }
        else state.cmp.codes.push(code);
        renderCompareChips();
        drawCompare();
      });
    });
  }

  let cmpFlash = null;
  function flashCmp(msg) {
    const meta = $('#cmp-meta');
    if (!meta) return;
    meta.textContent = msg;
    clearTimeout(cmpFlash);
    cmpFlash = setTimeout(() => { cmpMeta(); }, 2600);
  }

  const CMP_RANGE_LABEL = { '1m': '1개월', '3m': '3개월', '6m': '6개월' };
  function cmpMeta() {
    const meta = $('#cmp-meta');
    if (meta) meta.textContent = `최대 4종목 · ${CMP_RANGE_LABEL[state.cmp.range] || '3개월'}`;
  }

  function drawCompare() {
    const host = $('#cmp-chart');
    if (!host || !state.data) return;
    if (cmpState.el) {
      try { if (cmpState.el.ro) cmpState.el.ro.disconnect(); } catch (e) { /* noop */ }
      try { if (cmpState.el.chart) cmpState.el.chart.remove(); } catch (e) { /* noop */ }
      cmpState.el = null;
      host.innerHTML = '';
    }
    cmpMeta();
    const legendBox = $('#cmp-legend');
    if (!host.clientWidth || typeof LightweightCharts === 'undefined') return;
    const pal = chartPalette();
    const colors = CMP_COLORS[theme()] || CMP_COLORS.light;
    const n = { '1m': 22, '3m': 66, '6m': 120 }[state.cmp.range] || 66;
    const items = state.cmp.codes.map((code, i) => {
      const s = cmpSeries(code, n);
      return s ? Object.assign({ code, color: colors[i % colors.length] }, s) : null;
    }).filter(Boolean);
    if (!items.length) {
      host.innerHTML = '<p class="cmp__empty">비교할 종목을 하나 이상 선택하세요.</p>';
      if (legendBox) legendBox.innerHTML = '';
      return;
    }
    const chart = LightweightCharts.createChart(host, Object.assign({}, chartBase(host, pal), {
      rightPriceScale: { borderColor: pal.border, scaleMargins: { top: 0.12, bottom: 0.12 } },
    }));
    items.forEach((it, idx) => {
      const s = chart.addLineSeries({
        color: it.color, lineWidth: 1.8, priceLineVisible: false, lastValueVisible: false,
        crosshairMarkerRadius: 3,
        priceFormat: { type: 'custom', formatter: (v) => (v > 0 ? '+' : '') + Number(v).toFixed(1) + '%', minMove: 0.1 },
      });
      s.setData(it.points);
      if (idx === 0) {
        s.createPriceLine({
          price: 0, color: pal.band, lineWidth: 1,
          lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: false, title: '',
        });
      }
    });
    try { chart.timeScale().fitContent(); } catch (e) { /* noop */ }
    const ro = new ResizeObserver(() => {
      try { chart.applyOptions({ width: host.clientWidth, height: host.clientHeight }); } catch (e) { /* noop */ }
    });
    ro.observe(host);
    cmpState.el = { chart, ro };
    if (legendBox) {
      legendBox.innerHTML = items.map((it) =>
        `<span><i style="background:${it.color}"></i>${esc(CMP_LABEL[it.code] || it.name)} <b class="${cls(it.ret)}">${pct(it.ret)}</b></span>`).join('');
    }
  }

  /* ==================================================================
     TradingView 위젯
     ================================================================== */
  function widgetUrl(kind) {
    const common = { locale: 'kr', colorTheme: theme(), isTransparent: true, width: '100%', height: '100%' };
    if (kind === 'calendar') {
      const cfg = Object.assign({}, common, {
        importanceFilter: '0,1', utcfOffset: 540, countryFilter: 'us,kr,jp,cn,eu',
      });
      return 'https://www.tradingview-widget.com/embed-widget/events/#' + encodeURIComponent(JSON.stringify(cfg));
    }
    const cfg = Object.assign({}, common, {
      dataSource: 'SPX500', grouping: 'sector', blockSize: 'market_cap_basic', blockColor: 'change',
      showSymbolLogo: true, hasTopToolbar: false,
    });
    return 'https://www.tradingview-widget.com/embed-widget/stock-heatmap/#' + encodeURIComponent(JSON.stringify(cfg));
  }

  const WIDGET_LABEL = { calendar: '경제 캘린더', heatmap: 'S&P 500 섹터 히트맵' };

  function fitCalendar(box) {
    if (!box || box.dataset.tv !== 'calendar') return;
    const f = box.querySelector('iframe');
    if (!f) return;
    const W = box.clientWidth;
    const BW = 430;
    const BH = 426;
    if (W > 0 && W < BW) {
      const s = W / BW;
      f.style.width = BW + 'px';
      f.style.height = BH + 'px';
      f.style.transform = 'scale(' + s.toFixed(4) + ')';
      f.style.transformOrigin = 'top left';
      box.style.height = Math.round(BH * s) + 'px';
    } else {
      f.style.width = '';
      f.style.height = '';
      f.style.transform = '';
      f.style.transformOrigin = '';
      box.style.height = '';
    }
  }

  function mountBox(box) {
    if (!box || box.dataset.mounted === '1') return;
    const kind = box.dataset.tv;
    if (!box.dataset.ph) {
      const ph = box.querySelector('.tv__ph');
      box.dataset.ph = ph ? ph.textContent : '';
    }
    const f = document.createElement('iframe');
    f.title = WIDGET_LABEL[kind] || 'TradingView';
    f.setAttribute('frameborder', '0');
    f.setAttribute('scrolling', 'no');
    f.setAttribute('allowtransparency', 'true');
    f.addEventListener('load', () => { box.classList.add('is-loaded'); });
    f.src = widgetUrl(kind);
    box.appendChild(f);
    box.dataset.mounted = '1';
    fitCalendar(box);
  }

  function resetWidgets() {
    $$('[data-tv]').forEach((box) => {
      const ph = box.dataset.ph || '';
      box.innerHTML = '';
      box.classList.remove('is-loaded');
      if (ph) box.insertAdjacentHTML('beforeend', `<p class="tv__ph">${ph}</p>`);
      box.dataset.mounted = '0';
      box.dataset.observed = '0';
    });
  }

  let observer = null;

  function mountWidgets() {
    $$('[data-tv]').forEach((box) => {
      if (box.dataset.mounted === '1') return;
      if (!box.offsetParent) return; // 숨은 탭은 건너뛴다
      if (!observer || box.dataset.observed === '1') {
        if (!observer) mountBox(box);
        return;
      }
      box.dataset.observed = '1';
      observer.observe(box);
    });
  }

  /* ==================================================================
     계산기
     ================================================================== */
  const num = (sel) => {
    const el = $(sel);
    if (!el) return 0;
    const v = parseFloat(String(el.value).replace(/,/g, ''));
    return Number.isFinite(v) ? v : 0;
  };

  function renderAvg() {
    const q1 = Math.max(0, num('#avg-q1'));
    const p1 = Math.max(0, num('#avg-p1'));
    const p2 = Math.max(0, num('#avg-p2'));
    const q2 = Math.max(0, num('#avg-q2'));
    const totalQ = q1 + q2;
    const cost1 = p1 * q1;
    const cost2 = p2 * q2;
    const totalCost = cost1 + cost2;
    const avg = totalQ > 0 ? totalCost / totalQ : 0;

    $('#avg-out-avg').textContent = totalQ > 0 ? fmt(avg, 0) + '원' : '–';
    const delta = p1 > 0 && totalQ > 0 ? (avg / p1 - 1) * 100 : null;
    const sub = $('#avg-out-delta');
    sub.textContent = delta == null ? '' : `기존 평단 ${fmt(p1, 0)}원 대비 ${pct(delta)}`;
    sub.className = 'result__sub ' + (delta == null ? '' : delta < 0 ? 'down' : 'up');
    $('#avg-out-rows').innerHTML = `
      <div><dt>총 보유 수량</dt><dd>${fmt(totalQ, 0)}주</dd></div>
      <div><dt>총 매입금액</dt><dd>${fmt(totalCost, 0)}원</dd></div>
      <div><dt>추가 매수금</dt><dd>${fmt(cost2, 0)}원</dd></div>
      <div><dt>평단 변동</dt><dd class="${delta == null ? '' : delta < 0 ? 'down' : 'up'}">${delta == null ? '–' : fmt(avg - p1, 0) + '원 (' + pct(delta) + ')'}</dd></div>`;
  }

  function renderSplit() {
    const budget = Math.max(0, num('#sp-budget'));
    const price = Math.max(0, num('#sp-price'));
    const drop = Math.max(0, num('#sp-drop')) / 100;
    let w = [num('#sp-w1'), num('#sp-w2'), num('#sp-w3')].map((x) => Math.max(0, x));
    const wSum = w.reduce((a, b) => a + b, 0);
    if (wSum <= 0) w = [33.4, 33.3, 33.3];
    const weights = wSum > 0 ? w.map((x) => x / wSum) : w;

    let totalQty = 0;
    let totalCost = 0;
    const rows = weights.map((wt, i) => {
      const p = price * Math.pow(1 - drop, i);
      const amount = budget * wt;
      const qty = p > 0 ? amount / p : 0;
      totalQty += qty;
      totalCost += amount;
      return { step: i + 1, p, amount, qty };
    });
    const avg = totalQty > 0 ? totalCost / totalQty : 0;
    const avgVsNow = price > 0 && avg > 0 ? (avg / price - 1) * 100 : null;

    $('#sp-out-avg').textContent = avg > 0 ? fmt(avg, 0) + '원' : '–';
    const sub = $('#sp-out-sub');
    sub.textContent = avgVsNow == null ? '' : `현재가 ${fmt(price, 0)}원 대비 ${pct(avgVsNow)}`;
    sub.className = 'result__sub ' + (avgVsNow == null ? '' : avgVsNow < 0 ? 'down' : 'up');
    $('#sp-out-table').innerHTML = `<table>
      <thead><tr><th>회차</th><th>매수 단가</th><th>금액</th><th>수량</th></tr></thead>
      <tbody>
        ${rows.map((r) => `<tr><td>${r.step}차</td><td>${fmt(r.p, 0)}</td><td>${fmt(r.amount, 0)}</td><td>${fmt(Math.floor(r.qty), 0)}</td></tr>`).join('')}
        <tr><td>합계</td><td>${fmt(avg, 0)}</td><td>${fmt(totalCost, 0)}</td><td>${fmt(Math.floor(totalQty), 0)}</td></tr>
      </tbody></table>`;
  }

  function renderPnl() {
    const buy = Math.max(0, num('#pn-buy'));
    const qty = Math.max(0, num('#pn-qty'));
    const target = num('#pn-target');
    const fee = Math.max(0, num('#pn-fee')) / 100;
    const tax = Math.max(0, num('#pn-tax')) / 100;
    const fxOn = $('#pn-fx-on').checked;
    const fxBuy = fxOn ? Math.max(0.0001, num('#pn-fx-buy')) : 1;
    const fxSell = fxOn ? Math.max(0.0001, num('#pn-fx-sell')) : 1;

    const principal = buy * qty * fxBuy;
    const targetPrice = buy * (1 + target / 100);
    const sellKrw = targetPrice * qty * fxSell;
    const feeBuy = principal * fee;
    const feeSell = sellKrw * fee;
    const taxAmt = sellKrw * tax;
    const pnl = sellKrw - feeSell - taxAmt - principal - feeBuy;
    const base = principal + feeBuy;
    const rate = base > 0 ? (pnl / base) * 100 : 0;
    const be = (fxBuy * (1 + fee)) / (fxSell * (1 - fee - tax)) - 1;

    const out = $('#pn-out-pnl');
    out.textContent = (pnl > 0 ? '+' : '') + fmt(Math.round(pnl), 0) + '원';
    out.className = 'result__value ' + cls(pnl);
    const sub = $('#pn-out-rate');
    sub.textContent = base > 0 ? `순수익률 ${pct(rate)} · 원금 ${fmt(Math.round(base), 0)}원` : '';
    sub.className = 'result__sub ' + cls(rate);
    $('#pn-out-rows').innerHTML = `
      <div><dt>목표가</dt><dd>${fmt(targetPrice, 0)}</dd></div>
      <div><dt>매도 금액</dt><dd>${fmt(Math.round(sellKrw), 0)}원</dd></div>
      <div><dt>수수료 합계</dt><dd>${fmt(Math.round(feeBuy + feeSell), 0)}원</dd></div>
      <div><dt>세금</dt><dd>${fmt(Math.round(taxAmt), 0)}원</dd></div>
      <div><dt>손익분기 상승률</dt><dd>${pct(be * 100)}</dd></div>`;
  }

  function bindCalcs() {
    ['#avg-q1', '#avg-p1', '#avg-p2', '#avg-q2'].forEach((s) => { const el = $(s); if (el) el.oninput = renderAvg; });
    ['#sp-budget', '#sp-price', '#sp-drop', '#sp-w1', '#sp-w2', '#sp-w3'].forEach((s) => { const el = $(s); if (el) el.oninput = renderSplit; });
    ['#pn-buy', '#pn-qty', '#pn-target', '#pn-fee', '#pn-tax', '#pn-fx-buy', '#pn-fx-sell'].forEach((s) => { const el = $(s); if (el) el.oninput = renderPnl; });
    const fx = $('#pn-fx-on');
    if (fx) {
      fx.onchange = () => {
        $('#pn-fx-buy-wrap').hidden = !fx.checked;
        $('#pn-fx-sell-wrap').hidden = !fx.checked;
        renderPnl();
      };
    }
    renderAvg();
    renderSplit();
    renderPnl();
  }

  /* ==================================================================
     렌더 · 로드
     ================================================================== */
  function renderAll() {
    renderHomeHead();
    renderTape();
    renderPulse();
    renderLiquidity();
    renderBriefing();
    renderFlows();
    renderNews();
    renderSemiHead();
    renderEarnings();
    renderMemorySpot();
    renderInsiders();
    renderKrFlows();
    renderSectors();
    renderDrawdown();
    renderSignals();
    renderTable();
    renderChartChips();
    renderCompareChips();
    renderPinbar();
    statusUi();
    if (state.tab === 'semi') drawSemi();
    else drawHome();
  }

  async function load() {
    try {
      const res = await fetch('data/market.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      if (!json || (!json.indices && !json.money_flow)) throw new Error('데이터 형식 불일치');
      state.data = json;
      window.MARKET_DATA = json;
      notice('');
      renderAll();
      mountWidgets();
    } catch (e) {
      notice('시장 데이터를 불러오지 못했습니다. 잠시 후 새로고침하세요.');
      statusUi();
    }
  }

  function init() {
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting) {
            observer.unobserve(en.target);
            mountBox(en.target);
          }
        });
      }, { rootMargin: '500px 0px', threshold: 0.01 });
    }

    $$('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
    $$('[data-go]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); setTab(a.dataset.go); }));
    const toggle = $('#theme-toggle');
    if (toggle) toggle.addEventListener('click', () => setTheme(theme() === 'dark' ? 'light' : 'dark'));

    $$('#ranges button').forEach((b) => {
      b.addEventListener('click', () => {
        state.range.home = b.dataset.range;
        $$('#ranges button').forEach((x) => x.classList.toggle('is-on', x === b));
        applyRange('home');
      });
    });

    $$('#table-views button').forEach((b) => {
      b.addEventListener('click', () => {
        state.table = b.dataset.view;
        renderTable();
      });
    });

    $$('#cmp-ranges button').forEach((b) => {
      b.addEventListener('click', () => {
        state.cmp.range = b.dataset.crange;
        $$('#cmp-ranges button').forEach((x) => x.classList.toggle('is-on', x === b));
        drawCompare();
      });
    });

    bindCalcs();

    const hash = (location.hash || '').replace('#', '');
    const valid = ['home', 'semi', 'calc'];
    setTab(valid.indexOf(hash) >= 0 ? hash : 'home', false);

    let rt = null;
    window.addEventListener('resize', () => {
      if (!state.data) return;
      clearTimeout(rt);
      rt = setTimeout(() => {
        if (state.tab === 'home' && charts.home) {
          const w = $('#main-chart');
          if (w) { try { charts.home.chart.applyOptions({ width: w.clientWidth, height: w.clientHeight }); } catch (e) { /* noop */ } }
        }
        if (state.tab === 'semi' && charts.semi) {
          const w = $('#semi-chart');
          if (w) { try { charts.semi.chart.applyOptions({ width: w.clientWidth, height: w.clientHeight }); } catch (e) { /* noop */ } }
        }
        const cal = document.querySelector('.tv--cal');
        if (cal) fitCalendar(cal);
      }, 160);
    });

    load();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
