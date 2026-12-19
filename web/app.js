(() => {
  'use strict';

  const siteApi = document.querySelector('meta[name="polysteven-api"]')?.content;
  const pagesSite = Boolean(siteApi?.startsWith('https://'));
  const cookieSite = Boolean(siteApi && !pagesSite);
  const live = Boolean(siteApi || window.google?.script?.run);
  const app = document.getElementById('app');
  const modal = document.getElementById('modal');
  const toast = document.getElementById('toast');
  const demoKey = 'forecast-club-demo-v1';
  const sessionKey = pagesSite ? 'polysteven-pages-session' : 'forecast-club-session';
  const legacyInviteKey = 'forecast-club-invite';
  const guestUpdatesKey = 'polysteven-guest-updates';
  const featuredMarketId = Market.FEATURED_ID;
  const names = ['Alex Morgan', 'Jamie Chen', 'Sam Rivera', 'Taylor Singh', 'Morgan Lee', 'Casey Wilson'];
  const symbols = { Technology: '✧', Sports: '◈', Business: '↗', Culture: '✦', Community: '◎', Other: '◌' };
  const moneyFormatter = new Intl.NumberFormat('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const poolFormatter = new Intl.NumberFormat('en-CA', { maximumFractionDigits: 2 });
  // Etc/GMT uses the reversed POSIX sign. PST stays at UTC-08:00 all year.
  const pst = { timeZone: 'Etc/GMT+8', month: 'short', day: 'numeric' };
  const shortDate = new Intl.DateTimeFormat('en-US', pst);
  const fullDate = new Intl.DateTimeFormat('en-US', {
    ...pst, year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true
  });
  let snapshot;
  let session = '';
  let filter = 'all';
  let query = '';
  let toastTimer;
  let demoData;
  let waiting = 0;
  let refreshId = 0;
  let displayedStatuses = '';

  const el = id => document.getElementById(id);
  const html = value => String(value ?? '').replace(/[&<>"']/g, character =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const practice = event => event.currency === 'PTS';
  const amount = (units, event, compact = false) => {
    const value = (compact || practice(event) ? poolFormatter : moneyFormatter).format(units / 100);
    return practice(event) ? value + ' points' : event.currency + ' $' + value;
  };
  const categoryLabel = event => html(event.category) + (practice(event) ? ' · Practice' : '');
  const pool = event => event.pools.YES + event.pools.NO;
  const percent = (event, side) => {
    if (!pool(event)) return null;
    const yes = Math.round(100 * event.pools.YES / pool(event));
    return side === 'YES' ? yes : 100 - yes;
  };
  const share = (event, side) => percent(event, side) === null ? '—' : percent(event, side) + '%';
  function formatShares(microshares) {
    const digits = String(microshares).padStart(7, '0');
    const whole = poolFormatter.format(Number(digits.slice(0, -6)));
    const fraction = digits.slice(-6).replace(/0+$/, '');
    return fraction ? whole + '.' + fraction : whole;
  }

  const shareQuantity = bet => formatShares(Market.pricedShares(bet));
  let slugs = new Map();
  const eventLink = event => '#market/' + slugs.get(event.id);
  const eventFor = id => snapshot?.events.find(event => event.id === id);
  const initials = name => name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  const date = (value, full = false) => (full ? fullDate : shortDate).format(new Date(value)) + ' PST';
  const newId = () => window.crypto.randomUUID?.() || Array.from(window.crypto.getRandomValues(new Uint8Array(16)), val => val.toString(16).padStart(2, '0')).join('');

  function storage(store, key, data) {
    try {
      if (data === undefined) return window[store].getItem(key);
      if (data === '') window[store].removeItem(key);
      else window[store].setItem(key, data);
    } catch { return null; }
  }

  function remote(credential, action, input = {}) {
    const guestKey = storage('localStorage', guestUpdatesKey);
    if (guestKey) input = { ...input, guestKey };
    if (siteApi) {
      const payload = pagesSite
        ? { channel: 'public', action: action === 'state' && !credential ? 'browse' : action, credential, input }
        : { action, input, ...(action === 'signIn' ? { invite: credential } : {}) };
      return fetch(siteApi, {
        method: 'POST',
        credentials: pagesSite ? 'omit' : 'same-origin',
        headers: { 'Content-Type': pagesSite ? 'text/plain;charset=UTF-8' : 'application/json' },
        body: JSON.stringify(payload)
      }).then(async response => {
        if (response.status >= 500) throw new Error('Couldn’t connect to the markets. Try again.');
        const body = await response.json();
        if (body.error) throw new Error(body.error);
        return body.result;
      });
    }
    return new Promise((resolve, reject) => {
      google.script.run.withSuccessHandler(resolve).withFailureHandler(reject).marketRequest(credential, action, input);
    });
  }

  async function signIn(code, requestId = refreshId) {
    const joined = await remote(code, 'signIn');
    if (requestId !== refreshId) throw new Error('Your sign-in changed. Try again.');
    if (!joined?.snapshot?.user || (!cookieSite && !joined.token)) throw new Error('Sign-in failed. Try your invite code again.');
    snapshot = joined.snapshot;
    if (!cookieSite) {
      session = joined.token;
      storage('localStorage', sessionKey, session);
      storage('sessionStorage', sessionKey, session);
      storage('sessionStorage', legacyInviteKey, '');
    }
    render();
  }

  function clearSession(message) {
    for (const store of ['localStorage', 'sessionStorage']) {
      if (session && storage(store, sessionKey) === session) storage(store, sessionKey, '');
    }
    storage('sessionStorage', legacyInviteKey, '');
    session = '';
    closeChat();
    el('event-heading').replaceChildren();
    snapshot = undefined;
    refreshId++;
    modal.close();
    if (siteApi) {
      app.innerHTML = '<p class="loading">Loading markets…</p>';
      el('header-tools').replaceChildren();
      if (message) announce(message);
      return start();
    }
    renderSignin(message);
  }

  function sessionExpired(error) {
    return errorText(error).startsWith('Your sign-in expired.');
  }

  function seedDemo() {
    const day = 86400000;
    const now = Date.now();
    const today = new Date(now);
    const june = new Date(today.getFullYear(), 5, 30, 23, 59);
    if (june.getTime() <= now) june.setFullYear(june.getFullYear() + 1);
    const monthEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1) - 1);
    const examples = [
      ['moon', 'Will a commercial spacecraft land on the Moon by June 30?', 'Technology', (june - now) / day, 'USD', '', [45, 51, 49, 54, 58, 55, 62, 60, 64], 'Resolve Yes if a privately built spacecraft makes a controlled touchdown on the Moon by market close. Use public confirmation from NASA or the mission operator.'],
      ['toronto', 'Will Toronto win 45 or more regular-season games?', 'Sports', 120, 'CAD', '', [55, 53, 58, 61, 68, 65, 72], 'Use Toronto’s final regular-season win total as published by the NBA.'],
      ['bitcoin', 'Will Bitcoin finish the month above US$100,000?', 'Business', (monthEnd - now) / day, 'USD', '', [39, 41, 45, 42, 38], 'Use the closing BTC–USD price for the last UTC day of the month. Resolve Yes only if it exceeds US$100,000.'],
      ['animation', 'Will an animated film lead the weekend box office?', 'Culture', 9, 'USD', '', [48, 49, 52, 55], 'Use the first published domestic weekend box office totals. A film must be classified as animation to count.'],
      ['club', 'Will the club pick a weekend in January for game night?', 'Community', 36, 'CAD', '', [61, 65, 69, 73, 79], 'Resolve Yes if a January weekend date is posted in the club calendar by market close.'],
      ['launch', 'Will a crewed flight launch before the club deadline?', 'Technology', -1, 'CAD', '', [29, 35, 38, 33, 31], 'Resolve Yes if a launch provider confirms a crewed orbital flight has lifted off by market close.'],
      ['trivia', 'Will the club’s trivia team finish in the top three?', 'Community', -6, 'USD', 'YES', [41, 47, 51, 59], 'Use the final standings posted by the trivia host. A tied third place counts.']
    ];
    const users = names.map((name, index) => ({ id: 'demo-' + index, name, admin: index === 0 }));
    const events = examples.map(([id, title, category, days, currency, outcome, odds, rules], index) => {
      const closesAt = new Date(now + days * day).toISOString();
      const chartEnd = Math.min(now - 3600000, Date.parse(closesAt) - 3600000);
      let yes = 0;
      let no = 0;
      const bets = odds.flatMap((value, point) => {
        const at = new Date(chartEnd - (odds.length - point - 1) * day).toISOString();
        const total = Math.max((point + 1) * (15000 - index * 1250), Math.ceil(100 * yes / value), Math.ceil(100 * no / (100 - value))) + 2000;
        const yesDelta = Math.round(total * value / 100) - yes;
        const noDelta = total - yes - no - yesDelta;
        yes += yesDelta;
        no += noDelta;
        const yesUser = index >= 5 ? 0 : (point + 1) % users.length;
        const noUser = index >= 5 ? 1 + point % (users.length - 1) : (point + 3) % users.length;
        return [
          { id: id + '-yes-' + point, userId: users[yesUser].id, side: 'YES', cents: yesDelta, at },
          { id: id + '-no-' + point, userId: users[noUser].id, side: 'NO', cents: noDelta, at }
        ].filter(bet => bet.cents > 0);
      });
      return { id, title, category, currency, closesAt, rules, outcome, bets, ledger: {} };
    });
    return { users, events };
  }

  async function api(action, input) {
    if (live) {
      const activeSession = session;
      try {
        const next = await remote(activeSession, action, input);
        if (activeSession !== session) throw new Error('Your sign-in changed. Try again.');
        return next;
      }
      catch (error) {
        if (activeSession === session && sessionExpired(error)) await clearSession(errorText(error));
        throw error;
      }
    }
    try {
      demoData = JSON.parse(storage('localStorage', demoKey)) || demoData;
    } catch { /* Keep the in-memory demo if saved data is unreadable. */ }
    if (!demoData) {
      demoData = seedDemo();
      storage('localStorage', demoKey, JSON.stringify(demoData));
    }
    const user = demoData.users[0];
    // Offline sample markets use one local demo account and never contact Sheets.
    demoData.chats ||= {};
    if (action === 'chatHistory' || action === 'postChat') {
      const messages = demoData.chats[input.eventId] ||= [];
      if (action === 'postChat') {
        const now = Date.now();
        messages.push({ speaker: user.id, name: user.name, at: new Date(now).toISOString(), text: input.text.trim() });
        storage('localStorage', demoKey, JSON.stringify(demoData));
      }
      return { messages, count: messages.length, start: 0 };
    }
    if (action === 'previewResolution') return Market.previewResolution(demoData, user, input);
    if (action !== 'state') {
      const change = Market.apply(demoData, user, action, input);
      if (change) {
        if (action === 'bet' || action === 'removeBet') Market.recordBetChange(change.event, change.bet);
        if (action === 'resolve') change.event.outcome = change.outcome;
        if (action === 'setBettorVisibility') change.event.showBettors = change.showBettors;
        if (action === 'setBetLimits') {
          change.event.minBetCents = change.minBetCents;
          change.event.maxBetCents = change.maxBetCents;
        }
        if (action === 'settle') change.event.ledger[change.transfer.id] = change.state;
        storage('localStorage', demoKey, JSON.stringify(demoData));
      }
    }
    const chats = Object.fromEntries(Object.entries(demoData.chats).map(([id, messages]) =>
      [id, { count: messages.length, latest: messages.slice(-3) }]));
    return { ...Market.publicState(demoData, user.id, Date.now(), (_, id) => id), chats };
  }

  function announce(message) {
    clearTimeout(toastTimer);
    toast.textContent = message;
    toastTimer = setTimeout(() => { toast.textContent = ''; }, 3600);
  }

  function errorText(error) {
    return String(error?.message || 'Something went wrong. Try again.').replace(/^(Exception|Error):\s+/, '');
  }

  function requestSubmit(form, work) {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const error = form.querySelector('.form-error');
      const button = form.querySelector('button[type=submit]');
      if (button.disabled) return;
      button.disabled = true;
      error.textContent = '';
      waiting++;
      refreshId++;
      try { await work(new FormData(form)); }
      catch (failure) { error.textContent = errorText(failure); }
      finally { button.disabled = false; waiting--; }
    });
  }

  function renderSignin(message = '') {
    el('main-nav').hidden = true;
    el('header-tools').innerHTML = '<span class="mode"><i class="dot"></i>Private market</span>';
    el('footer-mode').textContent = 'Google Sheets';
    app.innerHTML = `<section class="panel signin"><h1>Join the club</h1>
      <p class="muted">Enter the invite code from your organizer.</p>
      ${signinForm(message)}</section>`;
    requestSubmit(el('signin'), fields => signIn(String(fields.get('invite')).trim()));
  }

  function signinForm(message = '', id = 'signin') {
    return `<form class="form" id="${id}"><label>Invite code<input name="invite" class="field" required type="password" autocomplete="off" maxlength="35" autofocus></label>
      <p class="form-error" role="alert">${html(message)}</p><button class="button primary" type="submit">Sign in</button></form>`;
  }

  function openSignIn(message = '', chatId = '') {
    showModal(message ? 'Invite link failed' : 'Sign in',
      `<p class="dialog-text muted">${html(message || 'Enter your private invite code.')}</p>${signinForm('', 'dialog-signin')}`);
    requestSubmit(el('dialog-signin'), async fields => {
      await signIn(String(fields.get('invite')).trim());
      modal.close();
      if (chatId && activeChat?.id === chatId) el('chat-form')?.elements.text.focus();
      announce('Signed in as ' + snapshot.user.name);
    });
  }

  function promptToJoin(event, side, stake) {
    showModal('Sign in to place a bet', `<p class="muted dialog-text">Enter your invite code to bet ${side === 'YES' ? 'Yes' : 'No'} on <strong>${html(event.title)}</strong>.</p>${signinForm('', 'bet-signin')}`);
    requestSubmit(el('bet-signin'), async fields => {
      await signIn(String(fields.get('invite')).trim());
      modal.close();
      const latest = eventFor(event.id);
      if (latest && Market.status(latest) === 'open') openBet(latest, side, stake);
      else announce('This market is closed for betting.');
    });
  }

  function icon(event) {
    return `<span class="category-icon ${html(event.category.toLowerCase())}" aria-hidden="true">${symbols[event.category] || '◌'}</span>`;
  }

  function badge(event) {
    const state = Market.status(event);
    const label = { open: '<i class="dot"></i> Open', closed: 'Closed', resolved: 'Resolved' }[state];
    return `<span class="badge ${state}">${label}</span>`;
  }

  function closingLabel(event) {
    return (Market.status(event) === 'open' ? 'Closes ' : 'Closed ') + date(event.closesAt, true);
  }

  function outcomeLabel(outcome) {
    return ({ YES: 'Yes won', NO: 'No won', VOID: 'Voided' })[outcome] || '';
  }

  function stakeCapacity(event, side) {
    if (event.availableMicroshares == null || !event.entryPrices) return Infinity;
    return Market.maxStakeForShares(event.availableMicroshares, event.entryPrices[side]);
  }

  function supplyLabel(event) {
    if (event.id !== featuredMarketId || event.availableMicroshares == null) return '';
    return `<p class="supply">${formatShares(event.availableMicroshares)} of ${Market.FEATURED_SHARES} shares available across Yes and No${event.availableMicroshares === '0' && event.entryPrices ? '. All shares are held. New bets require someone to remove a bet.' : ''}</p>`;
  }

  function trades(event) {
    const buttons = ['YES', 'NO'].map(side => {
      const disabled = stakeCapacity(event, side) < (event.minBetCents || 1);
      const quote = event.entryPrices ? amount(event.entryPrices[side], event) + '/share' : share(event, side);
      return `<button type="button" class="button ${side.toLowerCase()}"
        data-bet="${html(event.id)}" data-side="${side}" ${disabled ? 'disabled' : ''}>
        <span>${side === 'YES' ? 'Yes' : 'No'}</span><strong>${disabled ? 'Unavailable' : quote}</strong>
      </button>`;
    });
    return `<div class="trade">${buttons.join('')}</div>`;
  }

  function chart(event, extra = '') {
    const dates = event.history;
    return `<div class="chart ${extra}"><div class="chart-readout"><span class="chart-value">${share(event, 'YES')}</span><span class="chart-label">Yes share of pool</span></div>
      <canvas data-chart="${html(event.id)}" role="img" aria-label="${dates.length ? 'History of the Yes share of the pool, currently ' + share(event, 'YES') : 'No bets yet'}"></canvas>
      <div class="chart-dates">${dates.length ? `<span>${date(dates[0].at)}</span><span>${date(dates.at(-1).at)}</span>` : '<span>Starts with the first bet</span>'}</div></div>`;
  }

  function drawChart(canvas) {
    const event = eventFor(canvas.dataset.chart);
    if (!event) return;
    const ratio = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    const width = w - 38;
    const top = 9;
    const bottom = h - 8;
    const points = event.history;
    ctx.font = '11px system-ui';
    ctx.textBaseline = 'middle';
    for (const tick of [100, 75, 50, 25, 0]) {
      const y = bottom - tick * (bottom - top) / 100;
      ctx.strokeStyle = '#b6d9c52c';
      ctx.setLineDash([3, 5]);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
      ctx.fillStyle = '#adc4b9';
      ctx.fillText(tick + '%', width + 7, y);
    }
    if (!points.length) return;
    const first = Date.parse(points[0].at);
    const duration = Date.parse(points.at(-1).at) - first;
    const plot = points.map((point, index) => ({
      x: duration ? (width - 5) * (Date.parse(point.at) - first) / duration : (width - 5) * index / Math.max(1, points.length - 1),
      y: bottom - point.value * (bottom - top) / 100
    }));
    if (plot.length === 1) plot.push({ x: width - 5, y: plot[0].y });
    const last = plot.at(-1);
    const fill = ctx.createLinearGradient(0, top, 0, bottom);
    fill.addColorStop(0, '#8ff2ae55');
    fill.addColorStop(1, '#8ff2ae03');
    ctx.setLineDash([]);
    const line = () => {
      ctx.beginPath();
      ctx.moveTo(plot[0].x, plot[0].y);
      plot.slice(1).forEach(point => ctx.lineTo(point.x, point.y));
    };
    line();
    ctx.lineTo(last.x, bottom);
    ctx.lineTo(plot[0].x, bottom);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    line();
    ctx.strokeStyle = '#a4f1bb';
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(last.x, last.y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#bcf8cd';
    ctx.fill();
  }

  const redraw = () => app.querySelectorAll('canvas').forEach(drawChart);

  function homeCategory(event, withIcon = false) {
    const community = event.category.toLowerCase() === 'community';
    const label = community ? (practice(event) ? 'Practice' : '') : categoryLabel(event);
    if (!label) return '';
    if (!withIcon) return `<span>${label}</span>`;
    return `${community ? '' : icon(event)}<span class="category">${label}</span>`;
  }

  const chatIcon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M8 19H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-6l-5 3z"/><path d="M7 9h10M7 13h7"/></svg>';
  const chatReadKey = id => 'polysteven-chat-read:' + (snapshot.user?.id || 'guest') + ':' + id;
  const chatTime = new Intl.DateTimeFormat('en-US', { timeZone: pst.timeZone, hour: 'numeric', minute: '2-digit' });

  function chatButton(event, preview = false) {
    const { count, latest } = snapshot.chats?.[event.id] || { count: 0, latest: [] };
    const unread = Math.max(0, count - Number(storage('localStorage', chatReadKey(event.id)) || 0));
    const badge = unread ? `<span class="chat-new"><i class="dot"></i>${unread} new</span>` : '';
    const label = 'Trading floor for ' + event.title + ' — ' + count + (count === 1 ? ' message' : ' messages') +
      (unread ? ', ' + unread + ' unread' : '');
    const attrs = `type="button" data-chat="${html(event.id)}" aria-label="${html(label)}" aria-controls="market-chat" aria-expanded="${activeChat?.id === event.id}"`;
    if (!preview) return `<button ${attrs} class="chat-link">${chatIcon}${count}${badge}</button>`;
    const lines = latest.map(message => `<span class="chat-preview-line">
      <strong>${html(message.name)}</strong><span dir="auto">${html(message.text)}</span>
      <time title="${date(message.at, true)}">${chatTime.format(new Date(message.at))} PST</time></span>`).join('');
    return `<button ${attrs} class="chat-preview">
      <span class="chat-heading">${chatIcon}Trading floor <span class="count">${count}</span>${badge}
        <svg class="chat-chevron" width="18" height="18" viewBox="0 0 20 20" aria-hidden="true"><path d="m7 4 6 6-6 6" stroke="currentColor" fill="none" stroke-width="2"/></svg></span>
      ${lines || '<span class="chat-prompt">View activity or start the conversation</span>'}</button>`;
  }

  function refreshChatButtons() {
    document.querySelectorAll('[data-chat]').forEach(button => {
      const event = eventFor(button.dataset.chat);
      if (!event) return;
      const next = document.createElement('template');
      next.innerHTML = chatButton(event, button.classList.contains('chat-preview'));
      const updated = next.content.firstElementChild;
      button.setAttribute('aria-label', updated.getAttribute('aria-label'));
      button.setAttribute('aria-expanded', updated.getAttribute('aria-expanded'));
      button.replaceChildren(...updated.childNodes);
    });
  }

  const floorTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: pst.timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  const floorDay = new Intl.DateTimeFormat('en-US', { ...pst, year: 'numeric' });
  const tapeAmount = (cents, event) => event.currency === 'HKD'
    ? 'HK$' + moneyFormatter.format(cents / 100) : amount(cents, event);
  const tapeTime = at => `<time datetime="${html(at)}" title="${date(at, true)}">${floorTime.format(new Date(at))}</time>`;

  function floorTicker(event) {
    const change = pool(event) ? event.history.at(-1)?.change : null;
    const quotes = ['YES', 'NO'].map(side => {
      const move = (side === 'YES' ? 1 : -1) * change;
      const delta = Math.abs(move) >= .05
        ? `<small title="Change since the previous trade, in percentage points">${move > 0 ? '▲' : '▼'} ${Math.abs(move).toFixed(1)} pp</small>` : '';
      return `<div class="floor-quote pill-${side.toLowerCase()}">${side} <strong>${share(event, side)}</strong>${delta}</div>`;
    }).join('');
    const status = Market.status(event);
    const result = event.outcome === 'VOID' ? 'Voided' : event.outcome ? event.outcome + ' won' :
      status === 'closed' ? 'Closed' : '';
    return `<div class="floor-quotes" aria-label="Share of the pool">${quotes}</div>
      <div class="floor-stats"><span>${tapeAmount(pool(event), event)} pool</span>
      <span>${event.bettorCount} ${event.bettorCount === 1 ? 'bettor' : 'bettors'}</span>
      ${result ? `<strong>${html(result)}</strong>` : ''}</div>`;
  }

  function speakerBadges(event) {
    if (!event.bettors || event.showBettors === false) return () => '';
    const { lists, byStake } = Market.bettorLists(event);
    const positions = new Map();
    const basis = event.projectsOpening ? 'Projected ownership' : byStake ? 'Share of active stakes' : 'Share ownership';
    for (const { side, entries } of lists) {
      for (const entry of entries) {
        if (!entry.speaker) continue;
        const badge = `<span class="floor-position pill-${side.toLowerCase()}" title="${basis}">${side} · ${entry.percent}%</span>`;
        positions.set(entry.speaker, (positions.get(entry.speaker) || '') + badge);
      }
    }
    return speaker => speaker ? positions.get(speaker) || '<span class="floor-position">No position</span>' : '';
  }

  function chatRow(message, badges) {
    return `<li class="chat-message"><div><strong>${html(message.name)}</strong>${badges(message.speaker)}
      ${tapeTime(message.at)}</div><p dir="auto">${html(message.text)}</p></li>`;
  }

  function activityRow(event, entry, fresh) {
    const allocated = entry.action === 'Allocated';
    const removed = entry.action === 'Removed';
    const sign = removed ? '−' : '+';
    const color = entry.side === 'YES' ? 'pill-yes' : entry.side === 'NO' ? 'pill-no' : '';
    const label = allocated ? 'ALLOC' : removed ? 'REMOVE' : 'BUY';
    const shares = entry.microshares != null ? sign + formatShares(entry.microshares) + ' sh' : '';
    const quote = entry.entryPriceCents ? ' @ ' + tapeAmount(entry.entryPriceCents, event) : '';
    return `<li class="trade-row ${color}${fresh ? ' floor-fresh' : ''}">
      ${tapeTime(entry.at)}<b>${label} ${html(entry.side)}</b>
      <span class="trade-name" title="${html(entry.name)}">${html(entry.name)}</span>
      <strong>${entry.cents != null ? sign + tapeAmount(entry.cents, event) : shares}</strong>
      ${shares && !allocated ? `<span class="trade-shares">${shares}${quote}</span>` : ''}</li>`;
  }

  // Derive notices only from visible trades. Do not infer hidden positions.
  function floorTrades(event, after) {
    const rows = [];
    let yes = 0, no = 0, high = 0;
    for (const entry of [...(event.log || [])].reverse()) {
      const { at, side, cents, action } = entry;
      rows.push({ at, markup: activityRow(event, entry, after !== null && at > after) });
      if (cents == null || !side || event.showBettors === false) continue;
      const previous = yes - no;
      const net = action === 'Removed' ? -cents : cents;
      if (side === 'YES') yes += net;
      else no += net;
      const notices = [];
      if (event.currency === 'HKD' && net >= 20000) notices.push('Large bet · ' + tapeAmount(net, event));
      if (previous * (yes - no) < 0) notices.push((yes > no ? 'YES' : 'NO') + ' takes the lead');
      const milestone = Math.floor((yes + no) / 100000);
      if (event.currency === 'HKD' && milestone > high) notices.push('Pool reached HK$' + poolFormatter.format(milestone * 1000));
      high = Math.max(high, milestone);
      if (notices.length) rows.push({ at, markup: `<li class="floor-notice">${notices.join(' · ')}</li>` });
    }
    return rows;
  }

  let tradeAudio;
  function tradeChime() {
    if (tradeAudio?.state !== 'running' || document.hidden) return;
    const tone = tradeAudio.createOscillator(), gain = tradeAudio.createGain();
    tone.frequency.value = 880;
    const now = tradeAudio.currentTime;
    gain.gain.setValueAtTime(.035, now);
    gain.gain.exponentialRampToValueAtTime(.0001, now + .18);
    tone.connect(gain).connect(tradeAudio.destination);
    tone.start();
    tone.stop(now + .2);
  }

  const chatPanel = el('market-chat');
  const expandedKey = 'polysteven-chat-expanded';
  const widthKey = 'polysteven-chat-width';
  let activeChat;
  let expandOnDetail = storage('localStorage', expandedKey) === 'yes';

  function sizeChat(preferred = Number(storage('localStorage', widthKey))) {
    const edge = el('chat-divider');
    if (!edge) return;
    const limit = Math.max(300, Math.min(560, window.innerWidth - 700));
    const width = Math.round(Math.max(300, Math.min(limit, preferred || window.innerWidth * .3)));
    document.body.style.setProperty('--chat-width', width + 'px');
    edge.setAttribute('aria-valuemax', limit);
    edge.setAttribute('aria-valuenow', width);
    edge.setAttribute('aria-valuetext', width + ' pixels');
    if (activeChat?.current()) activeChat.resize();
    redraw();
  }

  function bindChatDivider() {
    const edge = el('chat-divider');
    const save = () => storage('localStorage', widthKey, edge.getAttribute('aria-valuenow'));
    edge.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      edge.setPointerCapture(e.pointerId);
    });
    edge.addEventListener('pointermove', e => {
      if (edge.hasPointerCapture(e.pointerId)) sizeChat(window.innerWidth - e.clientX);
    });
    edge.addEventListener('lostpointercapture', save);
    edge.addEventListener('keydown', e => {
      const width = Number(edge.getAttribute('aria-valuenow'));
      const next = { ArrowLeft: width + 20, ArrowRight: width - 20, Home: 300, End: 560 }[e.key];
      if (!next) return;
      e.preventDefault();
      sizeChat(next);
      save();
    });
    edge.addEventListener('dblclick', () => {
      storage('localStorage', widthKey, '');
      sizeChat();
    });
    sizeChat();
  }

  function closeChat(remember = false) {
    if (!activeChat) return;
    const id = activeChat.id;
    activeChat = undefined;
    chatPanel.hidden = true;
    chatPanel.replaceChildren();
    if (remember) {
      expandOnDetail = false;
      storage('localStorage', expandedKey, '');
    }
    refreshChatButtons();
    redraw();
    if (remember) {
      const trigger = [...document.querySelectorAll('[data-chat]')].find(button => button.dataset.chat === id);
      trigger?.focus({ preventScroll: true });
    }
  }

  function toggleChat(event) {
    if (!event || waiting) return;
    if (activeChat?.id === event.id) return closeChat(true);
    expandOnDetail = true;
    storage('localStorage', expandedKey, 'yes');
    if (window.innerWidth < 1024 && window.location.hash !== eventLink(event)) {
      window.location.hash = eventLink(event);
      return;
    }
    openChat(event);
    el('chat-close').focus({ preventScroll: true });
    if (window.innerWidth < 1024) chatPanel.scrollIntoView({ block: 'nearest' });
  }

  function openChat(event) {
    if (!event) return;
    const id = event.id;
    snapshot.chats ||= {};
    const preview = snapshot.chats[id] || { count: 0, latest: [] };
    const compose = snapshot.user ? `<form id="chat-form">
      <div class="chat-compose"><textarea name="text" class="field" aria-label="Public message" placeholder="Write a public message…" maxlength="400" rows="1" required></textarea>
      <button type="submit" class="button primary">Send</button></div></form>` :
      '<button type="button" class="button primary" id="chat-signin">Sign in to post</button>';
    chatPanel.innerHTML = `<div id="chat-divider" role="separator" aria-orientation="vertical" tabindex="0"
        aria-label="Resize chat" aria-valuemin="300" title="Drag or use arrow keys to resize. Double-click to reset."></div>
      <div class="chat-top"><h2 id="chat-title"><i class="dot" id="floor-status" aria-hidden="true"></i>Trading floor</h2>
        <button type="button" class="close" id="trade-audio" aria-label="Trade sounds" aria-pressed="false" title="Trade sounds" ${window.AudioContext ? '' : 'hidden'}>
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M3 9h4l5-4v14l-5-4H3z"/><path class="muted-sound" d="m16 10 5 5m0-5-5 5"/><path class="active-sound" d="M16 8q4 4 0 8m3-11q7 7 0 14"/></svg></button>
        <button type="button" class="close" id="chat-close" aria-label="Close chat">×</button></div>
      <p class="chat-event">${html(event.title)}</p>
      <div id="floor-ticker">${floorTicker(event)}</div>
      <div class="chat-filters" role="group" aria-label="Trading floor filter">
        <button type="button" class="filter" aria-pressed="true" data-feed="all">All</button>
        <button type="button" class="filter" aria-pressed="false" data-feed="chat">Chat</button>
        <button type="button" class="filter" aria-pressed="false" data-feed="trades">Trades</button>
      </div>
      <div id="chat-thread" tabindex="0" aria-label="Public messages">
        <button type="button" class="button" id="chat-older" hidden>Load earlier messages</button>
        <ol id="chat-list" aria-live="polite"></ol>
        <p class="chat-empty muted" id="chat-empty">No messages yet. Start the conversation.</p>
      </div>
      <div class="chat-footer"><p id="chat-error" class="form-error" role="alert"></p>
        <button type="button" class="button" id="chat-retry" hidden>Retry</button>${compose}</div>`;
    chatPanel.hidden = false;
    el('chat-close').addEventListener('click', () => { if (!waiting) closeChat(true); });
    bindChatDivider();
    const thread = el('chat-thread'), list = el('chat-list'), older = el('chat-older');
    const error = el('chat-error'), retry = el('chat-retry'), form = el('chat-form');
    const current = () => thread.isConnected && Boolean(snapshot);
    const atBottom = () => thread.scrollHeight - thread.scrollTop - thread.clientHeight < 30;
    let messages = preview.latest, start = preview.count - messages.length, mode = 'all';
    const sound = el('trade-audio');
    sound.addEventListener('click', async () => {
      const enable = sound.getAttribute('aria-pressed') !== 'true';
      if (enable) {
        try {
          tradeAudio ||= new window.AudioContext();
          await tradeAudio.resume();
        } catch {
          announce('This browser could not enable trade sounds.');
          return;
        }
      }
      sound.setAttribute('aria-pressed', String(enable));
    });
    function connection(ok) {
      if (!current()) return;
      const dot = el('floor-status');
      dot.classList.toggle('offline', !ok);
      dot.title = !live ? 'Demo' : ok ? 'Connected · updates about every 20 seconds' : 'Update delayed';
    }
    let loading = false, sending = false, sequence = 0;
    const markRead = () => {
      if (mode === 'trades' || !current() || document.hidden || modal.open || !atBottom()) return;
      const bounds = thread.getBoundingClientRect();
      if (bounds.bottom <= 0 || bounds.bottom > window.innerHeight + 1) return;
      const count = start + messages.length;
      const key = chatReadKey(id);
      if (Number(storage('localStorage', key) || 0) === count) return;
      storage('localStorage', key, String(count));
      refreshChatButtons();
    };
    function showThread(scroll = 'bottom', after = null) {
      const oldHeight = thread.scrollHeight, top = thread.scrollTop;
      const rows = mode === 'chat' ? [] : floorTrades(event, after);
      if (mode !== 'trades') {
        const badges = speakerBadges(event);
        for (const message of messages) rows.push({ at: message.at, markup: chatRow(message, badges) });
      }
      rows.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      let day = '';
      list.innerHTML = rows.map(row => {
        const next = floorDay.format(new Date(row.at));
        const header = day === next ? '' : `<li class="floor-day">${next} · PST</li>`;
        day = next;
        return header + row.markup;
      }).join('');
      const empty = el('chat-empty');
      empty.hidden = rows.length > 0;
      empty.textContent = mode === 'trades' ? 'No trades yet.' : 'No messages yet. Start the conversation.';
      older.hidden = !start || mode === 'trades';
      if (scroll === 'bottom') thread.scrollTop = thread.scrollHeight;
      else thread.scrollTop = scroll === 'earlier' ? top + thread.scrollHeight - oldHeight : top;
      markRead();
    }

    function applyPage(page, sent = false, after = null) {
      const pinned = sent || atBottom();
      const overlap = start + messages.length - page.start;
      if (page.start < start || overlap < 0 || overlap > page.messages.length) {
        messages = page.messages;
        start = page.start;
      } else {
        messages = messages.slice(0, page.start - start).concat(page.messages);
      }
      snapshot.chats[id] = { count: page.count, latest: messages.slice(-3) };
      showThread(pinned ? 'bottom' : 'stay', after);
      refreshChatButtons();
    }

    function sync(nextEvent) {
      if (!nextEvent) return closeChat();
      const after = event.log?.[0]?.at || '';
      const changed = JSON.stringify(event.log) !== JSON.stringify(nextEvent.log) ||
        JSON.stringify(event.bettors) !== JSON.stringify(nextEvent.bettors);
      event = nextEvent;
      const ticker = el('floor-ticker');
      ticker.innerHTML = floorTicker(event);
      if (event.log?.some(row => row.at > after && row.action === 'Added') && sound.getAttribute('aria-pressed') === 'true') tradeChime();
      if (event.log?.[0]?.at > after) ticker.querySelector('.floor-quotes').classList.add('floor-fresh');
      const latest = snapshot.chats?.[id];
      const count = start + messages.length;
      if (latest && (latest.count < count || latest.count > count + 3)) {
        if (changed) showThread(atBottom() ? 'bottom' : 'stay', after);
        load();
      } else if (latest && latest.count !== count) applyPage({ ...latest, start: latest.count - latest.latest.length, messages: latest.latest }, false, after);
      else if (changed) showThread(atBottom() ? 'bottom' : 'stay', after);
    }

    function updateComposer() {
      if (!form) return;
      const field = form.elements.text;
      field.readOnly = sending;
      const button = form.querySelector('button');
      button.disabled = sending || !field.value.trim();
      button.textContent = sending ? 'Sending…' : 'Send';
    }
    async function load(earlier = false) {
      if (!current() || sending || loading || document.hidden) return;
      const token = ++sequence;
      loading = true;
      retry.hidden = true;
      older.disabled = true;
      try {
        const page = await api('chatHistory', earlier ? { eventId: id, before: start } : { eventId: id });
        if (!current() || sequence !== token) return;
        if (earlier) {
          messages = page.messages.concat(messages);
          start = page.start;
          showThread('earlier');
        } else applyPage(page);
        connection(true);
        if (error.dataset.read) error.textContent = '';
      } catch (failure) {
        if (!current() || sequence !== token) return;
        connection(false);
        error.dataset.read = 'true';
        error.textContent = errorText(failure);
        retry.hidden = false;
      } finally {
        loading = false;
        older.disabled = false;
      }
    }
    const filters = chatPanel.querySelectorAll('[data-feed]');
    for (const button of filters) {
      button.addEventListener('click', () => {
        mode = button.dataset.feed;
        for (const item of filters) item.setAttribute('aria-pressed', String(item === button));
        (form || el('chat-signin')).hidden = mode === 'trades';
        showThread();
      });
    }
    let followLatest = true;
    thread.addEventListener('scroll', () => {
      followLatest = atBottom();
      markRead();
    });
    const resize = () => {
      if (followLatest) thread.scrollTop = thread.scrollHeight;
    };
    older.addEventListener('click', () => load(true));
    retry.addEventListener('click', () => load());
    if (form) {
      form.elements.text.addEventListener('input', updateComposer);
      form.addEventListener('submit', async e => {
        e.preventDefault();
        if (sending || waiting || !form.elements.text.value.trim()) return;
        sequence++;
        sending = true;
        waiting++;
        refreshId++;
        updateComposer();
        error.textContent = '';
        delete error.dataset.read;
        try {
          const page = await api('postChat', { eventId: id, text: form.elements.text.value });
          if (!current()) return;
          form.reset();
          applyPage(page, true);
        } catch (failure) {
          error.textContent = errorText(failure);
        } finally {
          sending = false;
          waiting--;
          if (current()) updateComposer();
        }
      });
    } else el('chat-signin').addEventListener('click', () => openSignIn('', id));
    connection(true);
    showThread();
    updateComposer();
    activeChat = { id, userId: snapshot.user?.id, current, sync, resize, connection, markRead };
    refreshChatButtons();
    load();
  }

  function marketCard(event) {
    const open = Market.status(event) === 'open';
    const labels = homeCategory(event, true) + (open ? '' : badge(event));
    return `<article class="card">${labels ? `<div class="card-top">${labels}</div>` : ''}
      <h3><a href="${eventLink(event)}">${html(event.title)}</a></h3>
      <div class="card-meta"><span>${amount(pool(event), event, true)} pool</span><span>${closingLabel(event)}</span>${chatButton(event)}</div>
      ${open ? trades(event) : `<a class="button card-link" href="${eventLink(event)}">${event.outcome ? outcomeLabel(event.outcome) + (snapshot.user ? ' · View settlement' : ' · View market') : 'View market'}</a>`}</article>`;
  }

  function featuredEvent() {
    const openEvents = snapshot.events.filter(event => Market.status(event) === 'open');
    return openEvents.find(event => event.id === featuredMarketId) || openEvents[0];
  }

  function renderCards() {
    const grid = el('market-grid');
    if (!grid) return;
    const featured = featuredEvent();
    const search = query.trim().toLowerCase();
    const counts = { all: 0, open: 0, resolved: 0 };
    const now = Date.now();
    const filtered = snapshot.events.filter(event => {
      if (search && !(event.title + ' ' + event.category).toLowerCase().includes(search)) return false;
      const status = Market.status(event, now);
      counts.all++;
      if (status in counts) counts[status]++;
      return filter === 'all' || status === filter;
    });
    for (const [key, count] of Object.entries(counts)) el('count-' + key).textContent = count;
    const showFeature = featured && filter === 'all' && !search;
    el('featured').hidden = !showFeature;
    const events = showFeature ? filtered.filter(event => event !== featured) : filtered;
    grid.innerHTML = events.length ? events.map(marketCard).join('') : showFeature ? '' :
      `<p class="empty">${snapshot.events.length ? 'No markets match these filters.' : 'No markets yet.'}</p>`;
    if (showFeature) redraw();
  }

  function renderMarkets() {
    const featured = featuredEvent();
    app.innerHTML = `<div class="intro"><h1>Open markets</h1></div>
      <div id="featured">${featured ? `<section class="hero" aria-label="Featured market"><div class="hero-copy">
        <h2><a href="${eventLink(featured)}">${html(featured.title)}</a></h2>
        <div class="hero-meta">${homeCategory(featured)}<span>${closingLabel(featured)}</span><span>${amount(pool(featured), featured, true)} pool</span>${chatButton(featured)}</div>
        ${trades(featured)}${supplyLabel(featured)}</div>${chart(featured)}</section>` : ''}</div>
      <section class="market-section" aria-labelledby="market-heading"><h2 class="section-title" id="market-heading">All markets</h2>
        <div class="market-controls"><div class="filters" role="group" aria-label="Filter by market status">
          ${[['all', 'All'], ['open', 'Open'], ['resolved', 'Resolved']].map(([value, label]) => `<button class="filter" type="button" data-filter="${value}" aria-pressed="${value === filter}">${label} <span class="count" id="count-${value}"></span></button>`).join('')}</div>
          <label class="search"><span class="search-icon" aria-hidden="true"></span><input type="search" id="search" aria-label="Search markets" placeholder="Search markets" value="${html(query)}"></label></div>
        <div class="grid" id="market-grid"></div></section>`;
    renderCards();
    el('search').addEventListener('input', event => { query = event.target.value; renderCards(); });
  }

  function betActions(event, bet, includeMarket) {
    const remove = Market.status(event) === 'open' ? `<button type="button" class="button quiet" data-remove-bet="${html(bet.id)}" data-event="${html(event.id)}">Remove bet</button>` : '';
    if (!includeMarket || !live) return remove;
    return `<div class="bet-actions">${remove}
      <form class="activity-updates" data-update-event="${html(event.id)}" aria-label="Email updates for ${html(event.title)}">
        ${updateFields(event, true)}
      </form></div>`;
  }

  function betList(items, includeMarket = false) {
    if (!items.length) return '<p class="muted">No bets yet.</p>';
    return `<ul class="list">${items.map(({ event, bet }) => `<li><div class="list-title">
      ${includeMarket ? `<a href="${eventLink(event)}"><strong>${html(event.title)}</strong></a>` :
        `<strong class="pill-${bet.side.toLowerCase()}">${bet.side === 'YES' ? 'Yes' : 'No'}</strong>`}
      <strong>${amount(bet.cents, event)}</strong></div>
      <div class="meta">${includeMarket ? (bet.side === 'YES' ? 'Yes · ' : 'No · ') : ''}${date(bet.at, true)}</div>
      ${bet.openingMicroshares != null ? `<div class="meta">${shareQuantity(bet)} opening shares</div>`
        : bet.entryPriceCents ? `<div class="meta">${shareQuantity(bet)} shares at ${amount(bet.entryPriceCents, event)} each</div>` : ''}
      ${betActions(event, bet, includeMarket)}
      </li>`).join('')}</ul>`;
  }

  function balanceList(items, showMarket = false) {
    return `<ul class="list">${items.map(({ event, row }) => {
      const canManage = (snapshot.user.admin || snapshot.user.id === row.to) && row.state !== 'paid';
      const market = eventFor(event.id) ? `<a href="${eventLink(event)}">${html(event.title)}</a>` : html(event.title);
      return `<li><div class="list-title"><strong>${html(row.fromName)} owes ${html(row.toName)}</strong>
        <strong class="balance-amount">${amount(row.cents, event)}</strong></div>
        ${showMarket ? `<div class="meta">${market}</div>` : ''}
        <div class="meta">${({ debt: 'Debt recorded', paid: 'Paid' })[row.state] || 'Outstanding'}</div>
        ${canManage ? `<button class="button" type="button" data-settlement="${html(row.id)}" data-event="${html(event.id)}">Settle balance</button>` : ''}</li>`;
    }).join('')}</ul>`;
  }

  function settlementList(event) {
    if (event.outcome === 'VOID') return '<p class="muted">The organizer voided this market. No balances are owed.</p>';
    if (!event.pools.YES || !event.pools.NO) return '<p class="muted">Only pools with bets on both sides create balances.</p>';
    if (!event.settlements.length) return '<p class="muted">You have no balances on this market.</p>';
    return balanceList(event.settlements.map(row => ({ event, row })));
  }

  function renderBalances() {
    const items = [...snapshot.events, ...(snapshot.archivedBalanceEvents || [])]
      .flatMap(event => event.settlements.map(row => ({ event, row })))
      .sort((a, b) => Number(a.row.state === 'paid') - Number(b.row.state === 'paid'));
    const description = snapshot.user.admin ? 'Balances across resolved markets.' : 'See what you owe and who owes you.';
    app.innerHTML = `<div class="intro"><div><h1>Balance ledger</h1><p>${description}</p></div></div>
      <section class="panel" aria-label="Settlement balances">${items.length ? balanceList(items, true) :
        '<p class="muted">No settlement balances yet.</p>'}</section>`;
  }

  function bettorPanel(event, organizer) {
    if (!organizer && !event.bettors) return '';
    const visible = event.showBettors === true;
    const { lists, byStake } = Market.bettorLists(event);
    const basis = event.projectsOpening ? 'Projected ownership of all 100 shares at midnight PST on January 1, 2027.'
      : byStake ? 'Share of total stake. No shares have been issued yet.'
      : event.availableMicroshares != null ? 'Ownership of all 100 shares, including any still available.'
      : 'Ownership as a percentage of all issued shares.';
    const columns = lists.map(({ side, percent, entries }) => {
      const yes = side === 'YES';
      const label = yes ? 'Yes' : 'No';
      const color = yes ? 'pill-yes' : 'pill-no';
      return `<section class="bettor-column" aria-label="${label} bettors">
        <h3 class="${color}"><span>${label}</span><span>${percent}%</span></h3>
        ${entries.length ? `<ol>${entries.map(row => `<li>
          <span class="bettor-name">${html(row.name)}</span>
          <strong class="${color}">${row.percent}%</strong>
          <span class="bettor-stake">${amount(row.cents, event)}</span>
        </li>`).join('')}</ol>` : `<p class="muted">No bets yet.</p>`}
      </section>`;
    }).join('');
    return `<section class="panel bettors" aria-labelledby="bettors-heading">
      <h2 id="bettors-heading">Bettors</h2>
      <p class="muted bettor-basis">${basis}</p>
      <div class="bettor-columns">${columns}</div>
      ${organizer ? `<div class="bettor-visibility">
        <p class="muted">${visible ? 'Visitors can see names, sides, stakes and shares.' : 'The public list is hidden.'}</p>
        <button type="button" class="button" aria-pressed="${visible}" data-bettor-visibility="${html(event.id)}">Show bettor names, sides, stakes and shares to visitors</button>
      </div>` : ''}
    </section>`;
  }

  function updateFields(event, compact = false) {
    const subscribed = snapshot.subscriptions?.includes(event.id);
    const addresses = snapshot.subscriptionEmails?.[event.id] || [];
    const status = `<div class="subscription-status ${subscribed ? 'subscribed' : ''}" role="status">
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
            <circle cx="10" cy="10" r="8.5"/>
            <path d="${subscribed ? 'm6 10 2.7 2.7 5.3-5.3' : 'M7 7l6 6M13 7l-6 6'}" stroke-linejoin="round" stroke-linecap="round"/>
          </svg><span>${subscribed ? 'Subscribed' : 'Not subscribed'}</span>
          ${subscribed && addresses.length ? `<span class="subscription-email">${html(addresses.join(', '))}</span>` : ''}
        </div>`;
    const input = `<input class="field" type="email" name="email" placeholder="you@example.com"
      aria-label="Email address" value="${html(snapshot.user ? snapshot.savedEmail : '')}"
      maxlength="254" autocomplete="email" inputmode="email" required>`;
    return `${!compact || subscribed ? status : ''}
        ${subscribed ? '' : compact ? input : `<label>Email address${input}</label>`}
        <p class="form-error" role="alert"></p>
        <button type="submit" class="button ${subscribed ? 'quiet' : 'primary'}">${subscribed ? 'Unsubscribe' : 'Subscribe'}</button>`;
  }

  function updatesPanel(event) {
    return `<section class="panel updates" aria-labelledby="updates-heading">
      <h2 id="updates-heading">Email updates</h2>
      <form id="event-updates" class="form">${updateFields(event)}</form>
    </section>`;
  }

  function editingEmail(input) {
    return input && (document.activeElement === input || input.value !== input.defaultValue);
  }

  function syncActivityUpdates(event) {
    // Multiple bets share one subscription. Preserve drafts for other markets.
    app.querySelectorAll('.activity-updates').forEach(form => {
      const input = form.elements.email;
      if (form.dataset.updateEvent === event.id) {
        form.innerHTML = updateFields(event, true);
      } else if (input && !editingEmail(input)) {
        input.value = input.defaultValue = snapshot.savedEmail || '';
      }
    });
  }

  function bindUpdates(event, form = el('event-updates')) {
    requestSubmit(form, async fields => {
      if (waiting > 1) throw new Error('Please wait for the previous change to finish.');
      const subscribe = fields.has('email');
      const email = subscribe ? String(fields.get('email')).trim() : '';
      if (subscribe && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error('Enter a valid email address.');
      }
      if (!snapshot.user && !storage('localStorage', guestUpdatesKey)) {
        storage('localStorage', guestUpdatesKey, newId().replace(/-/g, ''));
        if (!storage('localStorage', guestUpdatesKey)) throw new Error('Enable browser storage or sign in to manage updates.');
      }
      const button = form.querySelector('button[type=submit]');
      const label = button.textContent;
      button.textContent = subscribe ? 'Subscribing…' : 'Unsubscribing…';
      try {
        const result = await api('setSubscription', { eventId: event.id, subscribe, email });
        snapshot.subscriptions = result.subscriptions;
        snapshot.subscriptionEmails = result.subscriptionEmails;
        snapshot.savedEmail = result.savedEmail;
        if (window.location.hash === '#activity') {
          syncActivityUpdates(event);
          form.querySelector('button[type=submit]')?.focus({ preventScroll: true });
        } else if (window.location.hash === eventLink(event)) {
          render();
          el('event-updates')?.querySelector('button').focus({ preventScroll: true });
        }
        announce(subscribe ? 'Subscribed to email updates.' : 'Unsubscribed from email updates.');
      } finally {
        button.textContent = label;
      }
    });
  }

  function renderDetail(event) {
    if (!event) {
      app.innerHTML = '<a class="breadcrumb" href="#markets">Markets</a><h1>Market unavailable</h1>';
      return;
    }
    const state = Market.status(event);
    const result = { YES: 'Yes', NO: 'No', VOID: 'Voided' }[event.outcome];
    const user = snapshot.user;
    const limits = limitSummary(event);
    const bets = (event.myBets || []).slice().reverse().map(bet => ({ event, bet }));
    el('event-heading').innerHTML = `<a class="breadcrumb" href="#markets">Markets</a>
      <div class="detail-heading"><div class="card-top">${icon(event)}<span class="category">${categoryLabel(event)}</span>${badge(event)}</div>
        <h1>${html(event.title)}</h1><div class="hero-meta"><span>${state === 'open' ? 'Closes' : 'Closed'} ${date(event.closesAt, true)}</span>
        <span>${amount(pool(event), event)} pool</span><span>${event.bettorCount} ${event.bettorCount === 1 ? 'bettor' : 'bettors'}</span></div></div>
      ${chatButton(event, true)}`;
    app.innerHTML = `<div class="detail"><div class="stack"><section class="panel"><h2>Pool history</h2>${chart(event, 'detail-chart')}</section>
        <section class="panel"><h2>Resolution rules</h2><p class="rules muted">${html(event.rules)}</p></section>
        ${bettorPanel(event, user?.admin)}
        ${event.outcome && user ? `<section class="panel"><h2>${practice(event) ? 'Practice settlement' : 'Settlement'}</h2>${settlementList(event)}</section>` : ''}</div>
        <div class="stack"><section class="panel">
          ${state === 'resolved' ? `<h2 class="result-heading">Result</h2>
            <p class="result-value" data-outcome="${html(event.outcome)}">${html(result)}</p>`
            : `<h2>${state === 'open' ? 'Place a bet' : 'Betting closed'}</h2>`}
          ${state === 'open' ? trades(event) + `<p class="muted">${event.entryPrices
            ? 'The entry price determines how many shares you get. Payouts depend on your winning shares and the final share-priced pool.'
            : 'The percentages show how the pool is split. The final payout depends on the pool at closing.'}</p>` : ''}
          ${state === 'resolved' ? '' : supplyLabel(event)}
          ${state === 'open' && limits ? `<p class="muted">${html(limits)}</p>` : ''}
          ${state === 'open' && user?.admin ? `<button class="button" type="button" data-edit-limits="${html(event.id)}">Edit bet limits</button>` : ''}
          ${state === 'closed' ? `<p class="muted">The organizer can now confirm the outcome.</p>
            ${user?.admin ? `<button class="button primary" type="button" data-resolve="${html(event.id)}">Resolve market</button>` : ''}` : ''}
        </section>
          ${user ? `<section class="panel"><h2>Your bets</h2>${betList(bets)}</section>` : ''}
          ${live ? updatesPanel(event) : ''}</div></div>`;
    if (live) bindUpdates(event);
  }

  function renderActivity() {
    const items = snapshot.events.flatMap(event => event.myBets.map(bet => ({ event, bet })))
      .sort((a, b) => b.bet.at.localeCompare(a.bet.at));
    const balances = snapshot.events.filter(event => event.settlements.some(row => row.from === snapshot.user.id || row.to === snapshot.user.id));
    app.innerHTML = `<div class="intro"><div><h1>My activity</h1><p>Your bets and settlement balances.</p></div></div>
      <section class="panel"><h2>Your bets</h2>${betList(items, true)}</section>
      <section class="panel"><h2>Your balances</h2>${balances.length ? `<ul class="list">${balances.map(event => {
        const own = event.settlements.filter(row => row.from === snapshot.user.id || row.to === snapshot.user.id);
        return `<li><div class="list-title"><a href="${eventLink(event)}"><strong>${html(event.title)}</strong></a></div>
          <div class="meta">${own.filter(row => row.state !== 'paid').length} outstanding · ${own.filter(row => row.state === 'paid').length} paid</div></li>`;
      }).join('')}</ul>` : '<p class="muted">No settlement balances yet.</p>'}</section>`;
    app.querySelectorAll('.activity-updates').forEach(form => bindUpdates(eventFor(form.dataset.updateEvent), form));
  }

  function limitSummary(event) {
    return [
      event.minBetCents && `Minimum ${amount(event.minBetCents, event)}`,
      event.maxBetCents && `Maximum ${amount(event.maxBetCents, event)}`
    ].filter(Boolean).join(' · ');
  }

  function render() {
    if (!snapshot) return;
    slugs = marketSlugs(snapshot.events);
    displayedStatuses = marketStatuses();
    const route = window.location.hash.slice(1);
    el('event-heading').replaceChildren();
    let detail;
    const user = snapshot.user;
    const page = ['activity', 'balances'].includes(route) ? route : 'markets';
    el('main-nav').hidden = false;
    document.querySelectorAll('[data-nav]').forEach(link => {
      if (link.dataset.nav === page) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    const memberAction = live
      ? '<button class="button" id="invite-friend" type="button">Invite</button>'
      : '<span class="mode"><i class="dot"></i>Demo mode</span>';
    el('header-tools').innerHTML = user ? memberAction + profileDropdown(user)
      : '<button class="button primary" id="sign-in" type="button">Sign in</button>';
    el('footer-mode').textContent = live ? 'Google Sheets' : 'Sample markets · saved in this browser';
    if (!user && page !== 'markets') {
      const title = page === 'activity' ? 'My activity' : 'Balance ledger';
      app.innerHTML = `<section class="panel signin"><h1>${title}</h1>
        <p class="muted">Enter your invite code to view your ${page === 'activity' ? 'bets' : 'balances'}.</p>${signinForm()}</section>`;
      requestSubmit(el('signin'), fields => signIn(String(fields.get('invite')).trim()));
    } else if (page === 'activity') renderActivity();
    else if (page === 'balances') renderBalances();
    else if (route.startsWith('market/')) {
      let key = '';
      try { key = decodeURIComponent(route.slice(7)); } catch { /* Ignore malformed market links. */ }
      const slug = marketAliases.get(key) || key;
      detail = eventFor(key) || snapshot.events.find(event => slugs.get(event.id) === slug);
      // Replace legacy IDs and previous names without adding a history entry.
      if (detail && window.location.hash !== eventLink(detail)) {
        window.history.replaceState(window.history.state, '', eventLink(detail));
      }
      renderDetail(detail);
    } else renderMarkets();
    const target = detail && expandOnDetail ? detail :
      (!route.startsWith('market/') && page === 'markets' && activeChat ? eventFor(activeChat.id) : null);
    if (!target) closeChat();
    else if (activeChat?.id !== target.id || activeChat.userId !== user?.id) openChat(target);
    else activeChat.sync(target);
    redraw();
  }

  function showModal(title, contents) {
    modal.innerHTML = `<div class="modal-head"><h2 id="modal-title">${html(title)}</h2>
      <button class="close" type="button" aria-label="Close dialog">×</button></div>${contents}`;
    modal.querySelector('.close').addEventListener('click', () => { if (!waiting) modal.close(); });
    if (!modal.open) modal.showModal();
  }

  function onSuccess(message, event) {
    modal.close();
    if (event && window.location.hash !== eventLink(event)) window.location.hash = eventLink(event);
    render();
    announce(message);
  }

  function confirmRemoval(event, id) {
    const bet = event?.myBets?.find(item => item.id === id);
    if (!bet || Market.status(event) !== 'open') return;
    const shares = Market.hasShares(bet) ? ` and release ${shareQuantity(bet)} shares` : '';
    showModal('Remove bet?', `<form class="form" id="remove-bet">
      <p>${html(event.title)}</p>
      <p>This will remove your ${amount(bet.cents, event)} ${bet.side === 'YES' ? 'Yes' : 'No'} bet${shares}. The removal will appear in the event log.</p>
      <p class="form-error" role="alert"></p>
      <button type="submit" class="button no">Confirm removal</button>
      <button type="button" class="button quiet" id="keep-bet">Keep bet</button>
    </form>`);
    el('keep-bet').addEventListener('click', () => { if (!waiting) modal.close(); });
    requestSubmit(el('remove-bet'), async () => {
      snapshot = await api('removeBet', { eventId: event.id, id });
      onSuccess('Bet removed.');
    });
  }

  const hkdStops = [1000, 5000, 10000, 15000, 20000];

  function stakeControls(input, minimum, maximum) {
    const up = el('stake-up');
    const down = el('stake-down');
    const stops = hkdStops.filter(cents => cents >= minimum && cents <= maximum);
    const descending = stops.slice().reverse();
    function bindArrow(button, direction, findTarget) {
      const target = () => findTarget(Market.parseStake(input.value) ?? 0);
      const sync = () => {
        const next = target();
        button.disabled = next === undefined;
        button.title = button.disabled ? direction + ' unavailable' : direction + ' to HKD ' + (next / 100).toFixed(2);
        button.setAttribute('aria-label', button.title);
      };
      button.addEventListener('click', () => {
        const next = target();
        if (waiting || next === undefined) return;
        input.value = (next / 100).toFixed(2);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      input.addEventListener('input', sync);
      sync();
    }
    bindArrow(up, 'Increase', current => stops.find(cents => cents > current));
    bindArrow(down, 'Decrease', current => descending.find(cents => cents < current));
    input.addEventListener('keydown', e => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      (e.key === 'ArrowUp' ? up : down).click();
    });
  }

  function openBet(event, side, stake = '', updates = { checked: true }) {
    if (!event || Market.status(event) !== 'open') return;
    if (!snapshot.user || (pagesSite && !session)) return promptToJoin(event, side, stake);
    const requestId = newId();
    const limits = limitSummary(event);
    const entryPriceCents = event.entryPrices?.[side];
    const capacity = stakeCapacity(event, side);
    const minimum = event.minBetCents || 1;
    const maximum = Math.min(capacity, event.maxBetCents ?? Infinity);
    if (maximum < minimum) return onSuccess('Too few shares remain for the minimum bet.', event);
    const hkd = event.currency === 'HKD';
    const initial = stake || (hkd ? (Math.max(minimum, Math.min(maximum, 5000)) / 100).toFixed(2) : '');
    const offerUpdates = live && !snapshot.subscriptions?.includes(event.id);
    showModal('Bet ' + (side === 'YES' ? 'Yes' : 'No'), `<p class="muted dialog-text">${html(event.title)}</p>
      <form class="form" id="bet-form" novalidate><div class="stake-field">
        <label for="stake-amount">${practice(event) ? 'Stake in points' : 'Stake in ' + html(event.currency)}</label>
        <div class="stake-row">
          <input class="field" id="stake-amount" name="amount" required type="text" inputmode="decimal" placeholder="0.00"
            value="${html(initial)}" autocomplete="off" maxlength="15" ${limits ? 'aria-describedby="bet-limits"' : ''} autofocus>
          ${hkd ? `<button type="button" class="button" id="stake-up" aria-label="Increase stake">
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 13l6-6 6 6"/></svg></button>
          <button type="button" class="button" id="stake-down" aria-label="Decrease stake">
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 7l6 6 6-6"/></svg></button>` : ''}
        </div>
      </div>
        ${limits ? `<p class="form-note muted" id="bet-limits">${html(limits)}</p>` : ''}
        ${Number.isFinite(capacity) ? `<p class="form-note">Available at this price · up to ${amount(maximum, event)}</p>` : ''}
        ${entryPriceCents ? `<p class="form-note">${amount(entryPriceCents, event)} per share · <output id="bet-shares"></output></p>
          <p class="form-note muted">Your share count is locked when the bet is accepted. Winnings depend on the final share-priced pool.</p>` : ''}
        ${offerUpdates ? `<div class="bet-updates">
          <label><input type="checkbox" name="subscribe" ${updates.checked ? 'checked' : ''}> Subscribe to event updates</label>
          <input class="field" type="email" name="email" aria-label="Email address for event updates"
            placeholder="Email address (optional)" value="${html(updates.email ?? snapshot.savedEmail)}"
            maxlength="254" autocomplete="email" inputmode="email">
        </div>` : ''}
        <p class="form-error" role="alert"></p><button class="button primary" type="submit">Place bet</button></form>`);
    const form = el('bet-form');
    const input = form.elements.amount;
    if (hkd) {
      stakeControls(input, minimum, maximum);
      if (!stake) input.select();
    }
    if (entryPriceCents) {
      const preview = () => {
        const cents = Market.parseStake(input.value);
        el('bet-shares').textContent = cents ? shareQuantity({ cents, entryPriceCents }) + ' shares' : 'Enter a stake';
      };
      input.addEventListener('input', preview);
      preview();
    }
    requestSubmit(form, async values => {
      const cents = Market.parseStake(values.get('amount'));
      if (!cents) throw new Error('Enter a positive amount with up to two decimal places.');
      if (cents > capacity) throw new Error('Your stake exceeds the available shares.');
      if (cents < minimum || cents > maximum) throw new Error('Enter a stake within the market’s bet limits.');
      const signup = { checked: values.has('subscribe'), email: String(values.get('email') || '').trim() };
      const subscribe = signup.checked && signup.email !== '';
      if (subscribe && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signup.email)) {
        throw new Error('Enter a valid email address or uncheck Subscribe.');
      }
      try {
        snapshot = await api('bet', { id: requestId, eventId: event.id, side, cents, entryPriceCents,
          ...(subscribe ? { subscriptionEmail: signup.email } : {}) });
      } catch (error) {
        if (sessionExpired(error) && snapshot && !snapshot.user && !modal.open) {
          return promptToJoin(event, side, values.get('amount'));
        }
        const message = errorText(error);
        if (message !== Market.ENTRY_PRICE_CHANGED && message !== Market.SUPPLY_CHANGED) throw error;
        snapshot = await api('state');
        const latest = eventFor(event.id);
        if (!latest || Market.status(latest) !== 'open') return onSuccess('This market is closed for betting.', latest);
        openBet(latest, side, values.get('amount'), signup);
        if (modal.open) el('bet-form').querySelector('.form-error').textContent = message;
        return;
      }
      let message = 'Bet recorded.';
      if (subscribe) {
        message = snapshot.subscriptions?.includes(event.id) ? 'Bet recorded. Subscribed to event updates.'
          : 'Bet recorded. Email signup failed. You can subscribe under Email updates.';
      }
      if (snapshot.subscriptionUnavailable) {
        message = 'Bet recorded. Refresh to check your email subscription.';
      }
      onSuccess(message, event);
    });
  }

  function openBetLimits(event) {
    if (!event || !snapshot.user?.admin || Market.status(event) !== 'open') return;
    const value = cents => cents == null ? '' : (cents / 100).toFixed(2);
    showModal('Edit bet limits', `<p class="muted dialog-text">${html(event.title)}</p>
      <form class="form" id="bet-limits-form">
        <label>Minimum per bet<input class="field" name="min" type="text" inputmode="decimal" maxlength="15"
          value="${value(event.minBetCents)}" autocomplete="off" autofocus></label>
        <label>Maximum per bet<input class="field" name="max" type="text" inputmode="decimal" maxlength="15"
          value="${value(event.maxBetCents)}" autocomplete="off"></label>
        <p class="form-note muted">Amounts are in ${practice(event) ? 'practice points' : event.currency}. Leave a field blank to clear that limit.</p>
        <p class="form-error" role="alert"></p>
        <button class="button primary" type="submit">Save bet limits</button>
      </form>`);
    requestSubmit(el('bet-limits-form'), async fields => {
      const limits = Market.betLimitsFromUnits(fields.get('min'), fields.get('max'));
      snapshot = await api('setBetLimits', { eventId: event.id, ...limits });
      onSuccess('Bet limits updated.');
    });
  }

  function openResolve(event, outcome = '') {
    if (!event || !snapshot.user.admin || Market.status(event) !== 'closed') return;
    showModal('Resolve market', `<p class="muted dialog-text">${html(event.title)}</p><form class="form" id="resolve-form">
      <p class="rules">${html(event.rules)}</p>
      <label>Outcome<select class="field" name="outcome" required><option value="">Choose an outcome</option><option value="YES">Yes wins</option><option value="NO">No wins</option><option value="VOID">Void market</option></select></label>
      <p class="form-error" role="alert"></p><button class="button primary" type="submit">Preview settlement</button></form>`);
    const form = el('resolve-form');
    form.elements.outcome.value = outcome;
    requestSubmit(form, async values => {
      const preview = await api('previewResolution', { eventId: event.id, outcome: values.get('outcome') });
      showResolutionPreview(event, preview);
    });
  }

  function showResolutionPreview(event, preview) {
    const rows = preview.settlements;
    showModal('Review settlement', `<form class="form" id="confirm-resolution">
      <p><strong>${outcomeLabel(preview.outcome)}</strong></p>
      ${rows.length ? `<ul class="list" aria-label="Proposed balances">${rows.map(row => `<li class="list-title">
        <span>${html(row.fromName)} to ${html(row.toName)}</span><strong>${amount(row.cents, event)}</strong></li>`).join('')}</ul>` :
        '<p class="muted">This outcome creates no balances.</p>'}
      <p class="form-note muted">Confirming publishes the result and locks the outcome.</p>
      <p class="form-error" role="alert"></p><div class="settle-buttons">
      <button class="button primary" type="submit">Confirm outcome</button><button class="button" id="change-outcome" type="button">Change outcome</button></div></form>`);
    el('change-outcome').addEventListener('click', () => { if (!waiting) openResolve(event, preview.outcome); });
    requestSubmit(el('confirm-resolution'), async () => {
      snapshot = await api('resolve', { eventId: event.id, outcome: preview.outcome });
      onSuccess('Market resolved.', event);
    });
  }

  function openSettlement(event, id) {
    const row = event?.settlements.find(item => item.id === id);
    if (!row || row.state === 'paid' || (!snapshot.user.admin && row.to !== snapshot.user.id)) return;
    const balance = amount(row.cents, event);
    const paymentRequest = ['CAD', 'USD'].includes(event.currency);
    const venmo = event.currency === 'USD';
    const service = venmo ? 'Venmo' : 'Interac e-Transfer';
    // Apps Script's HTML rewriter can interpret slashes in inline URLs as comments.
    const requestUrl = 'https:' + '/'.repeat(2) + (venmo ? 'venmo.com/' :
      'www.interac.ca/en/how-to-use/interac-e-transfer/how-to-use-interac-e-transfer-request-money/');
    const requestAction = venmo ? 'Open Venmo' : 'Interac instructions';
    showModal(practice(event) ? 'Settle practice balance' : 'Settle balance', `<p class="dialog-text"><strong>${html(row.fromName)}</strong> owes <strong>${html(row.toName)}</strong> ${balance}.</p>
      <div class="settle-buttons">
        ${paymentRequest ? `<button class="button" type="button" id="show-request">Request via ${service}</button>` : ''}
        ${row.state !== 'debt' ? '<button class="button" type="button" data-state="debt">Record debt</button>' : ''}
        <button class="button" type="button" data-state="paid">Mark paid</button>
      </div>
      <p class="form-error" id="settlement-error" role="alert"></p><div id="payment-details" class="payment-details" hidden></div>`);
    const details = el('payment-details');
    el('show-request')?.addEventListener('click', () => {
      details.hidden = false;
      details.innerHTML = `<p class="muted">${live ?
        (venmo ? 'The payee can enter these details in Venmo’s Pay or Request flow.' :
          'The payee can enter these details in their bank’s Interac e-Transfer Request Money flow.') :
        'This is a sample payment request for demo data.'}</p>
        <label>Request details<textarea class="field" id="request-text" readonly></textarea></label>
        <div class="settle-buttons"><button class="button" type="button" id="copy-request">Copy details</button>
        ${live ? `<a class="button" href="${requestUrl}" target="_blank" rel="noopener noreferrer">${requestAction}</a>` : ''}</div>`;
      el('request-text').value = [row.fromName, balance, 'PolySteven · ' + event.title].join('\n');
      el('copy-request').addEventListener('click', async () => {
        const field = el('request-text');
        field.focus();
        field.select();
        try {
          if (navigator.clipboard) await navigator.clipboard.writeText(field.value);
          else if (!document.execCommand('copy')) throw new Error('Copy unavailable');
          el('copy-request').textContent = 'Copied';
        } catch { el('copy-request').textContent = 'Text selected'; }
      });
    });
    modal.querySelectorAll('[data-state]').forEach(button => button.addEventListener('click', async () => {
      const choices = [...modal.querySelectorAll('[data-state]')];
      choices.forEach(item => { item.disabled = true; });
      const error = el('settlement-error');
      error.textContent = '';
      waiting++;
      refreshId++;
      try {
        snapshot = await api('settle', { eventId: event.id, transferId: id, state: button.dataset.state });
        onSuccess(button.dataset.state === 'debt' ? 'Debt recorded.' : 'Balance marked paid.');
      } catch (failure) {
        error.textContent = errorText(failure);
        choices.forEach(item => { item.disabled = false; });
      } finally { waiting--; }
    }));
  }

  // Start the write during the click, even on browsers that require a user
  // gesture before the server has finished generating the link.
  async function copyInvite(result) {
    try {
      if (navigator.clipboard?.write && window.ClipboardItem) {
        const data = result.then(({ link }) => new Blob([link], { type: 'text/plain' }));
        data.catch(() => {}); // The API error is displayed in the form.
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': data })]);
      } else {
        const { link } = await result;
        await navigator.clipboard.writeText(link);
      }
      return true;
    } catch { return false; }
  }

  function openInvite() {
    if (!live || !snapshot?.user || waiting) return;
    showModal('Invite a friend', `<form class="form" id="invite-form">
      <label>Nickname<input class="field" name="name" required maxlength="60" autocomplete="off" autofocus></label>
      <p class="form-error" role="alert"></p>
      <button class="button primary" type="submit">Invite</button></form>`);
    const form = el('invite-form');
    form.elements.name.focus();
    requestSubmit(form, async fields => {
      const name = String(fields.get('name')).trim();
      if (!name) throw new Error('Enter a nickname.');
      const button = form.querySelector('button[type=submit]');
      button.textContent = 'Creating invite…';
      form.elements.name.readOnly = true;
      const result = api('inviteMember', { name });
      const copied = copyInvite(result);
      try {
        const friend = await result;
        showModal('Invite for ' + friend.name, `<div class="form">
          <div class="invite-result">
            <span id="link-label">Private sign-in link</span>
            <div class="invite-row" role="group" aria-labelledby="link-label">
              <span id="invite-link">${html(friend.link)}</span>
              <button type="button" id="copy-invite" aria-label="Copy link" title="Copy link">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                  <rect x="8" y="8" width="13" height="13" rx="2.5"/>
                  <path d="M15.5 5V4.5A2.5 2.5 0 0 0 13 2H4.5A2.5 2.5 0 0 0 2 4.5V13a2.5 2.5 0 0 0 2.5 2.5H5" stroke-linecap="round"/>
                </svg>
              </button>
            </div>
            <p class="form-note" id="copy-status" role="status">Copying link…</p>
          </div>
        </div>`);
        const field = el('invite-link');
        const status = el('copy-status');
        const selectLink = () => window.getSelection()?.selectAllChildren(field);
        const report = success => {
          status.textContent = success ? 'Link copied to clipboard.' : 'Select and copy the link manually.';
          if (!success && field.isConnected) selectLink();
        };
        el('copy-invite').addEventListener('click', async () => {
          try {
            if (navigator.clipboard) await navigator.clipboard.writeText(friend.link);
            else {
              selectLink();
              if (!document.execCommand('copy')) throw new Error();
            }
            report(true);
          } catch { report(false); }
        });
        copied.then(report);
      } finally {
        form.elements.name.readOnly = false;
        button.textContent = 'Invite';
      }
    });
  }

  function profileDropdown(user) {
    return `<div class="profile-wrap">
      <button class="avatar" id="profile" type="button" aria-label="Account for ${html(user.name)}"
        aria-controls="profile-panel" aria-expanded="false">${html(initials(user.name))}</button>
      <section class="profile-panel" id="profile-panel" aria-labelledby="profile-name" hidden>
        <div class="modal-head"><h2 id="profile-name">${html(user.name)}</h2>
          <button type="button" class="close" id="profile-close" aria-label="Close account">×</button></div>
        <p class="dialog-text muted">${user.admin ? 'Market organizer' : 'Participant'} · ${live ? 'Google Sheets' : 'Demo account'}</p>
        ${live ? `<div class="settle-buttons">
          <button class="button primary" id="profile-invite" type="button">Invite a friend</button>
          <button class="button" id="sign-out" type="button">Sign out</button>
        </div>` : ''}
      </section>
    </div>`;
  }

  function setProfileOpen(open, restoreFocus = false) {
    const panel = el('profile-panel');
    if (!panel) return;
    panel.hidden = !open;
    const trigger = el('profile');
    trigger.setAttribute('aria-expanded', String(open));
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }

  async function signOut() {
    const current = session;
    if (cookieSite) {
      const button = el('sign-out');
      button.disabled = true;
      try {
        await remote('', 'signOut');
        clearSession();
      } catch (error) {
        announce(errorText(error));
        button.disabled = false;
      }
      return;
    }
    clearSession();
    if (current) remote(current, 'signOut').catch(() => {});
  }

  async function toggleBettorVisibility(event, button) {
    if (!event || !snapshot.user?.admin || waiting) return;
    const showBettors = !event.showBettors;
    button.disabled = true;
    waiting++;
    refreshId++;
    try {
      snapshot = await api('setBettorVisibility', { eventId: event.id, showBettors });
      render();
      if (window.location.hash === eventLink(event)) app.querySelector('[data-bettor-visibility]')?.focus();
      announce(showBettors ? 'Bettor names, sides, stakes and shares are public.' : 'The public bettor list is hidden.');
    } catch (error) {
      button.disabled = false;
      announce(errorText(error));
    } finally {
      waiting--;
    }
  }

  el('market-main').addEventListener('click', click => {
    const button = click.target.closest('button');
    if (!button) return;
    const data = button.dataset;
    if (data.chat) toggleChat(eventFor(data.chat));
    if (data.bet) openBet(eventFor(data.bet), data.side);
    if (data.removeBet) confirmRemoval(eventFor(data.event), data.removeBet);
    if (data.resolve) openResolve(eventFor(data.resolve));
    if (data.bettorVisibility) toggleBettorVisibility(eventFor(data.bettorVisibility), button);
    if (data.editLimits) openBetLimits(eventFor(data.editLimits));
    if (data.settlement) {
      const event = eventFor(data.event) || snapshot.archivedBalanceEvents?.find(item => item.id === data.event);
      openSettlement(event, data.settlement);
    }
    if (data.filter) {
      filter = data.filter;
      app.querySelectorAll('[data-filter]').forEach(item => item.setAttribute('aria-pressed', String(item.dataset.filter === filter)));
      renderCards();
    }
  });
  el('header-tools').addEventListener('click', event => {
    if (waiting) return;
    if (event.target.closest('#sign-in')) openSignIn();
    if (event.target.closest('#invite-friend')) openInvite();
    if (event.target.closest('#profile')) setProfileOpen(el('profile-panel').hidden);
    if (event.target.closest('#profile-close')) setProfileOpen(false, true);
    if (event.target.closest('#profile-invite')) {
      setProfileOpen(false, true);
      openInvite();
    }
    if (event.target.closest('#sign-out')) signOut();
  });
  function dismissOutsideProfile(event) {
    if (el('profile-panel')?.hidden === false && !event.target.closest('.profile-wrap')) setProfileOpen(false);
  }
  window.addEventListener('pointerdown', dismissOutsideProfile);
  window.addEventListener('focusin', dismissOutsideProfile);
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || modal.open || waiting) return;
    if (el('profile-panel')?.hidden === false) setProfileOpen(false, true);
    else if (activeChat) closeChat(true);
  });
  modal.addEventListener('click', event => {
    if (event.target === modal && !waiting) modal.close();
  });
  modal.addEventListener('cancel', event => { if (waiting) event.preventDefault(); });
  window.addEventListener('resize', () => activeChat ? sizeChat() : redraw());
  const hasInvite = () => siteApi && /^#invite(?:\/|$)/.test(window.location.hash);
  window.addEventListener('hashchange', () => {
    closeChat();
    if (hasInvite()) {
      // Isolate a new account from an in-flight form submission.
      if (waiting) window.location.reload();
      else start();
      return;
    }
    render();
    window.scrollTo(0, 0);
    el('market-main').focus({ preventScroll: true });
  });
  window.addEventListener('storage', event => {
    if (snapshot && event.key?.startsWith('polysteven-chat-read:')) refreshChatButtons();
    if (event.key === sessionKey && session && event.oldValue === session && event.newValue !== session) {
      clearSession();
    }
  });

  function editingPage() {
    return el('profile-panel')?.hidden === false || document.activeElement === el('search') ||
      Array.from(document.querySelectorAll('#event-updates input, .activity-updates input')).some(editingEmail);
  }

  async function refresh() {
    if (!snapshot || !live || waiting || modal.open || document.hidden || editingPage()) return;
    const id = ++refreshId;
    try {
      const next = await api('state');
      if (id !== refreshId || waiting || modal.open || editingPage()) return;
      const changed = JSON.stringify(next) !== JSON.stringify(snapshot);
      snapshot = next;
      if (changed) render();
      activeChat?.connection(true);
    } catch { activeChat?.connection(false); }
  }

  function marketStatuses() {
    return snapshot.events.map(event => Market.status(event)).join(',');
  }

  async function start() {
    if (!live || siteApi) {
      const id = ++refreshId;
      if (pagesSite) session = storage('sessionStorage', sessionKey) || storage('localStorage', sessionKey) || '';
      let inviteError = '';
      if (hasInvite()) {
        const code = window.location.hash.slice('#invite/'.length);
        window.history.replaceState(null, '', '#markets');
        modal.close();
        snapshot = undefined;
        el('header-tools').replaceChildren();
        el('event-heading').replaceChildren();
        app.innerHTML = '<p class="loading">Signing you in…</p>';
        try {
          if (!/^fc_[a-f0-9]{32}$/.test(code)) throw new Error('Enter a valid invite code.');
          await signIn(code, id);
          announce('Signed in as ' + snapshot.user.name);
          return;
        } catch (error) {
          if (id !== refreshId) return;
          inviteError = /valid invite code|invite code is invalid/.test(errorText(error))
            ? 'This link is invalid or has been revoked. Ask the organizer for a new link.'
            : 'Couldn’t verify this link. Reopen it to try again.';
        }
      }
      const activeSession = session;
      try {
        const next = await (siteApi ? remote(activeSession, 'state') : api('state'));
        if (id !== refreshId || activeSession !== session) return;
        snapshot = next;
        render();
        if (inviteError) {
          const current = snapshot.user ? ' You’re still signed in as ' + snapshot.user.name + '.' : '';
          openSignIn(inviteError + current);
        }
      } catch (error) {
        if (id !== refreshId || activeSession !== session) return;
        if (pagesSite && activeSession && sessionExpired(error)) return clearSession(errorText(error));
        app.innerHTML = `<section class="panel signin"><h1>Couldn’t load markets</h1>
          <p class="muted" role="alert">${html(errorText(error))}</p><button class="button primary" id="retry-signin" type="button">Try again</button></section>`;
        el('retry-signin').addEventListener('click', start);
      }
      return;
    }
    const legacyInvite = storage('sessionStorage', legacyInviteKey);
    session = storage('sessionStorage', sessionKey) || storage('localStorage', sessionKey) || '';
    if (!legacyInvite && !session) return renderSignin();
    el('main-nav').hidden = true;
    app.innerHTML = '<p class="loading">Loading markets…</p>';
    const activeSession = session;
    try {
      if (legacyInvite) await signIn(legacyInvite);
      else {
        const next = await remote(activeSession, 'state');
        if (session !== activeSession) return;
        snapshot = next;
        render();
      }
    } catch (error) {
      if (session !== activeSession) return;
      const message = errorText(error);
      if (sessionExpired(error) || /invite code is invalid|Enter a valid invite code/.test(message)) return clearSession(message);
      app.innerHTML = `<section class="panel signin"><h1>Couldn’t load markets</h1>
        <p class="muted" role="alert">${html(message)}</p><button class="button primary" id="retry-signin" type="button">Try again</button></section>`;
      el('retry-signin').addEventListener('click', start);
    }
  }
  if (live) {
    let marketTick = false;
    window.setInterval(() => {
      marketTick = !marketTick;
      if (activeChat || !marketTick) refresh();
    }, 20000);
  }
  window.setInterval(() => {
    if (!activeChat?.current() || document.hidden) return;
    activeChat.markRead();
  }, 1000);
  window.setInterval(() => {
    if (snapshot && !waiting && !modal.open && displayedStatuses !== marketStatuses() && !editingPage()) render();
  }, 5000);
  start();
})();
