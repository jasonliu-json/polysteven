const FORECAST_SHEET_KEY = 'FORECAST_SHEET_ID';
const DRAFT_ID_KEY = 'FORECAST_DRAFT_EVENT_ID';
const INVITE_PATTERN = /^fc_[a-f0-9]{32}$/;
const SESSION_PATTERN = /^fcs_[a-f0-9]{64}$/;
const SESSION_PREFIX = 'FORECAST_SESSION_';
const SESSION_REFRESH_MS = 24 * 60 * 60 * 1000;
const SESSION_IDLE_MS = 90 * SESSION_REFRESH_MS;
const SITE_KEY_HASH = 'POLYSTEVEN_SITE_KEY_HASH';
const PUBLIC_SITE_ENABLED = 'POLYSTEVEN_PUBLIC_SITE_ENABLED';
const SITE_ACTIONS = ['state', 'signIn', 'signOut', 'bet', 'previewResolution', 'resolve', 'settle', 'setBettorVisibility', 'setBetLimits'];
const EVENT_COLUMNS = ['ID', 'Question', 'Category', 'Closes at (ISO)', 'Currency', 'Resolution rules', 'Outcome', 'Event tab'];
const BETTOR_VISIBILITY_COLUMN = EVENT_COLUMNS.length + 1;
const BETTOR_VISIBILITY_HEADINGS = ['Show bettor names'];
const BET_LIMIT_COLUMN = BETTOR_VISIBILITY_COLUMN + BETTOR_VISIBILITY_HEADINGS.length;
const BET_LIMIT_HEADINGS = ['Minimum bet', 'Maximum bet'];
const DRAFT_BET_LIMIT_HEADINGS = ['Minimum per bet', 'Maximum per bet'];
const USER_COLUMNS = ['ID', 'Name', 'Invite code', 'Organizer'];

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('PolySteven').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function doPost(request) {
  let body;
  try {
    if (!request.postData || request.postData.length > 4096) return siteResponse_({ error: 'Invalid request.' });
    body = JSON.parse(request.postData.contents);
  } catch {
    return siteResponse_({ error: 'Invalid request.' });
  }
  const properties = PropertiesService.getScriptProperties();
  const expected = properties.getProperty(SITE_KEY_HASH);
  const localSite = expected && typeof body?.key === 'string' && /^[a-f0-9]{64}$/.test(body.key) &&
    matchesDigest_(expected, digest_(body.key));
  const publicSite = body?.channel === 'public' && properties.getProperty(PUBLIC_SITE_ENABLED) === 'true';
  if (!localSite && !publicSite) {
    return siteResponse_({ error: 'Website connection is not authorized.' });
  }
  try {
    if (body.action === 'browse') {
      return siteResponse_({ result: withLock_(() => {
        const spreadsheet = spreadsheet_();
        const events = readEvents_(spreadsheet, spreadsheet.getSheetByName('Events'));
        const users = events.some(event => event.showBettors)
          ? rows_(spreadsheet.getSheetByName('Participants'), 2).map(([id, name]) => ({ id, name }))
          : [];
        return Market.browse(events, users);
      }) });
    }
    if (!SITE_ACTIONS.includes(body.action)) return siteResponse_({ error: 'Unknown action.' });
    if (!localSite && body.action !== 'signIn' &&
        (typeof body.credential !== 'string' || !SESSION_PATTERN.test(body.credential))) {
      return siteResponse_({ error: 'Your sign-in expired. Enter your invite code again.' });
    }
    return siteResponse_({ result: marketRequest(body.credential, body.action, body.input) });
  } catch (error) {
    return siteResponse_({ error: body.action === 'browse' ? 'Couldn’t load markets. Try again.' : error.message });
  }
}

