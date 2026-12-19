// Standalone, private Apps Script project. Do not deploy it as a web app.
// Configure POLYSTEVEN_SHEET and POLYSTEVEN_TO in Script Properties.
const CONTROL = 'Organizer alerts';
const CHECKPOINT = 'ALERT_CHECKPOINT';
const MARKET_URL = 'https://polysteven.com/#market/';

function installAlerts() {
  withAlertLock_((book, props, to) => {
    let panel = book.getSheetByName(CONTROL);
    if (!panel) {
      if (props.getProperty(CHECKPOINT)) throw Error('Restore the Organizer alerts tab before reinstalling.');
      panel = book.insertSheet(CONTROL);
      panel.getRange('A1:B7').setValues([
        ['PolySteven', 'Organizer alerts'],
        ['Email updates', false],
        ['Send to', to],
        ['Status', 'Starting…'],
        ['Last sent (PST)', ''],
        ['Schedule', 'Every 5 minutes when there is new activity'],
        ['Coverage', 'All listed markets, including new markets and chat messages']
      ]);
      panel.setColumnWidth(1, 175).setColumnWidth(2, 480);
      panel.getRange('A1:B1').setBackground('#1c393c').setFontColor('#ffffff').setFontWeight('bold');
      panel.getRange('A2:A7').setFontWeight('bold');
      panel.getRange('B2').insertCheckboxes().setNote('Check to send updates. Uncheck to pause without a backlog.').check();
      panel.getRange('B5').setNumberFormat('@');
      panel.setFrozenRows(1);
      SpreadsheetApp.flush();
    }
    validatePanel_(panel, to);
    const handlers = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
    if (!handlers.includes('pollAlerts')) ScriptApp.newTrigger('pollAlerts').timeBased().everyMinutes(5).create();
    if (!handlers.includes('alertsEdited')) ScriptApp.newTrigger('alertsEdited').forSpreadsheet(book).onEdit().create();
    processAlerts_(book, props, to, panel);
    console.log('Organizer alerts installed. Sheet gid=' + panel.getSheetId() + '. ' + panel.getRange('B4').getValue());
  });
}

function alertsEdited(e) {
  if (e && e.range.getSheet().getName() === CONTROL && e.range.getA1Notation() === 'B2') pollAlerts();
}

function pollAlerts() {
  withAlertLock_((book, props, to) => {
    const panel = book.getSheetByName(CONTROL);
    validatePanel_(panel, to);
    processAlerts_(book, props, to, panel);
  });
}

function withAlertLock_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    const to = props.getProperty('POLYSTEVEN_TO');
    if (!to || !/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(to)) throw Error('Set one organizer email.');
    work(SpreadsheetApp.openById(props.getProperty('POLYSTEVEN_SHEET')), props, to);
  } finally {
    lock.releaseLock();
  }
}

function validatePanel_(panel, to) {
  if (!panel || panel.getRange('B1').getValue() !== CONTROL || panel.getRange('B3').getValue() !== to) {
    throw Error('Check the Organizer alerts tab and configured recipient.');
  }
}

function processAlerts_(book, props, to, panel) {
  const status = text => {
    const cell = panel.getRange('B4');
    if (cell.getValue() !== text) cell.setValue(text);
  };
  if (panel.getRange('B2').isChecked() !== true) {
    props.setProperty(CHECKPOINT, JSON.stringify({ paused: true }));
    status('Off');
    return;
  }
  try {
    const old = JSON.parse(props.getProperty(CHECKPOINT) || 'null');
    const snapshot = readAlerts_(book);
    const { next, lines } = alertChanges_(snapshot, old, Date.now());
    const checkpoint = JSON.stringify(next);
    if (lines.length) {
      if (MailApp.getRemainingDailyQuota() < 1) {
        status('Waiting for email quota. Updates will retry automatically.');
        return;
      }
      const body = lines.join('\n\n') + '\n\nManage these emails in the Organizer alerts tab of your private PolySteven sheet.';
      if (panel.getRange('B2').isChecked() !== true) return;
      MailApp.sendEmail({ to, name: 'PolySteven', subject: old ? 'PolySteven · Market updates' : 'PolySteven · Organizer alerts enabled', body });
      props.setProperty(CHECKPOINT, checkpoint);
      panel.getRange('B5').setValue(stamp_(Date.now()));
    } else if (JSON.stringify(old) !== checkpoint) {
      props.setProperty(CHECKPOINT, checkpoint);
    }
    status('On · Watching ' + snapshot.markets.length + ' markets');
  } catch (err) {
    status('Check failed. Will retry automatically. See Apps Script executions.');
    throw err;
  }
}

