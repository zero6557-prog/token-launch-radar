// Token Radar's dashboard. It reads window.RADAR (written beside dashboard/
// by main.ts) and renders the ranked board, a filterable table, a per-protocol
// detail view with the model's own breakdown, and a model sandbox that
// re-ranks the board live. No network, no framework, no fetch.
//
// The value model, stated in the page and applied by scoreRow():
//   implied = TVL x sector x growth x maturity x breadth
//   sector   = the row's category median FDV/TVL among live-token protocols
//              in the snapshot (global median when the sample is thin)
//   growth   = 1 + clamp(7d change, -60, 120) / 100 x growth weight
//   maturity = 0.6 + min(age days, 1095) / 1095 x 0.4 (age unknown: 365)
//   breadth  = 1 + 0.05 x min(chains - 1, 4)
// No protocol name is special-cased, and no row is hand-picked.
(function () {
  'use strict';
  var DATA = window.RADAR;
  var PAGE = 50;
  var state = {
    q: '', category: 'all', chain: 'all', tab: 'pre-token',
    sort: 'implied', dir: -1, page: 1, selected: null,
    growthWeight: DATA.params.growth_weight, sectorCap: DATA.params.sector_cap,
    sandbox: false,
  };

  function $(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined) return;
        if (k === 'text') node.textContent = v;
        else if (k === 'html') node.innerHTML = v;
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v);
      });
    }
    if (children) {
      if (!Array.isArray(children)) children = [children];
      children.forEach(function (c) { if (c) node.appendChild(c); });
    }
    return node;
  }

  function fmtUsd(n) {
    if (n === null || n === undefined) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n;
  }
  function fmtPct(n) {
    if (n === null || n === undefined) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function pctClass(n) { return n === null ? '' : n >= 0 ? 'pos' : 'neg'; }
  function fmtAge(d) {
    if (d === null || d === undefined) return '—';
    if (d < 30) return d + 'd';
    if (d < 365) return Math.round(d / 30) + 'mo';
    return (d / 365).toFixed(1) + 'y';
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

  // The model's own score, recomputed in the page so the sandbox can move it.
  function scoreRow(r) {
    var growth = 1 + clamp(r.change_7d === null ? 0 : r.change_7d, DATA.params.growth_floor, DATA.params.growth_cap) / 100 * state.growthWeight;
    var age = r.age_days === null ? DATA.params.unknown_age_days : r.age_days;
    var maturity = DATA.params.maturity_floor + clamp(age, 0, DATA.params.maturity_days) / DATA.params.maturity_days * DATA.params.maturity_range;
    var breadth = 1 + DATA.params.breadth_step * Math.min(Math.max(r.chains.length - 1, 0), DATA.params.breadth_max_steps);
    var sector = Math.min(r.sector_multiple, state.sectorCap);
    return Math.max(1, Math.round(r.tvl_usd * sector * growth * maturity * breadth));
  }

  // ---- farm plans: the same derivation as the board's, from the row's own record ----
  function chainOf(r) { return r.chains.length > 0 ? r.chains[0] : 'its main chain'; }
  function capitalFor(r) {
    if (r.tvl_usd >= 5e9) return 250;
    if (r.tvl_usd >= 1e9) return 150;
    if (r.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdFor(age) {
    if (age === null) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(r, capital, chain) {
    var c = (r.category || '').toLowerCase();
    var name = r.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0)
      return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ', then borrow $10 against it so both sides of the position are active.';
    if (c.indexOf('dex') >= 0 || c.indexOf('leveraged farm') >= 0)
      return 'Provide $' + capital + ' of liquidity to ' + name + '\'s largest pool on ' + chain + ' and make one swap through it.';
    if (c.indexOf('yield') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('curator') >= 0)
      return 'Deposit $' + capital + ' of USDC into a ' + name + ' vault on ' + chain + ' and keep the vault shares.';
    if (c.indexOf('bridge') >= 0)
      return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('options') >= 0)
      return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedged position.';
    if (c.indexOf('prediction') >= 0)
      return 'Fund $' + capital + ' on ' + name + ' and place one position on a market that resolves after a month.';
    if (c.indexOf('stable') >= 0)
      return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + ' and hold it.';
    if (c.indexOf('rwa') >= 0)
      return 'Mint $' + capital + ' of the protocol\'s yield-bearing asset on ' + chain + ' and hold it in the same wallet.';
    if (c.indexOf('insurance') >= 0)
      return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active.';
    if (c.indexOf('basis') >= 0)
      return 'Deposit $' + capital + ' of USDC into ' + name + '\'s basis vault on ' + chain + ' and keep the position open.';
    if (c.indexOf('farm') >= 0)
      return 'Stake $' + capital + ' of LP tokens in ' + name + '\'s farm on ' + chain + ' and claim the rewards weekly.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function farmSteps(r) {
    var chain = chainOf(r), capital = capitalFor(r), hold = holdFor(r.age_days);
    var gas = capital >= 150 ? 8 : 4;
    return [
      { text: 'Open a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline on paper.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(r, capital, chain), cost: '$' + capital + ' of capital and about $' + gas + ' of gas', time: '15 minutes to set up' },
      { text: 'Do one qualifying action each week, such as a deposit, a borrow, a swap or a vote, so the wallet stays active.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: 'Before you withdraw, open the protocol\'s own points or rewards page and claim only from the link it publishes.', cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction hash in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' },
    ];
  }

  // ---- rows under the current filters, re-scored when the sandbox moves ----
  function visibleRows() {
    var list = DATA.rows.map(function (r) {
      return { r: r, implied: state.sandbox ? scoreRow(r) : r.implied_value_usd };
    });
    if (state.q) {
      var q = state.q.toLowerCase();
      list = list.filter(function (x) { return x.r.name.toLowerCase().indexOf(q) >= 0 || x.r.slug.indexOf(q) >= 0; });
    }
    if (state.category !== 'all') list = list.filter(function (x) { return (x.r.category || 'Other') === state.category; });
    if (state.chain !== 'all') list = list.filter(function (x) { return x.r.chains.indexOf(state.chain) >= 0; });
    var key = state.sort, dir = state.dir;
    list.sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.r.name; bv = b.r.name; }
      else if (key === 'tvl') { av = a.r.tvl_usd; bv = b.r.tvl_usd; }
      else if (key === 'growth') { av = a.r.change_7d === null ? -9999 : a.r.change_7d; bv = b.r.change_7d === null ? -9999 : b.r.change_7d; }
      else if (key === 'age') { av = a.r.age_days === null ? -1 : a.r.age_days; bv = b.r.age_days === null ? -1 : b.r.age_days; }
      else { av = a.implied; bv = b.implied; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.r.slug < b.r.slug ? -1 : 1;
    });
    return list;
  }

  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    state.selected = null;
    state.category = 'all';
    if (h.indexOf('detail/') === 0) state.selected = decodeURIComponent(h.slice(7));
    else if (h.indexOf('filter/') === 0) state.category = decodeURIComponent(h.slice(7));
  }
  function writeHash() {
    var next = '';
    if (state.selected) next = 'detail/' + encodeURIComponent(state.selected);
    else if (state.category !== 'all') next = 'filter/' + encodeURIComponent(state.category);
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function openDetail(slug) { state.selected = slug; writeHash(); render(); }
  function closeDetail() { state.selected = null; writeHash(); render(); }

  // ---- sections ----
  function header() {
    var top = $('div', { class: 'top' });
    top.appendChild($('div', { class: 'brand' }, [
      $('span', { class: 'mark' }),
      $('span', { class: 'brand-name', text: 'Token Radar · ' + DATA.model_version }),
    ]));
    var meta = $('div', { class: 'top-meta' });
    meta.appendChild($('span', { html: 'Snapshot <b>' + DATA.as_of + '</b>' }));
    meta.appendChild($('span', { html: '<b>' + DATA.board_size + '</b> ranked' }));
    meta.appendChild($('span', { html: '<b>' + DATA.watchlist_size + '</b> watchlist' }));
    meta.appendChild($('span', { html: '<b>' + DATA.live_size + '</b> live' }));
    top.appendChild(meta);
    return top;
  }

  function lede() {
    var wrap = $('div', { class: 'lede' });
    var left = $('div', {}, [
      $('h1', { text: 'Which protocol without a token is worth farming next?' }),
      $('p', { html: 'This radar reads a sealed snapshot of <b>every protocol DefiLlama tracks</b>, keeps the ones that record no token, and ranks them by what a launch would be worth if the protocol\'s record stayed as it is. The board covers all <b>' + DATA.watchlist_size + ' protocols on the watchlist</b> and <b>' + DATA.early_size + ' more below the $50M floor</b> the radar exists to find.' }),
      $('p', { html: 'It does not predict whether or when a token launches. An implied value is <b>this entry\'s own claim</b>, computed from the snapshot\'s figures — never a promise from the protocol or from make.fun.' }),
    ]);
    var facts = $('div', { class: 'facts' });
    var top = DATA.rows[0];
    facts.appendChild($('div', { class: 'fact' }, [$('span', { text: 'Top implied value' }), $('b', { text: fmtUsd(top.implied_value_usd) + ' · ' + top.name })]));
    facts.appendChild($('div', { class: 'fact' }, [$('span', { text: 'Board total implied' }), $('b', { text: fmtUsd(DATA.rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0)) })]));
    facts.appendChild($('div', { class: 'fact' }, [$('span', { text: 'Protocols set aside' }), $('b', { text: String(DATA.set_aside.count) })]));
    facts.appendChild($('div', { class: 'fact' }, [$('span', { text: 'Live tokens shown apart' }), $('b', { text: DATA.live_size + ' by market cap' })]));
    wrap.appendChild(left);
    wrap.appendChild(facts);
    return wrap;
  }

  function spotlight() {
    var box = $('section', { class: 'spot' });
    box.appendChild($('div', { class: 'spot-head' }, [
      $('h2', { text: 'Top 10 by implied launch value' }),
      $('p', { text: 'Click a row for its model breakdown and farm plan.' }),
    ]));
    var max = DATA.rows[0].implied_value_usd;
    DATA.rows.slice(0, 10).forEach(function (r) {
      var pct = Math.max(2, Math.round(r.implied_value_usd / max * 100));
      box.appendChild($('div', { class: 'bar-row', onclick: function () { openDetail(r.slug); }, onkeydown: function (e) { if (e.key === 'Enter') openDetail(r.slug); }, tabindex: '0', role: 'button' }, [
        $('span', { class: 'bar-rank', text: '#' + r.rank }),
        $('span', { class: 'bar-name', text: r.name }),
        $('span', { class: 'bar-track' }, [$('span', { class: 'bar-fill', style: 'width:' + pct + '%;display:block' })]),
        $('span', { class: 'bar-val', text: fmtUsd(r.implied_value_usd) }),
      ]));
    });
    return box;
  }

  function modelPanel() {
    var box = $('section', { class: 'model' });
    box.appendChild($('h2', { text: 'How the value is calculated' }));
    var grid = $('div', { class: 'model-grid' });
    var left = $('div', {}, [
      $('p', { html: 'Every row is scored by <b>one function of the snapshot figures</b>: its TVL, its seven-day growth, how long it has run with no token, and how many chains it runs on. No protocol name is special-cased, and no row is hand-picked.' }),
      $('div', { class: 'formula', html: 'implied = TVL × <b>sector</b> × growth × maturity × breadth' }),
      $('p', { html: '<b>Sector</b> is the row\'s category median FDV/TVL among the snapshot\'s own live-token protocols (global median ' + DATA.global_sector_multiple.toFixed(2) + ' when the sample is thin). <b>Growth</b> is 1 + clamped 7d change × ' + DATA.params.growth_weight + '. <b>Maturity</b> rises from ' + DATA.params.maturity_floor + ' to 1.0 over ' + DATA.params.maturity_days + ' days. <b>Breadth</b> adds ' + (DATA.params.breadth_step * 100) + '% per extra chain, up to ' + (DATA.params.breadth_max_steps * 5 + 100) + '% total.' }),
      $('p', { html: 'A protocol records no token — never that it has none: a record can miss a token, and wrapped or staked products of tokens that already trade are set aside, not ranked.' }),
    ]);
    var right = $('div', {}, [
      $('h3', { text: 'Sector multiples, from the snapshot itself' }),
    ]);
    var table = $('table', { class: 'sector-table' });
    table.appendChild($('tr', {}, [$('th', { text: 'Category' }), $('th', { class: 'num', text: 'FDV / TVL' }), $('th', { class: 'num', text: 'Live n' })]));
    DATA.sectors.slice(0, 10).forEach(function (s) {
      table.appendChild($('tr', {}, [
        $('td', { text: s.category }),
        $('td', { class: 'num', text: s.multiple.toFixed(2) }),
        $('td', { class: 'num', text: String(s.sample) }),
      ]));
    });
    right.appendChild(table);
    grid.appendChild(left);
    grid.appendChild(right);
    box.appendChild(grid);

    var sb = $('div', { class: 'sandbox' });
    sb.appendChild($('h3', { text: 'Model sandbox — move the dials, the board re-ranks' }));
    var gw = $('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(state.growthWeight), 'aria-label': 'Growth weight' });
    var gwLab = $('label', {}, [$('span', { text: 'Growth weight: ' }), $('b', { class: 'num', text: state.growthWeight.toFixed(2) })]);
    gw.addEventListener('input', function () { state.growthWeight = parseFloat(gw.value); state.sandbox = true; gwLab.querySelector('b').textContent = state.growthWeight.toFixed(2); render(); });
    var cap = $('input', { type: 'range', min: '0.2', max: '1.5', step: '0.05', value: String(state.sectorCap), 'aria-label': 'Sector cap' });
    var capLab = $('label', {}, [$('span', { text: 'Sector multiple cap: ' }), $('b', { class: 'num', text: state.sectorCap.toFixed(2) })]);
    cap.addEventListener('input', function () { state.sectorCap = parseFloat(cap.value); state.sandbox = true; capLab.querySelector('b').textContent = state.sectorCap.toFixed(2); render(); });
    var reset = $('button', { class: 'btn', type: 'button', text: 'Reset to the submitted model', onclick: function () {
      state.growthWeight = DATA.params.growth_weight; state.sectorCap = DATA.params.sector_cap; state.sandbox = false; render();
    } });
    sb.appendChild(gwLab); sb.appendChild(gw); sb.appendChild(capLab); sb.appendChild(cap);
    sb.appendChild($('div', { style: 'margin-top:8px' }, [reset]));
    if (state.sandbox) sb.appendChild($('p', { class: 'sandbox-note', text: 'Sandbox active — the table below is re-ranked with growth weight ' + state.growthWeight.toFixed(2) + ' and sector cap ' + state.sectorCap.toFixed(2) + '. The submitted board keeps the stated model.' }));
    box.appendChild(sb);
    return box;
  }

  function controls() {
    var wrap = $('div', { class: 'controls' });
    var search = $('input', { type: 'search', placeholder: 'Search a protocol…', value: state.q, 'aria-label': 'Search protocols' });
    search.addEventListener('input', function () { state.q = search.value; state.page = 1; writeHash(); render(); });
    wrap.appendChild(search);
    var cats = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var catSel = $('select', { 'aria-label': 'Filter by category' });
    catSel.appendChild($('option', { value: 'all', text: 'All categories' }));
    cats.forEach(function (c) { catSel.appendChild($('option', { value: c, text: c + ' (' + DATA.rows.filter(function (r) { return (r.category || 'Other') === c; }).length + ')', selected: c === state.category ? 'selected' : null })); });
    catSel.addEventListener('change', function () { state.category = catSel.value; state.page = 1; writeHash(); render(); });
    wrap.appendChild(catSel);
    var chains = Array.from(new Set(DATA.rows.reduce(function (a, r) { return a.concat(r.chains); }, []))).sort();
    var chainSel = $('select', { 'aria-label': 'Filter by chain' });
    chainSel.appendChild($('option', { value: 'all', text: 'All chains' }));
    chains.forEach(function (c) { chainSel.appendChild($('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null })); });
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; state.page = 1; render(); });
    wrap.appendChild(chainSel);
    var tabs = $('div', { class: 'tabs' });
    var pre = $('button', { class: 'tab', type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token (' + DATA.rows.length + ')', onclick: function () { state.tab = 'pre-token'; state.page = 1; render(); } });
    var live = $('button', { class: 'tab', type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token (' + DATA.live.length + ')', onclick: function () { state.tab = 'live'; state.page = 1; render(); } });
    tabs.appendChild(pre); tabs.appendChild(live);
    wrap.appendChild(tabs);
    return wrap;
  }

  function sortHeader(key, label, numeric) {
    var btn = $('button', { type: 'button', onclick: function () {
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
      render();
    } }, [
      document.createTextNode(label + ' '),
      state.sort === key ? $('span', { 'aria-hidden': 'true', text: state.dir < 0 ? '↓' : '↑' }) : null,
    ]);
    return $('th', { class: numeric ? 'num' : null }, [btn]);
  }

  function boardTable() {
    var wrap = $('div', { class: 'table-wrap' });
    if (state.tab === 'live') {
      var lt = $('table', { class: 'board' });
      lt.appendChild($('tr', {}, [$('th', { text: 'Protocol' }), $('th', { text: 'Category' }), $('th', { class: 'num', text: 'TVL' }), $('th', { class: 'num', text: 'Market cap' }), $('th', { class: 'num', text: 'FDV / TVL' }), $('th', { class: 'num', text: '7d' })]));
      var lb = $('tbody', {});
      DATA.live.forEach(function (r) {
        lb.appendChild($('tr', {}, [
          $('td', { class: 'name-cell' }, [$('b', { text: r.name }), $('span', { text: r.slug })]),
          $('td', { text: r.category || '—' }),
          $('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
          $('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
          $('td', { class: 'num', text: r.fdv_tvl === null ? '—' : r.fdv_tvl.toFixed(2) }),
          $('td', { class: 'num ' + pctClass(r.change_7d), text: fmtPct(r.change_7d) }),
        ]));
      });
      lt.appendChild(lb);
      wrap.appendChild(lt);
      wrap.appendChild($('div', { class: 'empty' }, [$('p', { text: 'These tokens already trade, so the board shows the market\'s own value — never a model\'s. They are kept apart from the ranked pre-token board.' })]));
      return wrap;
    }
    var list = visibleRows();
    var pages = Math.max(1, Math.ceil(list.length / PAGE));
    if (state.page > pages) state.page = pages;
    var slice = list.slice((state.page - 1) * PAGE, state.page * PAGE);
    var max = list.length ? list[0].implied : 1;
    var table = $('table', { class: 'board' });
    var head = $('tr', {}, [
      sortHeader('implied', 'Rank'),
      sortHeader('name', 'Protocol'),
      sortHeader('tvl', 'TVL', true),
      sortHeader('growth', '7d', true),
      sortHeader('age', 'Age', true),
      sortHeader('implied', 'Implied value', true),
    ]);
    table.appendChild(head);
    var body = $('tbody', {});
    slice.forEach(function (x) {
      var r = x.r;
      var row = $('tr', { tabindex: '0', onclick: function () { openDetail(r.slug); }, onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } } }, [
        $('td', { class: 'rank-cell', text: '#' + (state.sandbox ? (list.indexOf(x) + 1) : r.rank) }),
        $('td', { class: 'name-cell' }, [$('b', { text: r.name }), $('span', { text: r.slug + ' · ' + (r.category || 'no category') + ' · ' + r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') }), $('span', { class: 'tag', text: r.tvl_usd >= DATA.floor_usd ? 'watchlist' : 'below floor' })]),
        $('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        $('td', { class: 'num ' + pctClass(r.change_7d), text: fmtPct(r.change_7d) }),
        $('td', { class: 'num', text: fmtAge(r.age_days) }),
        $('td', { class: 'imp-cell' }, [
          document.createTextNode(fmtUsd(x.implied)),
          $('div', { class: 'imp-bar' }, [$('i', { style: 'width:' + Math.max(2, Math.round(x.implied / max * 100)) + '%' })]),
        ]),
      ]);
      body.appendChild(row);
    });
    table.appendChild(body);
    wrap.appendChild(table);
    if (list.length === 0) {
      wrap.appendChild($('div', { class: 'empty' }, [
        $('h2', { text: 'No protocol matches that filter' }),
        $('p', { text: 'Try a different search or category.' }),
        $('p', {}, [$('button', { class: 'btn primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; writeHash(); render(); } })]),
      ]));
    }
    var pager = $('div', { class: 'pager' });
    pager.appendChild($('span', { text: 'Page ' + state.page + ' of ' + pages + ' · ' + list.length + ' protocols' + (state.sandbox ? ' · sandbox ranking' : '') }));
    pager.appendChild($('button', { class: 'btn', type: 'button', text: '← Prev', disabled: state.page <= 1 ? 'disabled' : null, onclick: function () { state.page--; render(); } }));
    pager.appendChild($('button', { class: 'btn', type: 'button', text: 'Next →', disabled: state.page >= pages ? 'disabled' : null, onclick: function () { state.page++; render(); } }));
    wrap.appendChild(pager);
    return wrap;
  }

  function detailDialog() {
    var slug = state.selected;
    var row = DATA.rows.find(function (r) { return r.slug === slug; });
    var dlg = $('dialog', { class: 'detail' });
    if (!row) return dlg;
    var steps = farmSteps(row);
    var body = $('div', { class: 'detail-body' });
    var head = $('div', { class: 'detail-head' });
    head.appendChild($('div', {}, [
      $('h2', { text: '#' + row.rank + ' · ' + row.name }),
      $('div', { class: 'sub', text: row.slug + ' · ' + (row.category || 'no category') + ' · ' + row.chains.join(', ') }),
    ]));
    head.appendChild($('button', { class: 'close', type: 'button', text: 'Close ✕', onclick: closeDetail }));
    body.appendChild(head);
    var kv = $('div', { class: 'kv' });
    kv.appendChild($('div', {}, [$('span', { text: 'Implied launch value' }), $('b', { text: fmtUsd(row.implied_value_usd) })]));
    kv.appendChild($('div', {}, [$('span', { text: 'TVL' }), $('b', { text: fmtUsd(row.tvl_usd) })]));
    kv.appendChild($('div', {}, [$('span', { text: '7-day TVL change' }), $('b', { class: pctClass(row.change_7d), text: fmtPct(row.change_7d) })]));
    kv.appendChild($('div', {}, [$('span', { text: 'Age (listed ' + (row.listed_at || 'unknown') + ')' }), $('b', { text: fmtAge(row.age_days) })]));
    kv.appendChild($('div', {}, [$('span', { text: 'Sector multiple' }), $('b', { text: row.sector_multiple.toFixed(2) + '×' })]));
    kv.appendChild($('div', {}, [$('span', { text: 'Chains' }), $('b', { text: String(row.chains.length) })]));
    body.appendChild(kv);
    body.appendChild($('h3', { text: 'How the value is built' }));
    var bd = $('table', { class: 'breakdown' });
    bd.appendChild($('tr', {}, [$('th', { text: 'Step' }), $('th', { class: 'num', text: 'Figure' }), $('th', { class: 'num', text: 'Multiplier' })]));
    bd.appendChild($('tr', {}, [$('td', { text: 'TVL × sector (' + (row.category || 'global') + ' median FDV/TVL)' }), $('td', { class: 'num', text: fmtUsd(row.tvl_usd) }), $('td', { class: 'num', text: row.sector_multiple.toFixed(2) + '×' })]));
    bd.appendChild($('tr', {}, [$('td', { text: '7-day growth' }), $('td', { class: 'num', text: fmtPct(row.change_7d) }), $('td', { class: 'num', text: row.growth_multiplier.toFixed(2) + '×' })]));
    bd.appendChild($('tr', {}, [$('td', { text: 'Maturity (' + fmtAge(row.age_days) + ' running, no token)' }), $('td', { class: 'num', text: fmtAge(row.age_days) }), $('td', { class: 'num', text: row.maturity_multiplier.toFixed(2) + '×' })]));
    bd.appendChild($('tr', {}, [$('td', { text: 'Breadth (' + row.chains.length + ' chains)' }), $('td', { class: 'num', text: String(row.chains.length) }), $('td', { class: 'num', text: row.breadth_multiplier.toFixed(2) + '×' })]));
    bd.appendChild($('tr', {}, [$('td', {}, [$('b', { text: 'Implied launch value' })]), $('td', { class: 'num', text: '' }), $('td', { class: 'num', text: fmtUsd(row.implied_value_usd) })]));
    body.appendChild(bd);
    body.appendChild($('h3', { text: 'How to farm it' }));
    var ol = $('ol', { class: 'steps' });
    steps.forEach(function (s, i) {
      ol.appendChild($('li', {}, [
        $('b', { text: 'Step ' + (i + 1) + ': ' }),
        document.createTextNode(s.text + ' '),
        $('span', { class: 'cost-time', text: 'Cost: ' + s.cost + '. Time: ' + s.time + '.' }),
      ]));
    });
    body.appendChild(ol);
    body.appendChild($('p', { class: 'note', text: 'This protocol records no token in the snapshot — that is the record, not a promise it has none. Never pay to claim an airdrop, and claim only from the protocol\'s own published link.' }));
    dlg.appendChild(body);
    return dlg;
  }

  function footer() {
    var foot = $('div', { class: 'foot' });
    foot.appendChild($('p', { html: '<b>Set aside, not forgotten.</b> ' + DATA.set_aside.count + ' pre-token protocols are not ranked: exchanges, bridges, liquid staking and restaking products, and versioned pools — their token already trades in another form. ' + DATA.set_aside.above_floor_left_out + ' of them sit above the $50M floor but outside the watchlist rule, so they stay out too.' }));
    foot.appendChild($('p', { html: '<b>Source.</b> ' + DATA.source + '. Snapshot frozen 2026-11-14; the same bytes score every entry. Model ' + DATA.model_version + ': sector multiple from live-token FDV/TVL medians, growth weight ' + DATA.params.growth_weight + ', maturity ' + DATA.params.maturity_floor + '–1.0 over ' + DATA.params.maturity_days + ' days, breadth +' + (DATA.params.breadth_step * 100) + '% per extra chain.' }));
    foot.appendChild($('p', { text: 'Implied values are this entry\'s own claims from the snapshot. They are not predictions that a token will launch, and no protocol named here has promised one.' }));
    return foot;
  }

  function render() {
    var main = document.getElementById('board');
    main.setAttribute('aria-busy', 'true');
    main.innerHTML = '';
    var shell = $('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(controls());
    shell.appendChild($('div', { class: 'count', text: state.tab === 'pre-token' ? 'Ranked pre-token protocols, by implied launch value. Click a row for its detail.' : 'Live-token protocols, by market cap. Already trading — shown apart, never ranked.' }));
    shell.appendChild(boardTable());
    shell.appendChild(spotlight());
    shell.appendChild(modelPanel());
    shell.appendChild(footer());
    main.appendChild(shell);
    var dlg = detailDialog();
    main.appendChild(dlg);
    if (state.selected) {
      var row = DATA.rows.find(function (r) { return r.slug === state.selected; });
      if (row) { if (typeof dlg.showModal === 'function') dlg.showModal(); }
      else state.selected = null;
    }
    main.setAttribute('aria-busy', 'false');
  }

  readHash();
  window.addEventListener('hashchange', function () { readHash(); render(); });
  render();
})();