function siteResponse_(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

function matchesDigest_(expected, actual) {
  if (expected.length !== actual.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ actual.charCodeAt(i);
  return difference === 0;
}

function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('PolySteven')
    .addItem('Set up this spreadsheet', 'setupForecast_')
    .addItem('New market', 'openForecastMarketDraft_')
    .addItem('Publish market draft', 'publishForecastMarketDraft_')
    .addItem('Add participant', 'addForecastUser_')
    .addToUi();
}

function setupForecast_() {
  const ui = SpreadsheetApp.getUi();
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const properties = PropertiesService.getScriptProperties();
  const code = withLock_(() => {
    if (properties.getProperty(FORECAST_SHEET_KEY)) return '';
    makeTab_(spreadsheet, 'Events', EVENT_COLUMNS);
    const users = makeTab_(spreadsheet, 'Participants', USER_COLUMNS);
    const organizer = rows_(users, USER_COLUMNS.length).find(row => row[3] === true);
    const invite = organizer ? organizer[2] : addUser_(users, 'Organizer', true);
    properties.setProperty(FORECAST_SHEET_KEY, spreadsheet.getId());
    return invite;
  });
  ui.alert(code ? 'Setup complete. Your organizer invite code is on the Participants tab.' : 'This spreadsheet is already set up.');
}

function addForecastUser_() {
  const ui = SpreadsheetApp.getUi();
  const prompt = ui.prompt('Add a participant', 'Enter their display name.', ui.ButtonSet.OK_CANCEL);
  if (prompt.getSelectedButton() !== ui.Button.OK) return;
  const name = prompt.getResponseText().trim();
  if (!name || name.length > 60) return ui.alert('Use a display name of 1 to 60 characters.');
  const code = withLock_(() => addUser_(spreadsheet_().getSheetByName('Participants'), name, false));
  ui.alert('Share this invite code privately with ' + name + ':\n\n' + code);
}

function openForecastMarketDraft_() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const draft = withLock_(() => {
    const existing = spreadsheet.getSheetByName('Market draft');
    if (existing) {
      setDraftStakeUnitValidation_(existing);
      initializeDraftBetLimits_(existing);
      return existing;
    }
    const sheet = makeTab_(spreadsheet, 'Market draft', ['Field', 'Value']);
    sheet.getRange('A2:B8').setValues([
      ['Market question', ''],
      ['Category', 'Other'],
      ['Stake unit', 'HKD'],
      ['Betting closes', ''],
      ['Resolution rules', ''],
      ['Time zone for local deadlines', spreadsheet.getSpreadsheetTimeZone()],
      ['Status', 'Fill in the draft, then choose PolySteven → Publish market draft.']
    ]);
    sheet.getRange('B3').setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(Market.CATEGORIES, true).setAllowInvalid(false).build());
    setDraftStakeUnitValidation_(sheet);
    initializeDraftBetLimits_(sheet);
    sheet.getRange('B5').setNumberFormat('@').setNote('Enter YYYY-MM-DD HH:MM in the listed time zone, or paste an ISO timestamp with its offset.');
    sheet.getRange('B2:B8').setWrap(true);
    sheet.setColumnWidth(1, 200).setColumnWidth(2, 450);
    return sheet;
  });
  spreadsheet.setActiveSheet(draft);
  draft.getRange('B2').activate();
}

function setDraftStakeUnitValidation_(draft) {
  draft.getRange('B4').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['HKD', 'CAD', 'USD', 'Practice points'], true).setAllowInvalid(false).build());
}

function initializeDraftBetLimits_(draft) {
  const range = draft.getRange('A9:B10');
  if (range.isBlank()) {
    range.setValues(DRAFT_BET_LIMIT_HEADINGS.map(heading => [heading, '']));
    draft.getRange('B9:B10').setNumberFormat('0.00');
  }
}

function draftBetLimitValues_(draft) {
  const rows = draft.getRange('A9:B10').getValues();
  return DRAFT_BET_LIMIT_HEADINGS.every((heading, i) => rows[i][0] === heading)
    ? rows.map(row => row[1]) : null;
}

