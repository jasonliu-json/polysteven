const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const vm = require('node:vm');

function fixture() {
  const props = new Map();
  const store = {
    getProperty: key => props.get(key), getProperties: () => Object.fromEntries(props),
    setProperty: (key, value) => props.set(key, value), deleteProperty: key => props.delete(key)
  };
  const now = Date.now();
  let locked = false;
  const app = vm.createContext({
    Date: class extends Date { static now() { return now; } },
    SpreadsheetApp: { flush() {} }, PropertiesService: { getScriptProperties: () => store },
    Utilities: { getUuid: crypto.randomUUID }
  });
  vm.runInContext(fs.readFileSync('market.js','utf8') + '\n' + fs.readFileSync('apps-script/Code.gs','utf8'), app);
  const participants = ['Alex','Jamie'].map((name, i) => ['private-' + i, name, 'fc_' + String(i).repeat(32), false]);
  const index = [['a'], ['b']];
  const rows = [];
  const sheet = {
    getDataRange: () => ({ getValues: () => [vm.runInContext('CHAT_COLUMNS', app), ...rows] }),
    appendRow(row) {
      assert.equal(locked, true);
      assert.ok(!row.some(cell => /^=/.test(cell)));
      rows.push(row.map(cell => cell.replace(/^'/, '')));
    }
  };
  const book = { getSheetByName: name => ({ Participants: participants, Events: index, 'Market chat': sheet })[name] };
  app.spreadsheet_ = () => book;
  app.withLock_ = fn => {
    assert.ok(!locked);
    locked = true;
    try { return fn(); } finally { locked = false; }
  };
  app.digest_ = value => crypto.createHash('sha256').update(value).digest('hex');
  app.rows_ = (table, width) => table.map(row => row.slice(0, width));
  app.eventIndexLayout_ = () => ({ columns: { id: 1 } });
  const bets = [];
  app.readEvents_ = () => index.map(([id]) => ({
    id, title: id === 'a' ? 'Will the club take a trip this summer?' : 'Will it rain on Friday?',
    currency: 'HKD', category: 'Community', showBettors: id === 'a', bets, removedBets: [], ledger: {},
    closesAt: id === 'a' ? '2031-01-01T00:00:00Z' : '2026-01-01T00:00:00Z', outcome: id === 'a' ? '' : 'NO'
  }));
  const request = (credential, action, input) => app.marketRequest(credential, action, input);
  const signIn = i => request(participants[i][2], 'signIn').token;
  const state = () => app.chatState_(book, app.readEvents_());
  return { request, signIn, state, rows, index, participants, bets };
}

module.exports = fixture;
if (require.main === module) {
  const { request, signIn, state, rows, index, participants, bets } = fixture();
  const token = signIn(0), otherSession = signIn(0), second = signIn(1);
  const post = (t, eventId, text) => request(t, 'postChat', { eventId, text, name: 'spoof', userId: 'other', at: 1 });
  const history = (eventId, before) => request('', 'chatHistory', { eventId, before });
  assert.throws(() => post('', 'a', 'no'), /expired/);
  assert.throws(() => post(participants[0][2], 'a', 'no'), /Sign in/);
  assert.throws(() => post(token, 'missing', 'no'), /no longer available/);
  for (const bad of ['', '  ', 'x'.repeat(401), null, 'a\x00', '#invite/' + participants[0][2]]) {
    assert.throws(() => post(token, 'a', bad));
  }
  const sent = post(token, 'a', '  =1+2  ');
  assert.equal(sent.messages[0].name, 'Alex');
  assert.equal(history('a').messages[0].text, '=1+2');
  assert.ok(!JSON.stringify(state()).includes('private-'));
  assert.equal(history('b').count, 0);
  assert.equal(post(token, 'a', 'second message').count, 2);
  assert.equal(post(otherSession, 'b', 'different market').count, 1);
  assert.equal(post(second, 'b', 'on resolved').count, 2);
  assert.equal('chatNextAt' in request(token, 'state'), false);
  const speaker = sent.messages[0].speaker;
  assert.ok(speaker && speaker !== participants[0][0]);
  assert.equal(speaker, history('a').messages[1].speaker);
  assert.notEqual(speaker, history('b').messages[0].speaker);
  participants[0][1] = participants[1][1] = 'Same name';
  bets.push({ at: '2025-02-01T00:00:00Z', userId: participants[0][0], side: 'YES', cents: 10000 },
    { at: '2025-02-01T00:10:00Z', userId: participants[1][0], side: 'NO', cents: 10000 });
  const [visible, hidden] = request(token, 'state').events;
  assert.equal(visible.bettors.find(b => b.speaker === speaker).sides[0], 'YES');
  assert.equal(visible.history[0].change, null);
  assert.equal(visible.history[1].change, -50);
  assert.equal(hidden.bettors, undefined);
  assert.ok(hidden.log.every(entry => !entry.name && !entry.side && !entry.cents));
  rows[0][4] = rows[1][4] = '';
  assert.equal(history('a').count, 0);
  for (let n = 1; n <= 62; n++) {
    post(token, 'a', String(n));
  }
  assert.equal(state().chats.a.latest.map(m => m.text).join(','), '60,61,62');
  assert.equal(state().chats.a.count, 62);
  assert.equal(history('a').start, 2);
  assert.equal(history('a', 2).messages.length, 2);
  index.pop();
  assert.equal(state().chats.b, undefined);
  assert.throws(() => history('b'), /no longer available/);
  participants[0][2] = '';
  assert.throws(() => post(token, 'a', 'revoked'), /expired/);
  console.log('Passed public chat, session checks, back-to-back posts, speaker privacy, moderation, previews, pagination and archive isolation.');
}
