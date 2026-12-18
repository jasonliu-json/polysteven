const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');

const app = vm.createContext({ SpreadsheetApp: { flush() {} } });
vm.runInContext(fs.readFileSync('apps-script/Code.gs', 'utf8'), app);
app.digest_ = key => crypto.createHash('sha256').update(key).digest('hex');
const rows = [];
const events = [['a', 'First event'], ['b', 'Second event']];
const sheet = {
  getLastRow: () => rows.length + 1,
  getRange: (row, col, height, width) => {
    assert.equal(width, 4);
    return { getValues: () => rows.map(r => r.slice(0, width)) };
  },
  appendRow: row => rows.push(row),
  deleteRow: row => rows.splice(row - 2, 1)
};
const index = { getLastRow: () => events.length + 1, getRange: () => ({ getValues: () => events }) };
const people = [['alice', ''], ['bob', '']];
const participants = {
  getRange(row, col) {
    if (row === 'G1') return { getValue: () => 'Email' };
    assert.ok(col === 1 || col === 7);
    const cells = people[row - 2];
    return {
      getValue: () => cells[col === 1 ? 0 : 1],
      setValue: value => { assert.equal(col, 7); cells[1] = value.replace(/^'/, ''); }
    };
  }
};
const book = { getSheetByName: name => ({ Events: index, Subscriptions: sheet, Participants: participants })[name] };
app.eventIndexLayout_ = () => ({ columns: { id: 1, title: 2 }, width: 2 });
app.makeTab_ = (book, name) => book.getSheetByName(name);
const guestKey = 'a'.repeat(32);
const alice = { id: 'alice', sheetRow: 2 }, bob = { id: 'bob', sheetRow: 3 };
const form = { eventId: 'a', email: 'test+one@example.invalid', subscribe: true };
const submit = (user, options) => app.setSubscription_(book, user, { ...form, ...options });
const state = (user, key) => JSON.parse(JSON.stringify(app.subscriptionState_(book, user, { guestKey: key })));
const status = (user, key) => state(user, key).subscriptions;
assert.throws(() => submit(null), /Invalid subscription/);
assert.throws(() => submit(alice, { eventId: 'missing' }), /no longer available/);
for (const email of ['', 'x@', 'a@b', 'a..b@c.com', 'a@b.c,d@e.f', 'x@y.z\nBcc:a@x.com']) {
  assert.throws(() => submit(alice, { email }), /valid email/);
}
const result = submit(null, { guestKey });
assert.deepEqual(JSON.parse(JSON.stringify(result)), { subscriptions: ['a'], subscriptionEmails: { a: [form.email] } });
submit(null, { guestKey });
assert.equal(rows.length, 1);
assert.ok(!JSON.stringify(rows).includes(guestKey));
assert.deepEqual(status(null, guestKey), ['a']);
assert.deepEqual(status(null, 'b'.repeat(32)), []);
assert.deepEqual(status(null), []);
const memberEmail = 'member@example.invalid';
submit(alice, { eventId: 'b', userId: 'bob', email: memberEmail });
assert.deepEqual(state(alice).subscriptionEmails, { b: [memberEmail] });
assert.deepEqual(state(null, guestKey).subscriptionEmails, { a: [form.email] });
assert.deepEqual(state(null, 'b'.repeat(32)).subscriptionEmails, {});
assert.deepEqual(state(null), { subscriptions: [] });
assert.deepEqual(state(bob).subscriptionEmails, {});
assert.deepEqual(state(alice, guestKey).subscriptionEmails, { b: [memberEmail] });
assert.equal(state(alice).savedEmail, memberEmail);
assert.equal(state(bob, guestKey).savedEmail, '');
assert.equal(people[1][1], '');
assert.equal(state(null, guestKey).savedEmail, undefined);
assert.throws(() => state({ id: 'alice', sheetRow: 3 }), /Participant changed/);
const alternate = 'alternate@example.invalid';
submit(alice, { guestKey, email: alternate, sheetRow: 3 });
assert.equal(state(alice).savedEmail, alternate);
assert.deepEqual(state(alice).subscriptionEmails, { a: [alternate], b: [memberEmail] });
assert.deepEqual(state(null, guestKey).subscriptionEmails, { a: [form.email] });
submit(alice, { guestKey, subscribe: false });
assert.equal(state(alice).savedEmail, memberEmail);
assert.deepEqual(status(null, guestKey), ['a']);
assert.deepEqual(status(alice), ['b']);
assert.deepEqual(status(bob), []);
assert.deepEqual(status(alice, guestKey), ['b']);
submit(bob, { subscribe: false, eventId: 'b' });
assert.deepEqual(status(alice), ['b']);
const removed = submit(null, { guestKey, subscribe: false });
assert.equal(JSON.stringify(removed).includes(form.email), false);
assert.deepEqual(status(null, guestKey), []);
assert.deepEqual(status(alice), ['b']);
submit(alice, { eventId: 'b', subscribe: false });
submit(alice, { eventId: 'b', subscribe: false });
assert.equal(rows.length, 0);
assert.equal(state(alice).savedEmail, '');
assert.equal(state(bob).savedEmail, '');

// A single opt-out clears even legacy duplicate rows and same-browser guest
// duplicates. Identical addresses owned by other accounts or browsers stay private.
const otherGuest = 'c'.repeat(32);
submit(alice);
submit(alice);
assert.equal(rows.length, 1);
rows.push([...rows[0]], ['a', 'alice', form.email.toUpperCase()]);
submit(null, { guestKey, email: form.email.toUpperCase() });
submit(null, { guestKey: otherGuest });
submit(bob);
submit(alice, { eventId: 'b' });
assert.deepEqual(state(alice).subscriptionEmails.a, [form.email]);
submit(alice, { subscribe: false, guestKey });
assert.deepEqual(status(alice), ['b']);
assert.deepEqual(status(null, guestKey), []);
assert.deepEqual(status(null, otherGuest), ['a']);
assert.deepEqual(status(bob), ['a']);
assert.equal(rows.length, 3);

// Sorting the sheet, a stale participant cell and repeated use of the same
// email must not override the newest remaining signup timestamp.
rows.length = 0;
rows.push(['b', 'alice', alternate, '2026-11-20T00:00:00-08:00'],
  ['c', 'alice', memberEmail, '2026-11-15T00:00:00-08:00'],
  ['a', 'alice', alternate, '2026-10-20T00:00:00-08:00']);
people[0][1] = memberEmail;
assert.equal(state(alice).savedEmail, alternate);
submit(alice, { eventId: 'b', subscribe: false });
assert.equal(state(alice).savedEmail, memberEmail);
assert.equal(people[0][1], memberEmail);
rows.length = 0;
people[0][1] = '';

// Exercise the signed-in bet request against in-memory event and subscription sheets.
vm.runInContext(fs.readFileSync('market.js', 'utf8'), app);
app.PropertiesService = { getScriptProperties: () => ({}) };
app.withLock_ = work => work();
app.spreadsheet_ = () => book;
app.sessionUser_ = (_props, _token, users) => users[0];
participants.getLastRow = () => people.length + 1;
const cell = participants.getRange;
participants.getRange = (row, col, height) => height
  ? { getValues: () => people.map(([id]) => [id, id, '', false]) } : cell(row, col);
const log = [];
const markets = events.map(([id, title]) => ({
  id, title, currency: 'HKD', category: 'Community', showBettors: true, bets: [], removedBets: [], ledger: {},
  closesAt: '2099-01-01T00:00:00Z', outcome: '', sheet: { appendRow: row => log.push(row) }
}));
app.readEvents_ = () => markets;
app.logColumns_ = () => ({ width: 13, price: 11, action: 12, shares: 13 });
const request = (action, input) => app.marketRequest('fcs_' + '0'.repeat(64), action, input);
const bet = { id: 'signup-test-bet-01', eventId: 'a', side: 'YES', cents: 5000,
  entryPriceCents: request('state').events[0].entryPrices?.YES, subscriptionEmail: memberEmail };
assert.throws(() => request('bet', { ...bet, subscriptionEmail: 'bad@domain' }), /valid email/);
assert.throws(() => request('bet', { ...bet, cents: 0 }), /positive stake/);
assert.equal(log.length, 0);
assert.equal(rows.length, 0);
const accepted = request('bet', bet);
assert.equal(accepted.savedEmail, memberEmail);
assert.equal(accepted.subscriptionEmails.a[0], memberEmail);
assert.ok(!JSON.stringify([log, accepted.events]).includes(memberEmail));
assert.equal(log.length, 1);
request('bet', bet);
assert.equal(rows.length, 1);
request('setSubscription', { eventId: 'a', subscribe: false });
assert.equal(request('bet', bet).subscriptions.length, 0);
assert.equal(log.length, 1);
const next = { ...bet, id: 'signup-test-bet-02', eventId: 'b',
  entryPriceCents: request('state').events[1].entryPrices?.YES };
assert.equal(request('bet', { ...next, subscriptionEmail: undefined }).subscriptions.length, 0);
assert.equal(log.length, 2);
sheet.appendRow = () => { throw new Error('Email storage unavailable'); };
const failed = request('bet', { ...next, id: 'signup-test-bet-03',
  entryPriceCents: request('state').events[1].entryPrices?.YES });
assert.equal(log.length, 3);
assert.equal(failed.subscriptions.length, 0);
assert.equal(failed.events[1].myBets.length, 2);
console.log('Passed subscription privacy, duplicate removal, newest email, optional bet signup and retry tests.');