// Only the private Sheet menu calls this function. Apps Script hides underscore-suffixed functions from the web app.
function publishForecastMarketDraft_() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const draft = spreadsheet.getSheetByName('Market draft');
  if (!draft) return SpreadsheetApp.getUi().alert('Choose PolySteven → New market to open the draft.');
  try {
    withLock_(() => {
      const properties = PropertiesService.getScriptProperties();
      const id = properties.getProperty(DRAFT_ID_KEY) || Utilities.getUuid();
      const index = spreadsheet.getSheetByName('Events');
      const ids = rows_(index, 1).map(([eventId]) => eventId).filter(Boolean);
      const limitValues = draftBetLimitValues_(draft);
      if (!ids.includes(id)) {
        if (ids.length >= Market.LIMIT) throw new Error('This group already has 10 markets.');
        const [[title], [category], [unit], [closesAt], [rules]] = draft.getRange('B2:B6').getValues();
        const fields = Market.eventFields({
          title, category, currency: unit === 'Practice points' ? 'PTS' : unit, rules,
          closesAt: draftDeadline_(closesAt, spreadsheet.getSpreadsheetTimeZone())
        });
        properties.setProperty(DRAFT_ID_KEY, id);
        const limits = limitValues ? Market.betLimitsFromUnits(...limitValues) : {};
        createEvent_(spreadsheet, index, id, { ...fields, ...limits });
        SpreadsheetApp.flush();
      }
      draft.getRangeList(['B2', 'B5:B6']).clearContent();
      if (limitValues) draft.getRange('B9:B10').clearContent();
      draft.getRange('B8').setValue('Market published. It is ready in the PolySteven web app.');
      SpreadsheetApp.flush();
      properties.deleteProperty(DRAFT_ID_KEY);
    });
    spreadsheet.toast('Market published.');
  } catch (error) {
    draft.getRange('B8').setValue(error.message);
    SpreadsheetApp.getUi().alert(error.message);
  }
}

function draftDeadline_(value, timeZone) {
  if (value instanceof Date) return value.toISOString();
  const text = String(value).trim();
  const local = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?$/.exec(text);
  if (local) {
    const stamp = local[1] + ' ' + local[2] + (local[3] || ':00');
    const pattern = 'yyyy-MM-dd HH:mm:ss';
    const date = Utilities.parseDate(stamp, timeZone, pattern);
    if (Utilities.formatDate(date, timeZone, pattern) === stamp) return date.toISOString();
  }
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(text) && Number.isFinite(Date.parse(text))) {
    return new Date(text).toISOString();
  }
  throw new Error('Enter a closing date and time in B5, such as 2027-01-31 21:00.');
}

function marketRequest(credential, action, input) {
  const hasInvite = typeof credential === 'string' && INVITE_PATTERN.test(credential);
  const hasSession = typeof credential === 'string' && SESSION_PATTERN.test(credential);
  if (action === 'signIn' && !hasInvite) throw new Error('Enter a valid invite code.');
  if (!hasInvite && !hasSession) throw new Error('Your sign-in expired. Enter your invite code again.');
  return withLock_(() => {
    const properties = PropertiesService.getScriptProperties();
    if (action === 'signOut') {
      if (hasSession) properties.deleteProperty(sessionKey_(credential));
      return true;
    }
    const spreadsheet = spreadsheet_();
    const users = rows_(spreadsheet.getSheetByName('Participants'), USER_COLUMNS.length)
      .filter(row => row[0]).map(([id, name, invite, admin]) => ({ id, name, invite, admin: admin === true }));
    // Invite authentication still works for pages left open before the update.
    const person = hasSession ? sessionUser_(properties, credential, users) : users.find(user => user.invite === credential);
    if (!person) throw new Error('Your invite code is invalid.');
    const index = spreadsheet.getSheetByName('Events');
    const events = readEvents_(spreadsheet, index);
    const activeIds = new Set(events.map(event => event.id));
    const archive = spreadsheet.getSheetByName('Events archive');
    const archivedEvents = archive ? readEvents_(spreadsheet, archive,
      ([id, , , , currency, , outcome]) => !activeIds.has(id) && currency !== 'PTS' && ['YES', 'NO'].includes(outcome)) : [];
    const data = { users, events, archivedEvents };
    if (action === 'signIn') {
      const snapshot = Market.publicState(data, person.id);
      return { token: createSession_(properties, person), snapshot };
    }
    if (action === 'previewResolution') return Market.previewResolution(data, person, input || {});
    if (action !== 'state') {
      const change = Market.apply(data, person, action, input || {});
      if (change) {
        writeChange_(index, person, action, change);
        SpreadsheetApp.flush();
      }
    }
    return Market.publicState(data, person.id);
  });
}

function digest_(value) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8
  ));
}

