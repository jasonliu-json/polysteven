const Market = (() => {
  const LIMIT = 10;
  const MAX_POOL = 99999999999999;
  const SIDES = ['YES', 'NO'];
  const CATEGORIES = ['Technology', 'Sports', 'Culture', 'Business', 'Community', 'Other'];

  function status(event, now = Date.now()) {
    if (event.outcome) return 'resolved';
    return Date.parse(event.closesAt) <= now ? 'closed' : 'open';
  }

  function parseStake(value) {
    const match = /^\d{1,12}(\.\d{1,2})?$/.exec(String(value).trim());
    if (!match) return null;
    const [whole, fraction = ''] = match[0].split('.');
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    return cents > 0 ? cents : null;
  }

  function checkBet(event, bet, now = Date.now()) {
    if (!event || status(event, now) !== 'open') throw new Error('This market is closed for betting.');
    if (event.invalidLimits) throw new Error('The organizer needs to correct the market’s bet limits.');
    if (!SIDES.includes(bet.side)) throw new Error('Choose Yes or No.');
    if (!Number.isSafeInteger(bet.cents) || bet.cents < 1) {
      throw new Error('Enter a positive stake with up to two decimal places.');
    }
    const unit = event.currency === 'PTS' ? 'points' : event.currency;
    if (event.minBetCents && bet.cents < event.minBetCents) {
      throw new Error(`The minimum per bet is ${(event.minBetCents / 100).toFixed(2)} ${unit}.`);
    }
    if (event.maxBetCents && bet.cents > event.maxBetCents) {
      throw new Error(`The maximum per bet is ${(event.maxBetCents / 100).toFixed(2)} ${unit}.`);
    }
    if (event.bets.reduce((sum, item) => sum + item.cents, bet.cents) > MAX_POOL) {
      throw new Error('The amount exceeds the maximum this ledger can store.');
    }
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(String(bet.id))) throw new Error('Invalid bet reference.');
  }

  function eventFields(input, now = Date.now()) {
    const title = String(input.title || '').trim();
    const rules = String(input.rules || '').trim();
    const closes = Date.parse(input.closesAt);
    if (title.length < 8 || title.length > 110) throw new Error('Use 8 to 110 characters for the market question.');
    if (!rules || rules.length > 700) throw new Error('Add resolution rules of up to 700 characters.');
    if (!CATEGORIES.includes(input.category)) throw new Error('Choose a category.');
    if (!['HKD', 'CAD', 'USD', 'PTS'].includes(input.currency)) throw new Error('Choose HKD, CAD, USD or practice points.');
    if (!Number.isFinite(closes) || closes <= now) throw new Error('Choose a closing date in the future.');
    return { title, rules, category: input.category, currency: input.currency, closesAt: new Date(closes).toISOString() };
  }

  function totals(bets) {
    const pools = { YES: 0, NO: 0 };
    bets.forEach(bet => { pools[bet.side] += bet.cents; });
    return pools;
  }

  function history(bets) {
    const pools = { YES: 0, NO: 0 };
    const ordered = bets.slice().sort((a, b) => a.at.localeCompare(b.at));
    const points = [];
    ordered.forEach((bet, index) => {
      pools[bet.side] += bet.cents;
      if (ordered[index + 1]?.at !== bet.at) {
        points.push({ at: bet.at, value: 100 * pools.YES / (pools.YES + pools.NO) });
      }
    });
    // Keep payload sizes bounded while retaining the first and most recent points.
    const size = Math.min(48, points.length);
    if (size < 2) return points;
    return Array.from({ length: size }, (_, i) => points[Math.round(i * (points.length - 1) / (size - 1))]);
  }

  function settlements(event) {
    if (!SIDES.includes(event.outcome)) return [];
    const winningStakes = Object.create(null);
    const net = Object.create(null);
    let losingPool = 0;
    let winningPool = 0;
    for (const bet of event.bets) {
      if (bet.side === event.outcome) {
        winningPool += bet.cents;
        winningStakes[bet.userId] = (winningStakes[bet.userId] || 0) + bet.cents;
      } else {
        losingPool += bet.cents;
        net[bet.userId] = (net[bet.userId] || 0) - bet.cents;
      }
    }
    if (!winningPool || !losingPool) return [];

    // Allocate every cent, then offset each user's positions on both sides.
    const shares = Object.keys(winningStakes).map(id => {
      const product = BigInt(winningStakes[id]) * BigInt(losingPool);
      const pool = BigInt(winningPool);
      return { id, cents: Number(product / pool), remainder: Number(product % pool) };
    }).sort((a, b) => b.remainder - a.remainder || a.id.localeCompare(b.id));
    const remaining = losingPool - shares.reduce((sum, share) => sum + share.cents, 0);
    shares.forEach(({ id, cents }, i) => { net[id] = (net[id] || 0) + cents + Number(i < remaining); });

    const ids = Object.keys(net).sort();
    const debtors = ids.filter(id => net[id] < 0);
    const creditors = ids.filter(id => net[id] > 0);
    const transfers = [];
    let debtor = 0;
    let creditor = 0;
    while (debtor < debtors.length && creditor < creditors.length) {
      const from = debtors[debtor];
      const to = creditors[creditor];
      const cents = Math.min(-net[from], net[to]);
      transfers.push({ id: from + ':' + to, from, to, cents });
      net[from] += cents;
      net[to] -= cents;
      if (!net[from]) debtor++;
      if (!net[to]) creditor++;
    }
    return transfers;
  }

  function settlementRows(event, user, names) {
    return settlements(event).filter(transfer => user.admin || transfer.from === user.id || transfer.to === user.id)
      .map(transfer => ({
        ...transfer, fromName: names.get(transfer.from) || 'Former member',
        toName: names.get(transfer.to) || 'Former member',
        state: event.ledger[transfer.id] || ''
      }));
  }

  function marketSummary(event, names, organizer = false) {
    const stakes = new Map();
    for (const bet of event.bets) {
      stakes.set(bet.userId, (stakes.get(bet.userId) || 0) + bet.cents);
    }
    const summary = {
      id: event.id, title: event.title, category: event.category, closesAt: event.closesAt,
      rules: event.rules, currency: event.currency, outcome: event.outcome,
      minBetCents: event.minBetCents ?? null, maxBetCents: event.maxBetCents ?? null,
      pools: totals(event.bets), history: history(event.bets),
      bettorCount: stakes.size
    };
    const showBettors = event.showBettors !== false;
    if (showBettors || organizer) {
      summary.bettors = [...stakes].map(([id, cents]) => ({ name: names.get(id), cents }))
        .filter(({ name }) => typeof name === 'string' && name.trim())
        .sort((first, second) => first.name.localeCompare(second.name));
    }
    if (organizer) summary.showBettors = showBettors;
    return summary;
  }

  function browse(events, users = []) {
    const names = new Map(users.map(person => [person.id, person.name]));
    return { user: null, events: events.map(event => marketSummary(event, names)) };
  }

  function publicState(data, userId) {
    const user = data.users.find(person => person.id === userId);
    if (!user) throw new Error('Your invite code is invalid.');
    const names = new Map(data.users.map(person => [person.id, person.name]));
    return {
      user: { id: user.id, name: user.name, admin: user.admin },
      archivedBalanceEvents: (data.archivedEvents || []).flatMap(event => {
        const balances = settlementRows(event, user, names);
        return balances.length ? [{ id: event.id, title: event.title, currency: event.currency, settlements: balances }] : [];
      }),
      events: data.events.map(event => ({
        ...marketSummary(event, names, user.admin),
        myBets: event.bets.filter(bet => bet.userId === user.id).map(({ id, side, cents, at }) => ({ id, side, cents, at })),
        settlements: settlementRows(event, user, names)
      }))
    };
  }

  function betLimits(input) {
    const { minBetCents, maxBetCents } = input;
    const isLimit = amount => amount === null || (Number.isSafeInteger(amount) && amount > 0 && amount <= MAX_POOL);
    if (!isLimit(minBetCents) || !isLimit(maxBetCents)) throw new Error('Enter positive bet limits with up to two decimal places.');
    if (minBetCents !== null && maxBetCents !== null && minBetCents > maxBetCents) {
      throw new Error('The minimum must be at or below the maximum.');
    }
    return { minBetCents, maxBetCents };
  }

  function betLimitsFromUnits(min, max) {
    const toCents = value => String(value ?? '').trim() ? parseStake(value) ?? undefined : null;
    return betLimits({ minBetCents: toCents(min), maxBetCents: toCents(max) });
  }

  function apply(data, person, action, input, now = Date.now()) {
    const event = data.events.find(item => item.id === input.eventId);
    if (action === 'bet') {
      if (!event) throw new Error('This market is unavailable.');
      const bet = { id: input.id, side: input.side, cents: input.cents, userId: person.id, at: new Date(now).toISOString() };
      const previous = event.bets.find(item => item.id === bet.id);
      if (previous) {
        if (previous.userId === bet.userId && previous.side === bet.side && previous.cents === bet.cents) return null;
        throw new Error('This bet reference has already been used.');
      }
      checkBet(event, bet, now);
      return { event, bet };
    }
    if (action === 'settle') {
      const balanceEvent = event || data.archivedEvents?.find(item => item.id === input.eventId);
      const transfer = balanceEvent && settlements(balanceEvent).find(item => item.id === input.transferId);
      if (!transfer || (!person.admin && transfer.to !== person.id)) {
        throw new Error('Only the recipient or organizer can update this settlement.');
      }
      const previous = balanceEvent.ledger[transfer.id];
      if (previous === 'paid') return null;
      if (!['debt', 'paid'].includes(input.state)) throw new Error('Choose a valid settlement status.');
      if (previous === input.state) return null;
      return { event: balanceEvent, transfer, state: input.state };
    }
    if (action === 'create') {
      throw new Error('Create markets from the PolySteven menu in Google Sheets.');
    }
    if (!person.admin) throw new Error('Only the organizer can manage markets.');
    if (action === 'setBetLimits') {
      if (!event) throw new Error('This market is unavailable.');
      if (status(event, now) !== 'open') throw new Error('Betting is closed for this market.');
      const limits = betLimits(input);
      if (!event.invalidLimits && (event.minBetCents ?? null) === limits.minBetCents &&
          (event.maxBetCents ?? null) === limits.maxBetCents) return null;
      return { event, ...limits };
    }
    if (action === 'setBettorVisibility') {
      if (!event) throw new Error('This market is unavailable.');
      if (typeof input.showBettors !== 'boolean') throw new Error('Choose whether to show bettor names and amounts.');
      if ((event.showBettors !== false) === input.showBettors) return null;
      return { event, showBettors: input.showBettors };
    }
    if (action === 'resolve') {
      if (!event) throw new Error('This market is unavailable.');
      if (event.outcome && event.outcome === input.outcome) return null;
      if (status(event, now) !== 'closed') throw new Error('Resolve a market after betting closes.');
      if (![...SIDES, 'VOID'].includes(input.outcome)) throw new Error('Choose Yes, No or Void.');
      return { event, outcome: input.outcome };
    }
    throw new Error('Unknown action.');
  }

  function previewResolution(data, person, input, now = Date.now()) {
    const change = apply(data, person, 'resolve', input, now);
    if (!change) throw new Error('This market is already resolved.');
    const event = { ...change.event, outcome: change.outcome };
    const names = new Map(data.users.map(user => [user.id, user.name]));
    return { outcome: event.outcome, settlements: settlementRows(event, person, names) };
  }

  return { LIMIT, CATEGORIES, status, parseStake, betLimitsFromUnits, eventFields, apply, previewResolution, publicState, browse };
})();