function readAlerts_(book) {
  const rows = (sheet, columns) => {
    const n = sheet.getLastRow() - 1;
    return n > 0 ? sheet.getRange(2, 1, n, columns).getValues() : [];
  };
  const index = book.getSheetByName('Events');
  const [head, ...records] = index.getDataRange().getValues();
  const columns = ['ID', 'Question', 'Closes at (PST)', 'Currency', 'Outcome', 'Event tab',
    'Show bettor names', 'Minimum bet', 'Maximum bet', 'Resolution rules', 'Category'].map(label => head.indexOf(label));
  if (columns.includes(-1)) throw Error('Check Events headings.');
  const markets = records.filter(row => row[columns[0]]).map(row => {
    const [id, title, closes, unit, outcome, tab, show, min, max, rules, category] = columns.map(i => row[i]);
    const sheet = book.getSheetByName(tab);
    if (!sheet || !String(tab).startsWith('Market ') || sheet.getRange('A1').getValue() !== 'Bet ID') throw Error('Check Events tab references.');
    const data = rows(sheet, 13);
    const trades = data.filter(r => r[0]);
    const settlements = data.filter(r => r[6]).map(r => r.slice(6, 9));
    const close = closes instanceof Date ? closes.getTime() : Date.parse(String(closes).trim()
      .replace(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d(?::\d\d)?)$/, '$1T$2-08:00'));
    if (!Number.isFinite(close)) throw Error('Check market deadline.');
    return { id, title, close, unit, outcome, visible: show === true || show === '', trades,
      settings: fingerprint_([title, close, unit, show, min, max, rules, category]),
      balances: settlements.length ? fingerprint_(settlements) : '' };
  });
  return { markets, names: new Map(rows(book.getSheetByName('Participants'), 2)), chat: rows(book.getSheetByName('Market chat'), 5) };
}

function fingerprint_(data) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(data)));
}

function stamp_(value) {
  return new Date(new Date(value).getTime() - 28800000).toISOString().slice(0, 19).replace('T', ' ') + ' PST';
}

function plain_(value) {
  return String(value).replace(/[\r\n\t]+/g, ' ').replace(/fcs?_[a-f0-9]{32,}/gi, '[private code]');
}

// The append-only bet and chat rows are the queue. Save compact cursors only
// after sending. A busy period can span several bounded emails.
function alertChanges_({ markets, names, chat }, previous, now) {
  const baseline = !previous || previous.paused;
  const prior = previous?.events || {};
  const next = { events: Object.create(null), chat: baseline ? chat.length : Math.min(previous.chat, chat.length) };
  const lines = [];
  const links = new Map();
  const slugs = marketSlugs(markets);
  let size = 0;
  const append = (s, limited = false) => {
    if (limited && size + s.length > 30000) return false;
    lines.push(s);
    size += s.length + 2;
    return true;
  };
  if (!previous) append('Organizer updates are on. Here are the current markets. New activity and chat will follow.');
  for (const m of markets) {
    const old = prior[m.id];
    const label = plain_(m.title) + '\n' + MARKET_URL + slugs.get(m.id);
    links.set(m.id, label);
    const state = m.outcome || (m.close <= now ? 'Closed' : 'Open');
    const details = state === 'Open' ? 'Open until ' + stamp_(m.close) : m.outcome ? 'Result · ' + state : 'Betting closed';
    const checkpoint = next.events[m.id] = { title: plain_(m.title).slice(0, 110), state, settings: m.settings, balances: m.balances,
      count: baseline ? m.trades.length : Math.min(old?.count || 0, m.trades.length) };
    if (!previous) append(label + '\n' + details);
    if (baseline) continue;
    if (!old) append(label + '\nNew market · ' + details);
    else {
      if (old.state !== state || old.settings !== m.settings) append(label + '\nMarket updated · ' + details);
      if (old.balances !== m.balances) append(label + '\nSettlement status updated.');
    }
    while (checkpoint.count < m.trades.length) {
      const row = m.trades[checkpoint.count];
      const action = row[11] || 'Added';
      let message = stamp_(row[1]) + ' · ' + (action === 'Allocated' ? 'Shares allocated' : 'Bet ' + action.toLowerCase());
      if (m.visible) {
        message += ' · ' + plain_(names.get(row[2]) || 'Member') + ' · ' + row[3];
        if (action !== 'Allocated') message += ' · ' + m.unit + ' ' + (Math.abs(row[4]) / 100).toFixed(2);
        if (row[12] !== '' && row[12] != null) message += ' · ' + Math.abs(row[12]) + ' shares';
      }
      if (!append(label + '\n' + message, true)) break;
      checkpoint.count++;
    }
  }
  for (const id of Object.keys(prior)) {
    if (!links.has(id)) append('A market left the listings. ' + (prior[id].title || id.slice(0, 8)));
  }
  while (next.chat < chat.length) {
    const [id, at, , author, text] = chat[next.chat];
    if (text && links.has(id)) {
      const message = links.get(id) + '\n' + stamp_(at) + ' · Chat · ' + plain_(author) + '\n“' + plain_(text) + '”';
      if (!append(message, true)) break;
    }
    next.chat++;
  }
  return { next, lines };
}