function sessionKey_(token) {
  return SESSION_PREFIX + digest_(token);
}

function createSession_(properties, person) {
  const now = Date.now();
  for (const [key, value] of Object.entries(properties.getProperties())) {
    if (key.startsWith(SESSION_PREFIX) && JSON.parse(value).lastUsedAt <= now - SESSION_IDLE_MS) {
      properties.deleteProperty(key);
    }
  }
  const token = 'fcs_' + (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  properties.setProperty(sessionKey_(token), JSON.stringify({
    userId: person.id, inviteDigest: digest_(person.invite), lastUsedAt: now
  }));
  return token;
}

function sessionUser_(properties, token, users) {
  const key = sessionKey_(token);
  const value = properties.getProperty(key);
  const session = value && JSON.parse(value);
  const now = Date.now();
  const person = session && users.find(user => user.id === session.userId);
  if (!person || session.lastUsedAt <= now - SESSION_IDLE_MS ||
    typeof person.invite !== 'string' || !INVITE_PATTERN.test(person.invite) ||
    digest_(person.invite) !== session.inviteDigest) {
    if (value) properties.deleteProperty(key);
    throw new Error('Your sign-in expired. Enter your invite code again.');
  }
  if (session.lastUsedAt <= now - SESSION_REFRESH_MS) {
    session.lastUsedAt = now;
    properties.setProperty(key, JSON.stringify(session));
  }
  return person;
}

function spreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty(FORECAST_SHEET_KEY);
  if (!id) throw new Error('The organizer needs to set up the spreadsheet first.');
  return SpreadsheetApp.openById(id);
}

function withLock_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('The market is busy. Try again in a moment.');
  try {
    return work();
  } finally {
    lock.releaseLock();
  }
}

