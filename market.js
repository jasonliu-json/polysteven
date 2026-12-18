const Market = (() => {
  const LIMIT = 10;
  const FEATURED_ID = '56fe9a9a-25ab-4348-af22-08301666ebe9';
  const FEATURED_SHARES = 100;
  const SHARE_SCALE = 1000000;
  const SUPPLY_CHANGED = 'There are too few shares left. Review the available amount.';
  const MAX_POOL = 99999999999999;
  const ENTRY_PRICING_START = Date.parse('2027-01-01T00:00:00-08:00');
  const ENTRY_PRICE_CHANGED = 'The entry price changed. Review the latest quote.';
  const OPENING_STAKE_CENTS = 10000;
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

  function entryPrices(pools) {
    const yes = Math.round(100 * (pools.YES + OPENING_STAKE_CENTS) /
      (pools.YES + pools.NO + 2 * OPENING_STAKE_CENTS));
    const yesPrice = Math.min(99, Math.max(1, yes));
    return { YES: yesPrice, NO: 100 - yesPrice };
  }

  function pricedShares(bet) {
    if (bet.openingMicroshares != null) return BigInt(bet.openingMicroshares);
    return BigInt(bet.cents) * BigInt(SHARE_SCALE) / BigInt(bet.entryPriceCents);
  }

  function hasShares(bet) {
    return bet.openingMicroshares != null || bet.entryPriceCents != null;
  }

  // Allocate integer units by largest remainder, breaking ties by stable ID.
  function splitUnits(weights, units) {
    const total = [...weights.values()].reduce((sum, weight) => sum + weight, BigInt(0));
    if (!total) return new Map();
    const parts = [...weights].map(([id, weight]) => {
      const product = weight * BigInt(units);
      return { id, amount: Number(product / total), remainder: product % total };
    }).sort((a, b) => a.remainder === b.remainder ? a.id.localeCompare(b.id) : (a.remainder > b.remainder ? -1 : 1));
    const extra = units - parts.reduce((sum, part) => sum + part.amount, 0);
    return new Map(parts.map(({ id, amount }, i) => [id, amount + Number(i < extra)]));
  }

  function openingPlan(event) {
    const weights = new Map(), byPerson = new Map();
    // Include later removals when reconstructing the midnight snapshot.
    for (const bet of [...event.bets, ...(event.removedBets || [])]) {
      if (Date.parse(bet.at) >= ENTRY_PRICING_START ||
          (bet.removedAt && Date.parse(bet.removedAt) < ENTRY_PRICING_START)) continue;
      const cents = BigInt(bet.cents);
      weights.set(bet.userId, (weights.get(bet.userId) || BigInt(0)) + cents);
      if (!byPerson.has(bet.userId)) byPerson.set(bet.userId, new Map());
      byPerson.get(bet.userId).set(bet.id, cents);
    }
    // Round once per bettor, then divide their shares across their original bets.
    const people = splitUnits(weights, FEATURED_SHARES * SHARE_SCALE);
    const bets = new Map();
    for (const [id, units] of people) {
      for (const [key, amount] of splitUnits(byPerson.get(id), units)) bets.set(key, String(amount));
    }
    return { people, bets };
  }

  function activateOpening(event, now) {
    if (event.id !== FEATURED_ID || now < ENTRY_PRICING_START ||
        Date.parse(event.closesAt) <= ENTRY_PRICING_START) return [];
    const eligible = [...event.bets, ...(event.removedBets || [])].filter(bet =>
      !hasShares(bet) && Date.parse(bet.at) < ENTRY_PRICING_START &&
      (!bet.removedAt || Date.parse(bet.removedAt) >= ENTRY_PRICING_START));
    if (!eligible.length || event.outcome) return [];
    const { bets } = openingPlan(event);
    for (const bet of eligible) bet.openingMicroshares = bets.get(bet.id);
    return eligible;
  }

  function availableShares(event) {
    let remaining = BigInt(FEATURED_SHARES * SHARE_SCALE);
    for (const bet of event.bets) {
      if (hasShares(bet)) remaining -= pricedShares(bet);
    }
    return remaining;
  }

  function maxStakeForShares(microshares, price) {
    return Number(BigInt(microshares) * BigInt(price) / BigInt(SHARE_SCALE));
  }

  function eventLog(event, names, showDetails) {
    const entries = [];
    function record(bet, at, action) {
      const entry = { at, action };
      if (showDetails) {
        entry.name = names.get(bet.userId) || 'Former member';
        entry.side = bet.side;
        if (action !== 'Allocated') entry.cents = bet.cents;
        if (bet.entryPriceCents != null) {
          entry.entryPriceCents = bet.entryPriceCents;
          entry.microshares = pricedShares(bet).toString();
        }
        if (action !== 'Added' && bet.openingMicroshares != null) entry.microshares = bet.openingMicroshares;
      }
      entries.push(entry);
    }
    for (const bet of [...event.bets, ...(event.removedBets || [])]) {
      record(bet, bet.at, 'Added');
      if (bet.openingMicroshares != null) record(bet, new Date(ENTRY_PRICING_START).toISOString(), 'Allocated');
      if (bet.removedAt) record(bet, bet.removedAt, 'Removed');
    }
    return entries.sort((a, b) => b.at.localeCompare(a.at));
  }

  function recordBetChange(event, bet) {
    if (!bet.removedAt) {
      event.bets.push(bet);
      return;
    }
    event.bets = event.bets.filter(item => item.id !== bet.id);
    if (!event.removedBets) event.removedBets = [];
    event.removedBets.push(bet);
  }

  function history(bets, removedBets = []) {
    const pools = { YES: 0, NO: 0 };
    const ordered = bets.slice();
    for (const bet of removedBets) {
      ordered.push(bet, { at: bet.removedAt, side: bet.side, cents: -bet.cents });
    }
    ordered.sort((a, b) => a.at.localeCompare(b.at));
    const points = [];
    let previous = null;
    ordered.forEach((bet, index) => {
      pools[bet.side] += bet.cents;
      if (ordered[index + 1]?.at === bet.at) return;
      const total = pools.YES + pools.NO;
      if (!total) { previous = null; return; }
      const value = 100 * pools.YES / total;
      points.push({ at: bet.at, value, change: previous === null ? null : value - previous });
      previous = value;
    });
    // Keep payload sizes bounded while retaining the first and most recent points.
    const size = Math.min(48, points.length);
    if (size < 2) return points;
    return Array.from({ length: size }, (_, i) => points[Math.round(i * (points.length - 1) / (size - 1))]);
  }

  function allocatePool(bets, outcome, net, weight) {
    const winners = new Map();
    const zero = BigInt(0);
    let totalWeight = zero;
    let losingPool = 0;
    for (const bet of bets) {
      if (bet.side !== outcome) { losingPool += bet.cents; continue; }
      const shareWeight = weight(bet);
      totalWeight += shareWeight;
      winners.set(bet.userId, (winners.get(bet.userId) || zero) + shareWeight);
    }
    if (!totalWeight || !losingPool) return;

    // Allocate every cent, then offset each user's positions on both sides.
    for (const [id, cents] of splitUnits(winners, losingPool)) net[id] = (net[id] || 0) + cents;
    for (const bet of bets) {
      if (bet.side !== outcome) net[bet.userId] = (net[bet.userId] || 0) - bet.cents;
    }
  }

  function settlements(event) {
    if (!SIDES.includes(event.outcome)) return [];
    const net = Object.create(null);
    allocatePool(event.bets.filter(bet => !hasShares(bet)), event.outcome, net, bet => BigInt(bet.cents));
    allocatePool(event.bets.filter(hasShares), event.outcome, net, pricedShares);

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

  function marketSummary(event, names, organizer, now, speakerKey) {
    activateOpening(event, now);
    const projectsOpening = event.id === FEATURED_ID && !event.outcome && now < ENTRY_PRICING_START &&
      Date.parse(event.closesAt) > ENTRY_PRICING_START;
    const showBettors = event.showBettors !== false;
    const projections = projectsOpening && (showBettors || organizer) ? openingPlan(event) : null;
    const positions = new Map();
    for (const bet of event.bets) {
      const position = positions.get(bet.userId) || { cents: 0, microshares: BigInt(0), sides: new Map() };
      const holding = position.sides.get(bet.side) || { cents: 0, microshares: BigInt(0) };
      const units = hasShares(bet) ? pricedShares(bet) : BigInt(0);
      holding.cents += bet.cents;
      holding.microshares += projections ? BigInt(projections.bets.get(bet.id) || 0) : units;
      position.sides.set(bet.side, holding);
      position.cents += bet.cents;
      position.microshares += units;
      positions.set(bet.userId, position);
    }
    const pools = totals(event.bets);
    const summary = {
      id: event.id, title: event.title, category: event.category, closesAt: event.closesAt,
      rules: event.rules, currency: event.currency, outcome: event.outcome,
      minBetCents: event.minBetCents ?? null, maxBetCents: event.maxBetCents ?? null,
      pools, history: history(event.bets, event.removedBets),
      bettorCount: positions.size
    };
    if (now >= ENTRY_PRICING_START && status(event, now) === 'open') summary.entryPrices = entryPrices(pools);
    if (event.id === FEATURED_ID && Date.parse(event.closesAt) > ENTRY_PRICING_START && now >= ENTRY_PRICING_START) {
      summary.availableMicroshares = availableShares(event).toString();
    }
    if (projectsOpening) summary.projectsOpening = true;
    summary.log = eventLog(event, names, showBettors || organizer);
    if (showBettors || organizer) {
      summary.bettors = [...positions].map(([id, position]) => ({
        ...(showBettors && speakerKey ? { speaker: speakerKey(event.id, id) } : {}),
        name: names.get(id) || 'Former member', sides: SIDES.filter(side => position.sides.has(side)),
        holdings: [...position.sides].map(([side, holding]) => ({
          side, cents: holding.cents, microshares: holding.microshares.toString()
        })),
        cents: position.cents, microshares: position.microshares.toString(),
        ...(projections ? { projectedMicroshares: String(projections.people.get(id)) } : {})
      }))
        .filter(({ name }) => typeof name === 'string' && name.trim())
        .sort((first, second) => first.name.localeCompare(second.name));
    }
    if (organizer) summary.showBettors = showBettors;
    return summary;
  }

  // Compare exact quantities before rounding. Both columns use the same denominator.
  function bettorLists(event) {
    const rows = (event.bettors || []).flatMap(bettor =>
      (bettor.holdings || []).map(holding => ({ ...holding, name: bettor.name, speaker: bettor.speaker })));
    const issued = rows.reduce((sum, row) => sum + BigInt(row.microshares), BigInt(0));
    const fixed = event.projectsOpening || event.availableMicroshares != null;
    const byStake = !fixed && !issued;
    const weight = row => BigInt(byStake ? row.cents : row.microshares);
    const total = fixed ? BigInt(FEATURED_SHARES * SHARE_SCALE) :
      byStake ? BigInt(event.pools.YES + event.pools.NO) : issued;
    const percent = units => total ? Number((units * BigInt(1000) + total / BigInt(2)) / total) / 10 : 0;
    const lists = SIDES.map(side => {
      const entries = rows.filter(row => row.side === side)
        .sort((a, b) => weight(a) === weight(b) ? a.name.localeCompare(b.name) : weight(a) > weight(b) ? -1 : 1);
      return {
        side, percent: percent(entries.reduce((sum, row) => sum + weight(row), BigInt(0))),
        entries: entries.map(row => ({ ...(row.speaker ? { speaker: row.speaker } : {}), name: row.name, cents: row.cents, percent: percent(weight(row)) }))
      };
    });
    return { byStake, lists };
  }

  function browse(events, users = [], now = Date.now(), speakerKey) {
    const names = new Map(users.map(person => [person.id, person.name]));
    return { user: null, events: events.map(event => marketSummary(event, names, false, now, speakerKey)) };
  }

  function publicState(data, userId, now = Date.now(), speakerKey) {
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
        ...marketSummary(event, names, user.admin, now, speakerKey),
        myBets: event.bets.filter(bet => bet.userId === user.id).map(({ id, side, cents, at, entryPriceCents, openingMicroshares }) => ({
          id, side, cents, at, entryPriceCents, openingMicroshares
        })),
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
    if (event) activateOpening(event, now);
    if (action === 'bet') {
      if (!event) throw new Error('This market is unavailable.');
      const bet = { id: input.id, side: input.side, cents: input.cents, userId: person.id, at: new Date(now).toISOString() };
      const previous = event.bets.find(item => item.id === bet.id) ||
        event.removedBets?.find(item => item.id === bet.id);
      const requestedPrice = input.entryPriceCents ?? null;
      if (previous) {
        if (previous.userId === bet.userId && previous.side === bet.side && previous.cents === bet.cents &&
            (previous.entryPriceCents ?? null) === requestedPrice) return null;
        throw new Error('This bet reference has already been used.');
      }
      checkBet(event, bet, now);
      const price = now >= ENTRY_PRICING_START ? entryPrices(totals(event.bets))[bet.side] : null;
      if (requestedPrice !== price) throw new Error(ENTRY_PRICE_CHANGED);
      if (price !== null) {
        bet.entryPriceCents = price;
        if (event.id === FEATURED_ID && pricedShares(bet) > availableShares(event)) {
          throw new Error(SUPPLY_CHANGED);
        }
      }
      return { event, bet };
    }
    if (action === 'removeBet') {
      if (!event) throw new Error('This market is unavailable.');
      const owned = bet => bet.id === input.id && bet.userId === person.id;
      if (event.removedBets?.some(owned)) return null;
      const bet = event.bets.find(owned);
      if (!bet) throw new Error('You can only remove your own bets.');
      if (status(event, now) !== 'open') throw new Error('Betting is closed for this market.');
      return { event, bet: { ...bet, removedAt: new Date(now).toISOString() } };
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
      if (typeof input.showBettors !== 'boolean') throw new Error('Choose whether to show bettor names, stakes and shares.');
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

  return { FEATURED_ID, FEATURED_SHARES, SUPPLY_CHANGED, maxStakeForShares, recordBetChange, activateOpening, hasShares, bettorLists,
    LIMIT, CATEGORIES, ENTRY_PRICING_START, ENTRY_PRICE_CHANGED, status, parseStake, betLimitsFromUnits,
    eventFields, apply, previewResolution, publicState, browse, pricedShares };
})();
