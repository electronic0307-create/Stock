/* ==========================================================================
   시장 관제탑 — app.js
   data/market.json 하나를 읽어 화면 전체를 그린다.
   계좌·보유 종목·개인 기록 같은 개인 데이터는 다루지 않는다(저장도 하지 않는다).
   ========================================================================== */
(function () {
  'use strict';

  /* ---------------------------------------------------------------- 유틸 */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  const NF = {};
  function fmt(v, d = 0) {
    if (v == null || Number.isNaN(Number(v))) return '–';
    const k = 'd' + d;
    if (!NF[k]) NF[k] = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
    return NF[k].format(Number(v));
  }
  function pct(v, d = 2) {
    if (v == null || Number.isNaN(Number(v))) return '–';
    return (v > 0 ? '+' : '') + Number(v).toFixed(d) + '%';
  }
  function cls(v) {
    if (v == null || Number.isNaN(Number(v)) || Number(v) === 0) return 'flat';
    return Number(v) > 0 ? 'up' : 'down';
  }
  function arrow(v) { return v > 0 ? '▲' : v < 0 ? '▼' : '–'; }
  function digits(it) {
    const m = (it && it.market) || '';
    return (m === 'KOSPI' || m === 'KOSDAQ') ? 0 : 2;
  }
  const GROUP = {
    memory: '메모리', foundry: '파운드리', equipment: '장비', packaging: '패키징',
    test: '테스트', accelerator: 'AI가속기', index: '지수', etf: 'ETF',
  };
  const FNG_KR = {
    'extreme fear': '극단적 공포', fear: '공포', neutral: '중립', greed: '탐욕',
    'extreme greed': '극단적 탐욕', 'Extreme Fear': '극단적 공포', 'Extreme Greed': '극단적 탐욕',
    Fear: '공포', Neutral: '중립', Greed: '탐욕',
  };
  const fngKr = (r) => FNG_KR[r] || r || '';

  /* --------------------------------------------------------------- 상태 */
  const state = {
    data: null,
    offline: false,
    sort: { semi: { key: 'chg_pct', dir: -1 }, index: { key: 'chg_pct', dir: -1 } },
    filter: 'all',
    chartCode: null,
    usSym: 'QQQ',
  };

  /* ------------------------------------------------------------- 탭 이동 */
  function setTab(name) {
    const tab = $(`#tab-${name}`);
    if (!tab) return;
    $$('.tab').forEach((b) => {
      const on = b.dataset.tab === name;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $$('.panel-tab').forEach((s) => { s.hidden = s.id !== 'tab-' + name; });
    if (window.history && history.replaceState) history.replaceState(null, '', '#' + name);
    mountWidgetsIn(tab);
    if (name === 'semi') requestAnimationFrame(() => drawChart(state.chartCode));
  }

  /* --------------------------------------------------------- TradingView */
  function tvUrl(base, cfg) {
    return base + '#' + encodeURIComponent(JSON.stringify(Object.assign({ locale: 'kr' }, cfg)));
  }
  const TV = {
    calendar: () => tvUrl('https://www.tradingview-widget.com/embed-widget/events/', {
      colorTheme: 'dark', isTransparent: true, width: '100%', height: '100%',
      importanceFilter: '0,1', utcOffset: 540, countryFilter: 'us,kr,jp,cn,eu',
    }),
    tape: () => tvUrl('https://www.tradingview-widget.com/embed-widget/ticker-tape/', {
      symbols: [{ proName: 'QQQ' }, { proName: 'SOXX' }, { proName: 'NVDA' },
        { proName: 'FX_IDC:USDKRW' }, { proName: 'TSM' }],
      colorTheme: 'dark', isTransparent: true, displayMode: 'regular',
    }),
    // 주의: exchanges 옵션을 넣으면 "기준과 일치하는 데이터가 없습니다"가 뜬다(실측).
    heatmap: () => tvUrl('https://www.tradingview-widget.com/embed-widget/stock-heatmap/', {
      dataSource: 'SPX500', grouping: 'sector',
      blockSize: 'market_cap_basic', blockColor: 'change',
      colorTheme: 'dark', isTransparent: true, showSymbolLogo: true, hasTopToolbar: false,
    }),
    uschart: (sym) => 'https://www.tradingview.com/widgetembed/?symbol=' + encodeURIComponent(sym) +
      '&interval=D&theme=dark&locale=kr&hide_side_toolbar=1&withdateranges=1&hideideas=1&allow_symbol_change=0',
  };

  function mountFrame(box, url, title) {
    if (!box) return;
    const old = box.querySelector('iframe');
    if (old && old.dataset.src === url) return;
    const f = document.createElement('iframe');
    f.dataset.src = url;
    f.title = title;
    f.addEventListener('load', () => { box.classList.add('is-loaded'); });
    f.setAttribute('frameborder', '0');
    f.setAttribute('scrolling', 'no');
    f.setAttribute('allowtransparency', 'true');
    f.src = url;
    if (old) old.replaceWith(f); else box.appendChild(f);
  }

  let tvObserver = null;

  function mountBox(box) {
    if (!box || box.dataset.mounted === '1') return;
    const kind = box.dataset.tv;
    if (kind === 'calendar') mountFrame(box, TV.calendar(), '경제 캘린더');
    if (kind === 'tape') mountFrame(box, TV.tape(), '미국 티커 테이프');
    if (kind === 'heatmap') mountFrame(box, TV.heatmap(), 'S&P500 섹터 히트맵');
    if (kind === 'uschart') mountFrame(box, TV.uschart(state.usSym), '미국 차트');
    box.dataset.mounted = '1';
  }

  // 화면에 가까워질 때만 위젯을 붙인다(초기 로딩·요청 수를 줄인다).
  function mountWidgetsIn(root) {
    if (!root) return;
    $$('[data-tv]', root).forEach((box) => {
      if (box.dataset.mounted === '1' || box.dataset.observed === '1') return;
      box.dataset.observed = '1';
      if (!tvObserver) { mountBox(box); return; }
      tvObserver.observe(box);
    });
  }

  function idx(key) {
    return state.data && state.data.indices ? state.data.indices[key] : null;
  }

  /* --------------------------------------------------------- 시장 온도 */
  // 다섯 지표를 각각 위험선호(+1) / 중립(0) / 위험회피(-1)로 채점해 합산한다.
  function computeTemp() {
    const d = state.data;
    const rows = [];
    if (!d) return { rows, score: 0, verdict: '–', state: 'hold', summary: '' };

    const fng = d.fng_cnn;
    if (fng) {
      const s = fng.score;
      const tone = s > 55 ? 1 : s < 45 ? -1 : 0;
      rows.push({
        tone,
        label: 'CNN 공포·탐욕',
        value: String(s),
        read: s >= 75 ? '극단적 탐욕' : s > 55 ? '탐욕' : s >= 45 ? '중립' : s >= 25 ? '공포' : '극단적 공포',
        note: '55 초과 위험선호 · 45 미만 위험회피',
      });
    }
    const vix = d.macro && d.macro.vix;
    if (vix) {
      const v = Number(vix.value);
      const tone = v < 15 ? 1 : v < 20 ? 0 : -1;
      rows.push({
        tone,
        label: 'VIX 변동성',
        value: v.toFixed(2),
        read: v < 15 ? '안정(15 미만)' : v < 20 ? '보통(15~20)' : v < 30 ? '경계(20~30)' : '공포(30 이상)',
        note: '20 미만 안정 · 20 이상 경계',
      });
    }
    const ndx = idx('ndx');
    if (ndx && ndx.sma20) {
      const g = Number(ndx.gap20_pct);
      const tone = g >= 0.5 ? 1 : g <= -0.5 ? -1 : 0;
      rows.push({
        tone,
        label: '나스닥100 20일선',
        value: pct(g),
        read: g >= 0 ? '20일선 위' : '20일선 아래',
        note: `20일선 ${fmt(ndx.sma20, 2)} · 종가 ${fmt(ndx.last, 2)}`,
      });
    }
    const fx = d.macro && d.macro.usdkrw;
    if (fx) {
      const c5 = fx.chg_5d_pct;
      const tone = c5 == null ? 0 : c5 <= -1 ? 1 : c5 >= 1 ? -1 : 0;
      rows.push({
        tone,
        label: '원/달러 (5일)',
        value: c5 == null ? fmt(fx.value, 1) : pct(c5),
        read: c5 == null ? '비교값 없음' : c5 <= -1 ? '원화 강세' : c5 >= 1 ? '원화 약세' : '보합',
        note: `현재 ${fmt(fx.value, 1)}원 · ±1% 이상을 신호로 봄`,
      });
    }
    const ty = d.macro && d.macro.us10y;
    if (ty) {
      const v = Number(ty.value);
      const tone = v < 4.0 ? 1 : v > 4.5 ? -1 : 0;
      rows.push({
        tone,
        label: '미 국채 10년물',
        value: v.toFixed(2) + '%',
        read: v < 4.0 ? '저금리 구간(4.0% 미만)' : v > 4.5 ? '고금리 구간(4.5% 초과)' : '중간(4.0~4.5%)',
        note: ty.chg_5d == null ? '장기금리 수준 기준' : `5일 ${ty.chg_5d > 0 ? '+' : ''}${ty.chg_5d.toFixed(2)}%p`,
      });
    }

    const score = rows.reduce((s, r) => s + r.tone, 0);
    const up = rows.filter((r) => r.tone > 0).length;
    const down = rows.filter((r) => r.tone < 0).length;
    let verdict = '혼재 · 중립', st = 'hold';
    if (score >= 2) { verdict = '위험선호 우위'; st = 'buy'; }
    else if (score <= -2) { verdict = '위험회피 우위'; st = 'sell'; }
    const summary = `위험선호 ${up}개 · 중립 ${rows.length - up - down}개 · 위험회피 ${down}개 (합산 ${score > 0 ? '+' : ''}${score})`;
    return { rows, score, verdict, state: st, summary };
  }

  /* --------------------------------------------------------------- 렌더 */
  function renderHero() {
    if (!state.data) return;
    const t = computeTemp();
    const hero = $('#hero');
    hero.dataset.state = t.state;
    $('#verdict').textContent = t.verdict;
    $('#verdict-sub').textContent = t.summary + ' — 다섯 지표를 각각 위험선호(+1)·중립(0)·위험회피(−1)로 채점한 합계입니다.';

    const ndx = idx('ndx'), fng = state.data.fng_cnn, vix = state.data.macro && state.data.macro.vix;
    const stats = [];
    if (ndx) stats.push({ k: '나스닥100', v: fmt(ndx.last, 2), s: `${arrow(ndx.chg_pct)} ${pct(ndx.chg_pct)}`, c: cls(ndx.chg_pct) });
    if (fng) stats.push({ k: 'CNN F&G', v: fng.score, s: fngKr(fng.rating), c: fng.score >= 55 ? 'up' : fng.score < 45 ? 'down' : 'flat' });
    if (vix) stats.push({ k: 'VIX', v: Number(vix.value).toFixed(2), s: vix.chg_pct == null ? '' : `${arrow(vix.chg_pct)} ${Math.abs(vix.chg_pct).toFixed(1)}%`, c: cls(vix.chg_pct) });

    $('#hero-stats').innerHTML = stats.map((s) => `
      <div class="hero-stat">
        <div class="k">${esc(s.k)}</div>
        <div class="v ${s.c}">${s.v}</div>
        <div class="s">${s.s}</div>
      </div>`).join('');

    $('#reasons').innerHTML = t.rows.map((r) => {
      const mark = r.tone > 0 ? '+' : r.tone < 0 ? '−' : '0';
      const kind = r.tone > 0 ? 'hit' : r.tone < 0 ? 'warn' : 'info';
      return `<li class="reason ${kind}">
        <span class="mark" aria-hidden="true">${mark}</span>
        <span class="label">${esc(r.label)} <b class="num">${esc(r.value)}</b></span>
        <span class="crit">${esc(r.read)} · ${esc(r.note)}</span>
        <span class="dist">${r.tone > 0 ? '위험선호' : r.tone < 0 ? '위험회피' : '중립'}</span>
      </li>`;
    }).join('');

    const m = state.data.macro || {};
    const foot = [];
    foot.push(`한은 기준금리 <b>${m.bok_rate ? m.bok_rate.value + '%' : '–'}</b>${m.bok_rate && m.bok_rate.source.indexOf('수동') === 0 ? ' (수동값)' : ''}`);
    if (m.next_fomc) foot.push(`다음 FOMC <b>D-${m.next_fomc.d_day}</b> (${m.next_fomc.date})`);
    foot.push(`데이터 기준 <b>${esc(dataDateLabel())}</b>`);
    foot.push(`자동 갱신 <b>30분</b>`);
    $('#hero-foot').innerHTML = foot.map((f) => `<span>${f}</span>`).join('');
  }

  function dataDateLabel() {
    const d = state.data;
    const dates = [];
    Object.values(d.charts || {}).forEach((c) => { if (c.data_date) dates.push(c.data_date); });
    if (!dates.length) return '–';
    dates.sort();
    return dates[dates.length - 1] + ' 종가';
  }

  function meterHtml(score, ticks) {
    const p = Math.max(0, Math.min(100, Number(score) || 0));
    return `<div class="meter" aria-hidden="true">
      <span class="zone fear"></span><span class="zone neutral"></span><span class="zone greed"></span>
      ${(ticks || []).map((t) => `<i class="tick" style="left:${t.at}%" data-label="${esc(t.label)}"></i>`).join('')}
      <span class="thumb" style="left:${p}%"></span>
    </div>`;
  }

  function renderMacro() {
    const d = state.data;
    const m = d.macro || {};
    const cards = [];

    if (d.fng_cnn) {
      const f = d.fng_cnn;
      const delta = f.prev != null ? f.score - f.prev : null;
      cards.push({
        name: 'CNN 공포·탐욕', src: 'CNN 비공식',
        val: f.score, delta: delta == null ? '' : `${arrow(delta)} ${Math.abs(delta).toFixed(1)}`,
        deltaCls: delta == null ? 'flat' : cls(delta),
        sub: `${fngKr(f.rating)} · 55 초과 탐욕 / 45 미만 공포`,
        meter: meterHtml(f.score, [{ at: 25, label: '공포 25' }, { at: 75, label: '탐욕 75' }]),
        footL: f.at ? new Date(f.at).toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–',
        footR: '주식 시장 심리',
      });
    }
    if (d.fng_crypto) {
      const f = d.fng_crypto;
      const delta = f.prev != null ? f.score - f.prev : null;
      cards.push({
        name: '크립토 공포·탐욕', src: 'alternative.me',
        val: f.score, delta: delta == null ? '' : `${arrow(delta)} ${Math.abs(delta)}`,
        deltaCls: delta == null ? 'flat' : cls(delta),
        sub: `${fngKr(f.rating)} · 비트코인 심리`,
        meter: meterHtml(f.score, [{ at: 25, label: '공포' }, { at: 75, label: '탐욕' }]),
        footL: f.at ? new Date(f.at).toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–',
        footR: '5분 갱신',
      });
    }
    if (m.vix) {
      const v = m.vix;
      const p = Math.max(0, Math.min(100, (v.value / 50) * 100));
      cards.push({
        name: 'VIX 변동성', src: 'Yahoo',
        val: v.value, delta: `${arrow(v.chg_pct)} ${Math.abs(v.chg_pct).toFixed(2)}%`,
        deltaCls: cls(v.chg_pct),
        sub: v.value >= 30 ? '공포 구간 (30 이상)' : v.value >= 20 ? '경계 (20 이상)' : '안정 (20 미만)',
        meter: `<div class="meter plain" aria-hidden="true"><span class="fill" style="position:absolute;left:0;top:0;bottom:0;width:${p}%;border-radius:999px;background:linear-gradient(90deg,rgba(61,125,255,.6),rgba(246,70,93,.75))"></span>
          <i class="tick" style="left:40%" data-label="20"></i><i class="tick" style="left:60%" data-label="30"></i>
          <span class="thumb" style="left:${p}%"></span></div>`,
        footL: v.as_of || '–',
        footR: v.prev != null ? `전일 ${v.prev}` : '',
      });
    }
    if (m.usdkrw) {
      const x = m.usdkrw;
      cards.push({
        name: '원/달러', src: x.source && x.source.indexOf('Frankfurter') === 0 ? 'ECB 기준' : 'Yahoo',
        val: fmt(x.value, 1), delta: x.chg_pct == null ? '' : `${arrow(x.chg_pct)} ${Math.abs(x.chg_pct).toFixed(2)}%`,
        deltaCls: cls(x.chg_pct),
        sub: `5일 ${pct(x.chg_5d_pct)} · 원화 약세면 외국인 수급 부담`,
        meter: '',
        footL: x.as_of || '–',
        footR: x.source || '',
      });
    }
    if (m.us10y) {
      const t = m.us10y;
      const bok = m.bok_rate ? Number(m.bok_rate.value) : null;
      cards.push({
        name: '미 국채 10년물', src: t.source && t.source.indexOf('FRED') === 0 ? 'FRED' : '미 재무부',
        val: Number(t.value).toFixed(2) + '%',
        delta: bok != null ? `한은 대비 +${(Number(t.value) - bok).toFixed(2)}%p` : '',
        deltaCls: 'flat',
        sub: `한은 기준금리 ${bok != null ? bok + '%' : '–'} · 장기금리 상승은 성장주 부담`,
        meter: '',
        footL: t.as_of || '–',
        footR: '일 1회',
      });
    }

    const wrap = $('#macro-cards');
    if (!cards.length) { wrap.innerHTML = `<div class="empty">매크로 데이터를 불러오지 못했습니다.</div>`; return; }
    wrap.innerHTML = cards.map((c) => `
      <article class="card">
        <div class="card-top">
          <span class="card-name">${esc(c.name)}</span>
          <span class="card-src">${esc(c.src)}</span>
        </div>
        <div class="card-val">${c.val}<span class="delta ${c.deltaCls}">${c.delta}</span></div>
        <div class="card-sub">${c.sub}</div>
        ${c.meter || ''}
        <div class="card-foot"><span>${esc(c.footL)}</span><span>${esc(c.footR)}</span></div>
      </article>`).join('');
  }

  function renderTape() {
    const d = state.data; if (!d) return;
    const items = [];
    const push = (k, v, p, dig) => {
      if (v == null) return;
      items.push(`<span class="tape-item"><span class="k">${esc(k)}</span><span class="v">${fmt(v, dig)}</span><span class="d ${cls(p)}">${p == null ? '' : pct(p)}</span></span>`);
    };
    const ix = d.indices || {};
    push('나스닥100', ix.ndx && ix.ndx.last, ix.ndx && ix.ndx.chg_pct, 2);
    push('반도체(SOX)', ix.sox && ix.sox.last, ix.sox && ix.sox.chg_pct, 2);
    push('S&P500', ix.spx && ix.spx.last, ix.spx && ix.spx.chg_pct, 2);
    push('코스피', ix.kospi && ix.kospi.last, ix.kospi && ix.kospi.chg_pct, 2);
    push('코스닥', ix.kosdaq && ix.kosdaq.last, ix.kosdaq && ix.kosdaq.chg_pct, 2);
    push('QQQ', ix.qqq && ix.qqq.last, ix.qqq && ix.qqq.chg_pct, 2);
    if (d.macro && d.macro.vix) push('VIX', d.macro.vix.value, d.macro.vix.chg_pct, 2);
    if (d.macro && d.macro.usdkrw) push('원/달러', d.macro.usdkrw.value, d.macro.usdkrw.chg_pct, 1);
    if (d.macro && d.macro.us10y) {
      items.push(`<span class="tape-item"><span class="k">미10년</span><span class="v">${Number(d.macro.us10y.value).toFixed(2)}%</span><span class="d flat">${esc(d.macro.us10y.as_of || '')}</span></span>`);
    }
    if (d.fng_cnn) {
      items.push(`<span class="tape-item"><span class="k">F&amp;G</span><span class="v">${d.fng_cnn.score}</span><span class="d ${d.fng_cnn.score >= 55 ? 'up' : d.fng_cnn.score < 45 ? 'down' : 'flat'}">${esc(fngKr(d.fng_cnn.rating))}</span></span>`);
    }
    const seps = [];
    items.forEach((h, i) => { seps.push(h); if (i < items.length - 1) seps.push('<span class="tape-sep"></span>'); });
    $('#tape-inner').innerHTML = seps.join('');
  }

  function renderTrend() {
    if (!state.data) return;
    const k = idx('ndx');
    const box = $('#trend-body');
    if (!k || !box) return;
    const row = (kk, vv, note) => `<div class="kv-row"><span class="k">${kk}</span><span class="v">${vv}${note ? `<small>${note}</small>` : ''}</span></div>`;
    const bbP = k.bb_pos == null ? 50 : k.bb_pos * 100;
    box.innerHTML = `
      ${row('종가', fmt(k.last, 2), `<span class="${cls(k.chg_pct)}">${pct(k.chg_pct)}</span>`)}
      ${row('20일선', fmt(k.sma20, 2), `${pct(k.gap20_pct)} · ${k.last >= k.sma20 ? '위' : '아래'}`)}
      ${row('60일선', fmt(k.sma60, 2), k.last >= k.sma60 ? '위' : '아래')}
      ${row('RSI14', k.rsi14 == null ? '–' : k.rsi14, k.rsi14 >= 70 ? '과열(70 이상)' : k.rsi14 <= 30 ? '과매도(30 이하)' : '중립')}
      <div class="kv-row" style="display:block">
        <div style="display:flex;justify-content:space-between"><span class="k">볼린저 밴드 위치</span><span class="v">${k.bb_pos == null ? '–' : (k.bb_pos * 100).toFixed(0) + '%'}</span></div>
        <div class="bar"><span class="fill bb" style="width:100%;opacity:.35"></span><span class="pin" style="left:${Math.max(0, Math.min(100, bbP))}%"></span></div>
        <div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--muted-2);margin-top:6px">
          <span>하단 ${fmt(k.bb_lower, 2)}</span><span>상단 ${fmt(k.bb_upper, 2)}</span></div>
      </div>
      ${row('최근 20일 고가', fmt(k.high20, 2), k.high20 && k.last ? `고점 대비 ${pct((k.last / k.high20 - 1) * 100)}` : '')}
      ${row('최근 20일 저가', fmt(k.low20, 2), k.low20 && k.last ? `저점 대비 ${pct((k.last / k.low20 - 1) * 100)}` : '')}
      ${row('52주 고점 대비', pct(k.high_52w_gap_pct, 1), '')}
    `;
  }

  /* --------------------------------------------------------- 종목 테이블 */
  function badge(it) {
    const a = it.anomaly;
    if (!a) return '<span class="badge none">–</span>';
    const map = { FLOW: 'flow', VOL_SPIKE: 'spike', BREAKOUT: 'breakout', BREAKDOWN: 'breakdown' };
    return `<span class="badge ${map[a.type] || 'none'}" title="${esc(a.desc || '')}">${esc(a.badge)}</span>`;
  }

  function rowHtml(it, opts) {
    const d = digits(it);
    const rsi = it.rsi14;
    const rsiCls = rsi == null ? '' : rsi >= 70 ? 'hot' : rsi <= 30 ? 'cold' : '';
    const bb = it.bb_pos == null ? null : Math.max(0, Math.min(100, it.bb_pos * 100));
    const bbCls = bb == null ? '' : bb >= 80 ? 'hot' : bb <= 20 ? 'cold' : '';
    const lastCell = opts && opts.index
      ? `<td class="num ${cls(it.high_52w_gap_pct)}">${pct(it.high_52w_gap_pct, 1)}</td>`
      : `<td class="num">${it.vol_ratio == null ? '–' : it.vol_ratio.toFixed(2) + '×'}</td>`;
    return `<tr>
      <td><span class="tname"><b>${esc(it.name)}</b><span>${esc(it.short)} · ${esc(it.market || '')} · ${esc(GROUP[it.group] || '')}</span></span></td>
      <td class="num">${fmt(it.last, d)}</td>
      <td class="num ${cls(it.chg_pct)}">${pct(it.chg_pct)}</td>
      <td class="num">${rsi == null ? '–' : rsi} <span class="mini-bar"><i class="${rsiCls}" style="width:${rsi == null ? 0 : Math.max(0, Math.min(100, rsi))}%"></i></span></td>
      <td class="num ${cls(it.gap20_pct)}">${pct(it.gap20_pct)}</td>
      <td class="num">${bb == null ? '–' : bb.toFixed(0) + '%'} <span class="mini-bar"><i class="${bbCls}" style="width:${bb == null ? 0 : bb}%"></i></span></td>
      ${lastCell}
      <td class="num">${badge(it)}</td>
    </tr>`;
  }

  function sortItems(list, s) {
    const key = s.key, dir = s.dir;
    return list.slice().sort((a, b) => {
      let x = a[key], y = b[key];
      if (key === 'anomaly') { x = a.anomaly ? 1 : 0; y = b.anomaly ? 1 : 0; }
      if (key === 'name') return dir * String(x).localeCompare(String(y), 'ko');
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return dir * (Number(x) - Number(y));
    });
  }

  function renderTables() {
    const d = state.data; if (!d) return;
    const groups = ['all', 'memory', 'foundry', 'equipment', 'packaging', 'test', 'accelerator'];
    $('#semi-filters').innerHTML = groups.map((g) => {
      const n = g === 'all' ? d.semi.length : d.semi.filter((x) => x.group === g).length;
      return `<button type="button" class="chip ${state.filter === g ? 'is-active' : ''}" data-filter="${g}">${g === 'all' ? '전체' : GROUP[g]} ${n}</button>`;
    }).join('');
    $$('#semi-filters .chip').forEach((b) => {
      b.onclick = () => { state.filter = b.dataset.filter; renderTables(); };
    });

    const list = state.filter === 'all' ? d.semi : d.semi.filter((x) => x.group === state.filter);
    const sorted = sortItems(list, state.sort.semi);
    $('#semi-table tbody').innerHTML = sorted.length ? sorted.map((it) => rowHtml(it)).join('')
      : `<tr><td colspan="8"><div class="empty">해당 그룹 종목이 없습니다.</div></td></tr>`;
    $('#semi-count').textContent = `표시 ${sorted.length} / 전체 ${d.semi.length} · 데이터 ${dataDateLabel()}`;

    $('#index-table tbody').innerHTML = sortItems(d.indices_list, state.sort.index).map((it) => rowHtml(it, { index: true })).join('');
    bindSort('#semi-table', 'semi');
    bindSort('#index-table', 'index');
  }

  function bindSort(sel, key) {
    $$(sel + ' thead th').forEach((th) => {
      const k = th.dataset.key;
      th.classList.toggle('sorted-asc', state.sort[key].key === k && state.sort[key].dir === 1);
      th.classList.toggle('sorted-desc', state.sort[key].key === k && state.sort[key].dir === -1);
      th.onclick = () => {
        const s = state.sort[key];
        if (s.key === k) s.dir *= -1; else { s.key = k; s.dir = -1; }
        renderTables();
      };
    });
  }

  /* --------------------------------------------------------------- 차트 */
  let charts = { main: null, rsi: null };
  const CHART_ORDER = ['NDX', '005930', '000660', '069500', 'QQQ'];

  function chartTabs() {
    const d = state.data; if (!d || !d.charts) return;
    const label = { '005930': '삼성전자', '000660': 'SK하이닉스', '069500': 'KODEX 200', NDX: '나스닥100', QQQ: 'QQQ' };
    const codes = Object.keys(d.charts).sort((a, b) => {
      const ia = CHART_ORDER.indexOf(a), ib = CHART_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    if (!state.chartCode || !d.charts[state.chartCode]) state.chartCode = codes[0];
    $('#chart-tabs').innerHTML = codes.map((c) => `<button type="button" class="chip ${state.chartCode === c ? 'is-active' : ''}" data-code="${c}">${esc(label[c] || d.charts[c].name)}</button>`).join('');
    $$('#chart-tabs .chip').forEach((b) => {
      b.onclick = () => { state.chartCode = b.dataset.code; chartTabs(); drawChart(state.chartCode); };
    });
    $('#us-chart-tabs').innerHTML = [['QQQ', 'QQQ'], ['SOXX', 'SOXX'], ['NVDA', 'NVDA']].map(([sym, t]) =>
      `<button type="button" class="chip ${state.usSym === sym ? 'is-active' : ''}" data-sym="${sym}">${t}</button>`).join('');
    $$('#us-chart-tabs .chip').forEach((b) => {
      b.onclick = () => {
        state.usSym = b.dataset.sym;
        chartTabs();
        const box = document.querySelector('[data-tv="uschart"]');
        mountFrame(box, TV.uschart(state.usSym), '미국 차트');
      };
    });
  }

  function drawChart(code) {
    const d = state.data;
    if (!d || !d.charts || typeof LightweightCharts === 'undefined') return;
    if (!code || !d.charts[code]) code = Object.keys(d.charts)[0];
    state.chartCode = code;
    const cd = d.charts[code];
    const host = $('#chart'), rsiHost = $('#rsi-chart');
    if (!host || !host.clientWidth) return;

    if (charts.main) { try { charts.main.remove(); } catch (e) {} charts.main = null; }
    if (charts.rsi) { try { charts.rsi.remove(); } catch (e) {} charts.rsi = null; }

    const isKR = /^\d{6}$/.test(code);
    const dp = isKR ? 0 : 2;
    const priceFmt = (v) => fmt(v, dp);
    const base = {
      layout: {
        background: { type: 'solid', color: 'transparent' }, textColor: '#93a4bd',
        fontSize: 11, fontFamily: getComputedStyle(document.body).fontFamily,
      },
      grid: { vertLines: { color: 'rgba(148,178,220,0.06)' }, horzLines: { color: 'rgba(148,178,220,0.06)' } },
      rightPriceScale: { borderColor: 'rgba(148,178,220,0.16)', scaleMargins: { top: 0.08, bottom: 0.24 } },
      timeScale: { borderColor: 'rgba(148,178,220,0.16)', rightOffset: 3, barSpacing: 5, fixLeftEdge: true },
      crosshair: { mode: LightweightCharts.CrosshairMode.Normal, vertLine: { color: 'rgba(148,178,220,0.4)', labelBackgroundColor: '#1e293b' }, horzLine: { color: 'rgba(148,178,220,0.4)', labelBackgroundColor: '#1e293b' } },
      localization: { locale: 'ko-KR', priceFormatter: priceFmt },
      handleScale: { axisPressedMouseMove: false },
      width: host.clientWidth, height: host.clientHeight,
    };

    const chart = LightweightCharts.createChart(host, base);
    charts.main = chart;

    const candle = chart.addCandlestickSeries({
      upColor: '#f6465d', downColor: '#3d7dff', wickUpColor: '#f6465d', wickDownColor: '#3d7dff',
      borderVisible: false, priceFormat: { type: 'price', precision: dp, minMove: dp ? 0.01 : 1 },
    });
    candle.setData(cd.candle);
    candle.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.24 } });

    const line = (data, color, width, style) => {
      if (!data || !data.length) return null;
      const s = chart.addLineSeries({
        color, lineWidth: width || 1.5, priceLineVisible: false, lastValueVisible: false,
        crosshairMarkerVisible: false, lineStyle: style || LightweightCharts.LineStyle.Solid,
      });
      s.setData(data);
      return s;
    };
    line(cd.sma20, '#4ea1ff', 2);
    line(cd.sma60, '#f0b429', 1.5);
    line(cd.bb_upper, 'rgba(148,178,220,0.55)', 1, LightweightCharts.LineStyle.Dashed);
    line(cd.bb_lower, 'rgba(148,178,220,0.55)', 1, LightweightCharts.LineStyle.Dashed);

    const vol = chart.addHistogramSeries({
      priceFormat: { type: 'volume' }, priceScaleId: 'vol', priceLineVisible: false, lastValueVisible: false,
    });
    vol.setData(cd.volume.map((v, i) => ({
      time: v.time,
      value: v.value,
      color: cd.candle[i] && cd.candle[i].close >= cd.candle[i].open ? 'rgba(246,70,93,0.35)' : 'rgba(61,125,255,0.35)',
    })));
    vol.priceScale().applyOptions({ scaleMargins: { top: 0.78, bottom: 0 } });

    chart.timeScale().fitContent();

    const rsi = LightweightCharts.createChart(rsiHost, Object.assign({}, base, {
      width: rsiHost.clientWidth, height: rsiHost.clientHeight,
      rightPriceScale: { borderColor: 'rgba(148,178,220,0.16)', scaleMargins: { top: 0.15, bottom: 0.15 } },
      timeScale: { visible: false, borderColor: 'rgba(148,178,220,0.16)', rightOffset: 3, barSpacing: 5, fixLeftEdge: true },
      handleScroll: false, handleScale: false,
    }));
    charts.rsi = rsi;
    const rsiSeries = rsi.addLineSeries({ color: '#c084fc', lineWidth: 1.5, priceLineVisible: false, lastValueVisible: true, priceFormat: { type: 'price', precision: 1, minMove: 0.1 } });
    rsiSeries.setData(cd.rsi);
    [30, 70].forEach((v) => rsiSeries.createPriceLine({ price: v, color: 'rgba(148,178,220,0.45)', lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: true, title: String(v) }));
    try { rsi.timeScale().setVisibleLogicalRange(chart.timeScale().getVisibleLogicalRange()); } catch (e) {}

    try {
      chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
        if (r && charts.rsi) { try { charts.rsi.timeScale().setVisibleLogicalRange(r); } catch (e) {} }
      });
    } catch (e) {}

    const ro = new ResizeObserver(() => {
      if (!charts.main) return;
      try {
        charts.main.applyOptions({ width: host.clientWidth, height: host.clientHeight });
        if (charts.rsi) charts.rsi.applyOptions({ width: rsiHost.clientWidth, height: rsiHost.clientHeight });
      } catch (e) {}
    });
    ro.observe(host);

    const st = cd.stats || {};
    const legend = [
      `<span><b>${esc(cd.name)}</b> ${esc(cd.data_date || '')} 종가</span>`,
      `<span><i class="legend-dot" style="background:#4ea1ff"></i>20일선 <b>${fmt(st.sma20, dp)}</b></span>`,
      `<span><i class="legend-dot" style="background:#f0b429"></i>60일선 <b>${fmt(st.sma60, dp)}</b></span>`,
      `<span><i class="legend-dot" style="background:rgba(148,178,220,.6)"></i>볼린저 <b>${fmt(st.bb_lower, dp)} / ${fmt(st.bb_upper, dp)}</b></span>`,
      `<span>RSI14 <b>${st.rsi14 == null ? '–' : st.rsi14}</b></span>`,
      `<span>20일선 괴리 <b class="${cls(st.gap20_pct)}">${pct(st.gap20_pct)}</b></span>`,
    ];
    $('#chart-legend').innerHTML = legend.join('');
  }

  /* --------------------------------------------------------------- 상태 */
  function statusUi() {
    const d = state.data;
    const dot = $('#live-dot'), line = $('#data-status'), sub = $('#data-sub');
    if (!d) {
      dot.className = 'dot-live is-error';
      line.textContent = '데이터 없음';
      sub.textContent = '네트워크 또는 data/market.json 확인';
      return;
    }
    const asOf = new Date(d.as_of);
    const ageMin = (Date.now() - asOf.getTime()) / 60000;
    const stale = ageMin > (d.stale_after_min || 90);
    dot.className = 'dot-live' + (state.offline || stale ? ' is-stale' : '');
    line.textContent = (state.offline ? '오프라인 · 저장본 표시' : stale ? '데이터 지연' : '정상 갱신') +
      ' · ' + asOf.toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const parts = [`데이터 기준 ${dataDateLabel()}`];
    if (ageMin >= 0) parts.push(`${Math.floor(ageMin)}분 전 생성`);
    parts.push('30분 주기 자동 갱신');
    sub.textContent = parts.join(' · ');
  }

  function banner(msg, isError) {
    const b = $('#banner');
    if (!b) return;
    if (!msg) { b.hidden = true; return; }
    b.hidden = false;
    b.className = 'banner' + (isError ? ' error' : '');
    b.innerHTML = msg;
  }

  function renderAll() {
    if (!state.data) return;
    renderTape();
    renderHero();
    renderMacro();
    renderTrend();
    renderTables();
    chartTabs();
    statusUi();
    if (!$('#tab-semi').hidden) drawChart(state.chartCode);
  }

  /* --------------------------------------------------------------- 로드 */
  async function load() {
    try {
      const res = await fetch('data/market.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      if (!json || !json.indices) throw new Error('스키마 불일치');
      state.data = json;
      state.offline = false;
      banner('');
      renderAll();
    } catch (e) {
      state.offline = true;
      banner(`<span>✕</span><div><b>data/market.json 을 읽지 못했습니다.</b> 배포가 아직 돌지 않았거나 파일 경로가 다릅니다. (<code>${esc(e.message)}</code>)</div>`, true);
      statusUi();
    }
  }

  /* --------------------------------------------------------------- 초기화 */
  function init() {
    if ('IntersectionObserver' in window) {
      tvObserver = new IntersectionObserver((entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) { tvObserver.unobserve(e.target); mountBox(e.target); }
        });
      }, { rootMargin: '600px 0px', threshold: 0.01 });
    }
    $$('.tab').forEach((b) => { b.onclick = () => setTab(b.dataset.tab); });
    const hash = (location.hash || '').replace('#', '');
    setTab(hash === 'semi' ? 'semi' : 'market');
    window.addEventListener('resize', () => { if (!$('#tab-semi').hidden && charts.main) drawChart(state.chartCode); });
    load();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