function cellText_(value) {
  return /^[=+'@-]/.test(value) ? "'" + value : value;
}

function makeTab_(spreadsheet, name, headings) {
  const sheet = spreadsheet.getSheetByName(name) || spreadsheet.insertSheet(name);
  if (sheet.getLastRow()) {
    const [existing] = sheet.getRange(1, 1, 1, headings.length).getValues();
    if (headings.some((heading, index) => heading !== existing[index])) {
      throw new Error('The ' + name + ' tab already has a different layout.');
    }
    return sheet;
  }
  sheet.getRange(1, 1, 1, headings.length).setValues([headings]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  return sheet;
}

function addUser_(sheet, name, isAdmin) {
  const invite = 'fc_' + Utilities.getUuid().replace(/-/g, '');
  sheet.appendRow([Utilities.getUuid(), cellText_(name), invite, isAdmin]);
  SpreadsheetApp.flush();
  return invite;
}

function rows_(sheet, columns) {
  const length = sheet.getLastRow() - 1;
  return length > 0 ? sheet.getRange(2, 1, length, columns).getValues() : [];
}

function hasManagedColumns_(sheet, firstColumn, headings) {
  if (sheet.getMaxColumns() < firstColumn + headings.length - 1) return false;
  const [existing] = sheet.getRange(1, firstColumn, 1, headings.length).getValues();
  return headings.every((heading, i) => heading === existing[i]);
}

function ensureManagedColumns_(sheet, firstColumn, headings) {
  if (hasManagedColumns_(sheet, firstColumn, headings)) return;
  const width = sheet.getMaxColumns();
  const lastColumn = firstColumn + headings.length - 1;
  if (width < lastColumn) sheet.insertColumnsAfter(width, lastColumn - width);
  if (!sheet.getRange(1, firstColumn, sheet.getLastRow(), headings.length).isBlank()) {
    throw new Error(`The ${headings.join(' and ')} columns in ${sheet.getName()} are in use.`);
  }
  sheet.getRange(1, firstColumn, 1, headings.length).setValues([headings]).setFontWeight('bold');
}

function readEvents_(spreadsheet, index, include = () => true) {
  const hasVisibility = hasManagedColumns_(index, BETTOR_VISIBILITY_COLUMN, BETTOR_VISIBILITY_HEADINGS);
  const hasLimits = hasManagedColumns_(index, BET_LIMIT_COLUMN, BET_LIMIT_HEADINGS);
  const width = hasLimits ? BET_LIMIT_COLUMN + BET_LIMIT_HEADINGS.length - 1
    : hasVisibility ? BETTOR_VISIBILITY_COLUMN : EVENT_COLUMNS.length;
  return rows_(index, width).flatMap((row, i) => {
    const [id, title, category, closes, currency, rules, outcome, tab, visibility, min, max] = row;
    if (!id || !include(row)) return [];
    const sheet = spreadsheet.getSheetByName(tab);
    const closesAt = asIso_(closes);
    const bets = [];
    const ledger = Object.create(null);
    for (const [betId, at, userId, side, cents, , settlementId, state] of rows_(sheet, 9)) {
      if (betId) bets.push({ id: betId, at: asIso_(at), userId, side, cents });
      if (settlementId) ledger[settlementId] = state;
    }
    return [{
      id, title, category, closesAt, currency, rules, outcome, bets, ledger, sheet, indexRow: i + 2,
      showBettors: hasVisibility && visibility === true,
      minBetCents: hasLimits ? Market.parseStake(min) : null, maxBetCents: hasLimits ? Market.parseStake(max) : null
    }];
  });
}

function asIso_(value) {
  return new Date(value).toISOString();
}

function createEvent_(spreadsheet, index, id, fields) {
  const hasLimits = Boolean(fields.minBetCents || fields.maxBetCents);
  if (hasLimits) ensureManagedColumns_(index, BET_LIMIT_COLUMN, BET_LIMIT_HEADINGS);
  const shortTitle = fields.title.replace(/[^a-zA-Z0-9 ]/g, '').trim().slice(0, 48);
  const tab = 'Market ' + id.slice(0, 8) + (shortTitle ? ' - ' + shortTitle : '');
  const amountHeading = fields.currency === 'PTS' ? 'Stake (hundredths of a point)' : 'Amount (cents)';
  makeTab_(spreadsheet, tab, [
    'Bet ID', 'Placed at (ISO)', 'Participant ID', 'Side', amountHeading, '',
    'Settlement ID', 'Settlement state', 'Updated at (ISO)', 'Updated by'
  ]);
  const row = [id, cellText_(fields.title), fields.category, fields.closesAt, fields.currency, cellText_(fields.rules), '', tab];
  if (hasLimits) row.push('', ...limitAmounts_(fields));
  index.appendRow(row);
}

function limitAmounts_(limits) {
  return [limits.minBetCents, limits.maxBetCents].map(limit => limit == null ? '' : limit / 100);
}

function writeChange_(index, person, action, change) {
  const { event } = change;
  if (action === 'bet') {
    const bet = change.bet;
    event.sheet.appendRow([bet.id, bet.at, bet.userId, bet.side, bet.cents]);
    event.bets.push(bet);
  } else if (action === 'resolve') {
    index.getRange(event.indexRow, 7).setValue(change.outcome);
    event.outcome = change.outcome;
  } else if (action === 'setBettorVisibility') {
    ensureManagedColumns_(index, BETTOR_VISIBILITY_COLUMN, BETTOR_VISIBILITY_HEADINGS);
    index.getRange(event.indexRow, BETTOR_VISIBILITY_COLUMN).setValue(change.showBettors);
    event.showBettors = change.showBettors;
  } else if (action === 'setBetLimits') {
    ensureManagedColumns_(index, BET_LIMIT_COLUMN, BET_LIMIT_HEADINGS);
    index.getRange(event.indexRow, BET_LIMIT_COLUMN, 1, BET_LIMIT_HEADINGS.length)
      .setNumberFormat('0.00').setValues([limitAmounts_(change)]);
    event.minBetCents = change.minBetCents;
    event.maxBetCents = change.maxBetCents;
  } else if (action === 'settle') {
    const id = change.transfer.id;
    const entries = rows_(event.sheet, 9);
    const existing = entries.findIndex(row => row[6] === id);
    const firstFree = entries.findIndex(row => !row[6]);
    const offset = existing >= 0 ? existing : (firstFree >= 0 ? firstFree : entries.length);
    event.sheet.getRange(offset + 2, 7, 1, 4).setValues([[id, change.state, new Date().toISOString(), person.id]]);
    event.ledger[id] = change.state;
  }
}
