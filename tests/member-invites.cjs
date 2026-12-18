const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');

// Exercise Apps Script authentication with a private in-memory sheet.
function fixture() {
  const properties = new Map();
  const store = {
    getProperty: key => properties.get(key),
    setProperty: (key, value) => properties.set(key, value),
    deleteProperty: key => properties.delete(key),
    getProperties: () => Object.fromEntries(properties)
  };
  const rows = [];
  const sheet = {
    appendRow: row => rows.push(row),
    getRange: cell => {
      assert.equal(cell, 'F1');
      return { getValue: () => 'Invited by' };
    }
  };
  const app = vm.createContext({
    SpreadsheetApp: { flush() {} },
    PropertiesService: { getScriptProperties: () => store },
    Utilities: { getUuid: crypto.randomUUID }
  });
  vm.runInContext(fs.readFileSync('market.js','utf8') + '\n' + fs.readFileSync('apps-script/Code.gs','utf8'), app);
  app.spreadsheet_ = () => ({ getSheetByName: name => name === 'Participants' ? sheet : null });
  app.withLock_ = fn => fn();
  app.digest_ = value => crypto.createHash('sha256').update(value).digest('hex');
  app.rows_ = () => rows.map(row => row.slice(0, 4));
  app.readEvents_ = () => [];
  const code = app.addUser_(sheet, 'Morgan', false);
  return { rows, code, request: app.marketRequest };
}

module.exports = fixture;
if (require.main === module) {
  const { rows, code, request } = fixture();
  const invite = (token, name) => request(token, 'inviteMember', { name, admin: true, inviter: 'fake' });
  assert.throws(() => invite('', 'Sam'), /expired/);
  assert.throws(() => invite(code, 'Sam'), /Sign in/);
  const { token } = request(code, 'signIn');
  for (const bad of ['', '   ', 'x'.repeat(61), 'a\nb', 42]) assert.throws(() => invite(token, bad), /nickname/);
  assert.equal(rows.length, 1);
  const first = invite(token, '  Sam ');
  assert.equal(first.name, 'Sam');
  assert.equal(first.link, 'https://polysteven.com/#invite/' + rows[1][2]);
  assert.equal(rows[1][3], false);
  assert.ok(rows[1][5].includes(rows[0][0]));
  assert.equal(rows[1][6], '');
  assert.ok(rows[1][7].includes('Subscriptions!'));
  assert.throws(() => invite(token, 'SAM'), /already in use/);
  assert.equal(rows.length, 2);
  const sam = request(first.link.split('/').pop(), 'signIn');
  assert.equal(sam.snapshot.user.name, 'Sam');
  assert.equal(sam.snapshot.user.admin, false);
  assert.ok(!JSON.stringify(sam.snapshot).includes('fc_'));
  invite(sam.token, '=1+2');
  assert.equal(rows[2][1], "'=1+2");
  assert.ok(rows[2][5].includes(rows[1][0]));
  rows[1][2] = '';
  assert.throws(() => invite(sam.token, 'Revoked'), /expired/);
  assert.equal(rows.length, 3);
  console.log('Passed authenticated member invites, attribution, role, nickname and revocation tests.');
}
