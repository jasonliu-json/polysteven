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
    assert.ok(width === 2 || width === 3);
    return { getValues: () => rows.map(r => r.slice(0, width)) };
  },
  appendRow: row => rows.push(row),
  deleteRow: row => rows.splice(row - 2, 1)
};
const index = { getLastRow: () => events.length + 1, getRange: () => ({ getValues: () => events }) };
const book = { getSheetByName: name => name === 'Events' ? index : name === 'Subscriptions' ? sheet : null };
app.eventIndexLayout_ = () => ({ columns: { id: 1, title: 2 }, width: 2 });
app.makeTab_ = (book, name) => book.getSheetByName(name);
const guestKey = 'a'.repeat(32);
const alice = { id: 'alice' }, bob = { id: 'bob' };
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
assert.deepEqual(state(alice, guestKey).subscriptionEmails, { a: [form.email], b: [memberEmail] });
assert.deepEqual(status(alice), ['b']);
assert.deepEqual(status(bob), []);
assert.deepEqual(status(alice, guestKey), ['a', 'b']);
submit(bob, { subscribe: false, eventId: 'b' });
assert.deepEqual(status(alice), ['b']);
const removed = submit(null, { guestKey, subscribe: false });
assert.equal(JSON.stringify(removed).includes(form.email), false);
assert.deepEqual(status(null, guestKey), []);
assert.deepEqual(status(alice), ['b']);
submit(alice, { eventId: 'b', subscribe: false });
submit(alice, { eventId: 'b', subscribe: false });
assert.equal(rows.length, 0);
console.log('Passed event subscription, persistence, validation, privacy, isolation and unsubscribe tests.');
