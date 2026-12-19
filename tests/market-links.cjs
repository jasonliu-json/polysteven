const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { marketSlugs: slugsFor, marketAliases } = vm.runInNewContext(fs.readFileSync('market-links.js', 'utf8') + '\n({ marketSlugs, marketAliases })');
const pinned = [
  ['56fe9a9a-25ab-4348-af22-08301666ebe9', 'gf-2027'],
  ['4498023a-56ff-4bb2-85e4-2e44ef46dd84', 'situationship-2027'],
  ['a350cb8f-1bfc-492c-9356-cc52ce1e56e0', 'homosexual-2027'],
  ['8328f110-c19d-4b6a-8ee9-7741f931fb98', 'stanford-2026'],
  ['b615732f-3816-476e-9510-ff236cee3742', 'gf-six-months-2026']
];
const events = [...pinned.map(([id]) => ({ id, title: 'Reworded' })),
  { id: 'b', title: 'Will Steven run a marathon in 2028?' },
  { id: 'a', title: 'Will Steven run a marathon in 2028?' },
  { id: 'c', title: 'Will Steven get a GF in 2027?' },
  { id: 'e', title: 'Same sex 2027' },
  { id: 'd', title: '🎉' },
  { id: 'event', title: 'A café by 2029? <b>"' }];
const slugs = slugsFor(events);
for (const [id, slug] of pinned) assert.equal(slugs.get(id), slug);
assert.equal(slugs.get('a'), 'run-marathon-2028');
assert.equal(slugs.get('b'), 'run-marathon-2028-2');
assert.equal(slugs.get('c'), 'gf-2027-2');
assert.equal(slugs.get('d'), 'event-2');
assert.equal(marketAliases.get('same-sex-2027'), slugs.get(pinned[2][0]));
assert.equal(slugs.get('e'), 'same-sex-2027-2');
assert.deepEqual([...slugs], [...slugsFor(events.reverse())]);
assert.equal(new Set(slugs.values()).size, events.length);
for (const slug of slugs.values()) assert.match(slug, /^[a-z0-9-]+$/);
console.log('Passed pinned market links, generated names, collisions, safe characters and reorder checks.');
