// Run the real Pages client against an in-memory sign-in service.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(__dirname + '/../market-links.js', 'utf8') + '\n' +
  fs.readFileSync(__dirname + '/../web/app.js', 'utf8');
const invite = 'fc_' + 'a'.repeat(32);
const revoked = 'fc_' + 'b'.repeat(32);
const sessionKey = 'polysteven-pages-session';
const tick = () => new Promise(resolve => setImmediate(resolve));

function client(hash, saved = '', delayFirst = false) {
  const data = new Map([[sessionKey, saved]]);
  const store = {
    setItem: (k,v) => data.set(k,v), getItem: k => data.get(k), removeItem: k => data.delete(k)
  };
  const nodes = {};
  const node = id => nodes[id] ||= {
    addEventListener() {}, querySelectorAll: () => [], querySelector: () => node('child'),
    replaceChildren() { this.innerHTML = ''; }, close() { this.open = false; },
    showModal() { this.open = true; }
  };
  const document = {
    querySelector: () => ({ content: 'https://api.invalid/' }),
    getElementById: node, querySelectorAll: () => []
  };
  const listeners = {};
  const window = {
    location: { hash }, history: { replaceState: (_, __, value) => window.location.hash = value },
    addEventListener: (key, fn) => listeners[key] = fn, setInterval() {},
    localStorage: store, sessionStorage: store
  };
  const calls = [];
  let resume;
  async function fetch(url, options) {
    const { action, credential } = JSON.parse(options.body);
    calls.push([action, credential, window.location.hash]);
    if (delayFirst && calls.length === 1) await new Promise(resolve => { resume = resolve; });
    const snapshot = { events: [], user: credential ? { name: credential === 'old' ? 'Lee' : 'Sam' } : null };
    const response = action !== 'signIn' ? { result: snapshot } : credential === invite
      ? { result: { token: 'new', snapshot } } : { error: 'Your invite code is invalid.' };
    return { status: 200, json: async () => response };
  }
  vm.runInNewContext(source, { window, document, Market: {}, fetch, setTimeout() {}, clearTimeout() {} });
  return { calls, nodes, data, resume, visit(value) { window.location.hash = value; listeners.hashchange(); } };
}

(async () => {
  const linked = client('#invite/' + invite, 'old');
  await tick();
  assert.deepEqual(linked.calls, [['signIn', invite, '#markets']]);
  assert.equal(linked.nodes.toast.textContent, 'Signed in as Sam');
  assert.equal(linked.data.get(sessionKey), 'new');
  assert.ok(![...linked.data.values()].includes(invite));
  const restored = client('#markets', linked.data.get(sessionKey));
  await tick();
  assert.deepEqual(restored.calls, [['state', 'new', '#markets']]);
  restored.visit('#invite/' + revoked);
  await tick();
  assert.equal(restored.data.get(sessionKey), 'new');
  assert.match(restored.nodes.modal.innerHTML, /revoked.*still signed in as Sam/);
  const bad = client('#invite/invalid');
  await tick();
  assert.deepEqual(bad.calls, [['browse', '', '#markets']]);
  assert.match(bad.nodes.modal.innerHTML, /Invite link failed/);
  const browsing = client('#markets', '', true);
  browsing.visit('#invite/' + invite);
  await tick();
  browsing.resume();
  await tick();
  assert.match(browsing.nodes['header-tools'].innerHTML, /Account for Sam/);
  console.log('Passed invite sign-in, URL cleanup, persistence, revocation, guest and late-response tests.');
})();
