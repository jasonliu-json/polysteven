// Shared by the website and the private organizer email project. These names
// stay valid when the organizer edits the question or reorders the Sheet.
const marketAliases = new Map([['same-sex-2027', 'homosexual-2027']]);

function marketSlugs(events) {
  const slugs = new Map([
    ['56fe9a9a-25ab-4348-af22-08301666ebe9', 'gf-2027'],
    ['4498023a-56ff-4bb2-85e4-2e44ef46dd84', 'situationship-2027'],
    ['a350cb8f-1bfc-492c-9356-cc52ce1e56e0', 'homosexual-2027'],
    ['8328f110-c19d-4b6a-8ee9-7741f931fb98', 'stanford-2026'],
    ['b615732f-3816-476e-9510-ff236cee3742', 'gf-six-months-2026']
  ]);
  // Reserve legacy routes as well as pinned names. Break ties in ID order,
  // independent of the display order on the homepage.
  const used = new Set([...marketAliases.keys(), ...slugs.values(), ...events.map(event => event.id)]);
  for (const { id, title } of [...events].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
    if (slugs.has(id)) continue;
    const words = String(title || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]+/g) || [];
    const keywords = words.filter(word => !/^(will|a|an|the|in|on|at|by|to|of|steven|have|get|be)$/.test(word));
    const year = keywords.find(word => /^20\d\d$/.test(word));
    const short = keywords.filter(word => word !== year).slice(0, 5).join('-').slice(0, 40).replace(/-+$/, '');
    const base = [short || 'event', year].filter(Boolean).join('-');
    let slug = base;
    for (let n = 2; used.has(slug); n++) slug = base + '-' + n;
    used.add(slug);
    slugs.set(id, slug);
  }
  return slugs;
}
