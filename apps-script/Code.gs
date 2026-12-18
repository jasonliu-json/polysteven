const FORECAST_SHEET_KEY = 'FORECAST_SHEET_ID';
const DRAFT_ID_KEY = 'FORECAST_DRAFT_EVENT_ID';
const INVITE_PATTERN = /^fc_[a-f0-9]{32}$/;
const SESSION_PATTERN = /^fcs_[a-f0-9]{64}$/;
const SESSION_PREFIX = 'FORECAST_SESSION_';
const SESSION_REFRESH_MS = 24 * 60 * 60 * 1000;
const SESSION_IDLE_MS = 90 * SESSION_REFRESH_MS;
const SITE_KEY_HASH = 'POLYSTEVEN_SITE_KEY_HASH';
const PUBLIC_SITE_ENABLED = 'POLYSTEVEN_PUBLIC_SITE_ENABLED';
const SITE_ACTIONS = ['state', 'signIn', 'signOut', 'inviteMember', 'chatHistory', 'postChat', 'setSubscription', 'bet', 'removeBet', 'previewResolution', 'resolve', 'settle', 'setBettorVisibility', 'setBetLimits'];
const CHAT_COLUMNS = ['Event ID', 'Sent at (PST)', 'Participant ID', 'Name', 'Message'];
const SUBSCRIPTION_COLUMNS = ['Event ID', 'Subscriber', 'Email', 'Subscribed at (PST)', 'Market'];
const EVENT_HEADERS = {
  id: 'ID', title: 'Question', category: 'Category', closes: 'Closes at (PST)', currency: 'Currency',
  outcome: 'Outcome', tab: 'Event tab', showBettors: 'Show bettor names', min: 'Minimum bet',
  max: 'Maximum bet', rules: 'Resolution rules'
};
const PST_ZONE_LABEL = 'PST (UTC−08:00 year-round)';
const PST_DEADLINE_NOTE = 'Enter YYYY-MM-DD HH:MM in PST, or an ISO timestamp with an explicit offset.';
const EVENT_SETTINGS = ['showBettors', 'min', 'max'];
const HKD_BET_DEFAULTS = [10, 200];
const DRAFT_BET_LIMIT_HEADINGS = ['Minimum per bet', 'Maximum per bet'];
const USER_COLUMNS = ['ID', 'Name', 'Invite code', 'Organizer'];
const INVITE_URL = 'https://polysteven.com/#invite/';
// Keep links out of the participant records read for authentication.
const INVITE_LINK_FORMULA = `=LET(invite,INDEX(C:C,ROW()),IF(REGEXMATCH(invite&"","${INVITE_PATTERN.source}"),HYPERLINK("${INVITE_URL}"&invite),""))`;
const ENTRY_PRICE_HEADING = 'Entry price (cents per share)';
const LOG_HEADERS = [ENTRY_PRICE_HEADING, 'Bet action', 'Share change'];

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
        const now = Date.now();
        const events = readEvents_(spreadsheet, spreadsheet.getSheetByName('Events'), undefined, now);
        const users = events.some(event => event.showBettors)
          ? rows_(spreadsheet.getSheetByName('Participants'), 2).map(([id, name]) => ({ id, name }))
          : [];
        return { ...Market.browse(events, users, now, speakerKey_), ...chatState_(spreadsheet, events), ...subscriptionState_(spreadsheet, null, body.input) };
      }) });
    }
    if (!SITE_ACTIONS.includes(body.action)) return siteResponse_({ error: 'Unknown action.' });
    if (body.action === 'setSubscription' && body.credential === '') {
      return siteResponse_({ result: withLock_(() => setSubscription_(spreadsheet_(), null, body.input)) });
    }
    if (!localSite && body.action !== 'signIn' && body.action !== 'chatHistory' &&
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
    if (properties.getProperty(FORECAST_SHEET_KEY)) {
      prepareInviteLinks_(spreadsheet.getSheetByName('Participants'));
      prepareChat_(spreadsheet);
      prepareSubscriptions_(spreadsheet);
      prepareMemberEmail_(spreadsheet);
      return '';
    }
    const index = makeTab_(spreadsheet, 'Events', Object.values(EVENT_HEADERS));
    index.setColumnWidth(4, 265);
    index.getRange('D2:D').setNumberFormat('@').setNote(PST_DEADLINE_NOTE);
    const users = makeTab_(spreadsheet, 'Participants', USER_COLUMNS);
    prepareInviteLinks_(users);
    prepareChat_(spreadsheet);
    prepareSubscriptions_(spreadsheet);
    prepareMemberEmail_(spreadsheet);
    prepareLogView_(spreadsheet);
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
  ui.alert('Share this link privately with ' + name + ':\n\n' + INVITE_URL + code + '\n\nManual invite code: ' + code);
}

function openForecastMarketDraft_() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const draft = withLock_(() => {
    const existing = spreadsheet.getSheetByName('Market draft');
    if (existing) {
      existing.getRange('B7').setValue(PST_ZONE_LABEL);
      existing.getRange('B5').setNote(PST_DEADLINE_NOTE);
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
      ['Time zone for local deadlines', PST_ZONE_LABEL],
      ['Status', 'Fill in the draft, then choose PolySteven → Publish market draft.']
    ]);
    sheet.getRange('B3').setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(Market.CATEGORIES, true).setAllowInvalid(false).build());
    setDraftStakeUnitValidation_(sheet);
    initializeDraftBetLimits_(sheet);
    sheet.getRange('B5').setNumberFormat('@').setNote(PST_DEADLINE_NOTE);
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
  if (draftBetLimitValues_(draft)) {
    draft.getRange('B9:B10').setNotes(HKD_BET_DEFAULTS.map(value => [
      `A blank field uses HKD ${value} on a new HKD market.`
    ]));
  }
}

function draftBetLimitValues_(draft) {
  const rows = draft.getRange('A9:B10').getValues();
  return DRAFT_BET_LIMIT_HEADINGS.every((heading, i) => rows[i][0] === heading)
    ? rows.map(row => row[1]) : null;
}

function newMarketLimits_(currency, values = []) {
  const amounts = HKD_BET_DEFAULTS.map((value, i) =>
    currency === 'HKD' && !String(values[i] ?? '').trim() ? value : values[i]);
  return Market.betLimitsFromUnits(...amounts);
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
      const layout = eventIndexLayout_(index);
      const ids = rows_(index, layout.width).map(row => row[layout.columns.id - 1]).filter(Boolean);
      const limitValues = draftBetLimitValues_(draft);
      if (!ids.includes(id)) {
        if (ids.length >= Market.LIMIT) throw new Error('This group already has 10 markets.');
        const [[title], [category], [unit], [closesAt], [rules]] = draft.getRange('B2:B6').getValues();
        const fields = Market.eventFields({
          title, category, currency: unit === 'Practice points' ? 'PTS' : unit, rules,
          closesAt: draftDeadline_(closesAt, spreadsheet.getSpreadsheetTimeZone())
        });
        const limits = newMarketLimits_(fields.currency, limitValues || []);
        properties.setProperty(DRAFT_ID_KEY, id);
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

// A date typed into Sheets may be returned as a Date in the workbook's own zone.
function draftDeadline_(value, sheetZone) {
  if (value instanceof Date) value = Utilities.formatDate(value, sheetZone, 'yyyy-MM-dd HH:mm:ss');
  const text = String(value).trim();
  const local = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?$/.exec(text);
  if (local) {
    const stamp = local[1] + 'T' + local[2] + (local[3] || ':00') + '.000-08:00';
    if (Number.isFinite(Date.parse(stamp)) && pstStamp_(stamp) === stamp) return asIso_(stamp);
  }
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(text) && Number.isFinite(Date.parse(text))) {
    return new Date(text).toISOString();
  }
  throw new Error('Enter a PST deadline, such as 2027-01-31 21:00.');
}

function marketRequest(credential, action, input) {
  if (action === 'chatHistory') {
    const book = spreadsheet_();
    requireChatEvent_(book, input?.eventId);
    return chatPage_(chatRows_(book), input.eventId, input.before);
  }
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
    const participants = spreadsheet.getSheetByName('Participants');
    const users = rows_(participants, USER_COLUMNS.length)
      .map(([id, name, invite, admin], i) => ({ id, name, invite, admin: admin === true, sheetRow: i + 2 }))
      .filter(user => user.id);
    // Invite authentication still works for pages left open before the update.
    const person = hasSession ? sessionUser_(properties, credential, users) : users.find(user => user.invite === credential);
    if (!person) throw new Error('Your invite code is invalid.');
    if (action === 'postChat') {
      if (!hasSession) throw new Error('Sign in to send a message.');
      return postChat_(spreadsheet, person, input);
    }
    if (action === 'setSubscription') {
      if (!hasSession) throw new Error('Sign in again to manage updates.');
      return setSubscription_(spreadsheet, person, input);
    }
    if (action === 'inviteMember') {
      if (!hasSession) throw new Error('Sign in to invite a friend.');
      return inviteMember_(participants, users, person, input);
    }
    const index = spreadsheet.getSheetByName('Events');
    // Use one clock reading under the lock for both the snapshot and the trade.
    const now = Date.now();
    const events = readEvents_(spreadsheet, index, undefined, now);
    const activeIds = new Set(events.map(event => event.id));
    const archive = spreadsheet.getSheetByName('Events archive');
    const archivedEvents = archive ? readEvents_(spreadsheet, archive,
      ({ id, currency, outcome }) => !activeIds.has(id) && currency !== 'PTS' && ['YES', 'NO'].includes(outcome)) : [];
    const data = { users, events, archivedEvents };
    const state = preferences => ({
      ...Market.publicState(data, person.id, now, speakerKey_),
      ...chatState_(spreadsheet, events),
      ...(preferences || subscriptionState_(spreadsheet, person, input))
    });
    if (action === 'signIn') {
      const snapshot = state();
      return { token: createSession_(properties, person), snapshot };
    }
    if (action === 'previewResolution') return Market.previewResolution(data, person, input || {}, now);
    if (action !== 'state') {
      const change = Market.apply(data, person, action, input || {}, now);
      if (change) {
        // Validate before recording. A retry of an accepted bet returns no
        // change, so it cannot restore a subscription removed in the meantime.
        const signup = action === 'bet' && input.subscriptionEmail
          ? { eventId: change.event.id, subscribe: true, email: validSubscriptionEmail_(input.subscriptionEmail) }
          : null;
        if (signup && !hasSession) throw new Error('Sign in again to manage updates.');
        writeChange_(index, person, action, change);
        SpreadsheetApp.flush();
        if (signup) {
          let preferences;
          try {
            preferences = setSubscription_(spreadsheet, person, signup);
          } catch {
            // The bet is already recorded. Return its state even if email signup failed.
            try { preferences = subscriptionState_(spreadsheet, person, input); }
            catch { preferences = { subscriptions: [], subscriptionUnavailable: true }; }
          }
          return state(preferences);
        }
      }
    }
    return state();
  });
}

// Keep the original posting name and the private participant ID in the Sheet.
function prepareChat_(book) {
  const sheet = makeTab_(book, 'Market chat', CHAT_COLUMNS);
  [305, 245, 305, 180, 480].forEach((width, i) => sheet.setColumnWidth(i + 1, width));
  sheet.getRange('A2:E').setNumberFormat('@');
  return sheet;
}

function chatRows_(book) {
  const sheet = book.getSheetByName('Market chat');
  if (!sheet) return [];
  const [headers, ...rows] = sheet.getDataRange().getValues();
  if (CHAT_COLUMNS.some((name, i) => headers[i] !== name)) throw new Error('Check the Market chat headings.');
  return rows.filter(row => row[0] && Number.isFinite(Date.parse(row[1])) && row[2]);
}

// Match postings to public holdings without exporting participant IDs. Scope
// keys to one event so renames and duplicate display names are unambiguous.
function speakerKey_(eventId, userId) {
  return digest_(JSON.stringify(['chat', eventId, userId])).slice(0, 22);
}

function publicMessage_([id, at, author, name, text]) {
  return { at: asIso_(at), name: String(name), text: String(text), speaker: speakerKey_(id, author) };
}

function chatState_(book, events) {
  const rows = chatRows_(book);
  const chats = Object.create(null);
  for (const event of events) chats[event.id] = { count: 0, latest: [] };
  for (const row of rows) {
    const chat = chats[row[0]];
    if (!chat || row[4] === '') continue;
    chat.count++;
    chat.latest.push(row);
    if (chat.latest.length > 3) chat.latest.shift();
  }
  for (const chat of Object.values(chats)) chat.latest = chat.latest.map(publicMessage_);
  return { chats };
}

function chatPage_(rows, eventId, before) {
  const messages = rows.filter(row => row[0] === eventId && row[4] !== '');
  const end = Number.isSafeInteger(before) && before >= 0 ? Math.min(before, messages.length) : messages.length;
  const start = Math.max(0, end - 60);
  return { count: messages.length, start, messages: messages.slice(start, end).map(publicMessage_) };
}

function requireChatEvent_(book, eventId) {
  const index = book.getSheetByName('Events');
  const { columns } = eventIndexLayout_(index);
  if (typeof eventId !== 'string' || !eventId || !rows_(index, columns.id).some(row => row[columns.id - 1] === eventId)) {
    throw new Error('This market is no longer available.');
  }
}

// Called inside the script lock after verifying the signed-in participant.
function postChat_(book, person, input) {
  const text = typeof input?.text === 'string' ? input.text.trim() : '';
  if (!text || text.length > 400 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) {
    throw new Error('Enter a message of up to 400 characters.');
  }
  if (/fcs?_[a-f0-9]{32}/i.test(text)) throw new Error('Keep private invite codes and sign-in links out of public chat.');
  const eventId = input.eventId;
  requireChatEvent_(book, eventId);
  const rows = chatRows_(book);
  const sheet = book.getSheetByName('Market chat') || prepareChat_(book);
  const row = [eventId, pstStamp_(Date.now()), person.id, person.name, text];
  sheet.appendRow(row.map(value => cellText_(String(value))));
  SpreadsheetApp.flush();
  rows.push(row);
  return chatPage_(rows, eventId);
}

function prepareSubscriptions_(spreadsheet) {
  const sheet = makeTab_(spreadsheet, 'Subscriptions', SUBSCRIPTION_COLUMNS);
  [310, 380, 250, 245, 360].forEach((width, i) => sheet.setColumnWidth(i + 1, width));
  sheet.getRange('A2:E').setNumberFormat('@');
  return sheet;
}

// The private Participants tab keeps a reusable address and a live summary.
// The destination chosen for each event stays on its own Subscriptions row.
const EMAIL_HEADERS = ['Email', 'Subscribed markets'];
const SUBSCRIBED_MARKETS = '=IFNA(TEXTJOIN(" · ",TRUE,FILTER(Subscriptions!E:E,Subscriptions!B:B=INDEX(A:A,ROW()),Subscriptions!C:C<>"")),"")';

function prepareMemberEmail_(book) {
  const members = book.getSheetByName('Participants');
  const subscriptions = book.getSheetByName('Subscriptions');
  const headers = members.getRange('A1:F1').getValues()[0];
  if (headers.join('|') !== [...USER_COLUMNS, 'Invite link', 'Invited by'].join('|') ||
      subscriptions.getRange('A1:E1').getValues()[0].join('|') !== SUBSCRIPTION_COLUMNS.join('|')) {
    throw new Error('Check Participants and Subscriptions headings.');
  }
  const width = members.getMaxColumns();
  if (width < 8) members.insertColumnsAfter(width, 8 - width);
  const fields = members.getRange('G1:H1');
  if (fields.getValues()[0].join('|') !== EMAIL_HEADERS.join('|') && !members.getRange('G:H').isBlank()) {
    throw new Error('Participants columns G and H are already in use.');
  }
  const ids = rows_(members, 1).map(row => row[0]);
  if (new Set(ids.filter(Boolean)).size !== ids.filter(Boolean).length) throw new Error('Duplicate participant ID.');
  fields.setValues([EMAIL_HEADERS]).setFontWeight('bold').setNotes([[
    'Private. Prefills this account’s email when subscribing to another market.',
    'Automatic summary. See Subscriptions for exact per-market email addresses.'
  ]]);
  members.setColumnWidth(7, 255).setColumnWidth(8, 390);
  members.getRange('G2:G').setNumberFormat('@');
  const latest = latestEmails_(rows_(subscriptions, 4));
  if (ids.length) {
    ids.forEach((id, i) => {
      if (!latest.has(id)) return;
      const cell = members.getRange(i + 2, 7);
      if (cell.isBlank()) cell.setValue(cellText_(latest.get(id).address));
    });
    members.getRange(2, 8, ids.length, 1).setFormulas(ids.map(id => [id ? SUBSCRIBED_MARKETS : '']));
  }
  SpreadsheetApp.flush();
}

// Resolve only the authenticated account's cell. Never accept a row or ID
// supplied by a client, or include email in the shared user list.
function memberEmailCell_(book, person) {
  const members = book.getSheetByName('Participants');
  if (!members || members.getRange('G1').getValue() !== EMAIL_HEADERS[0]) return null;
  const row = person.sheetRow;
  if (!row || members.getRange(row, 1).getValue() !== person.id) throw new Error('Participant changed. Refresh and try again.');
  return members.getRange(row, 7);
}

function subscriberKeys_(person, input) {
  if (person) return [person.id];
  const keys = [];
  const key = input?.guestKey;
  if (typeof key === 'string' && /^[a-f0-9]{32}$/.test(key)) keys.push('guest:' + digest_(key));
  return keys;
}

function validSubscriptionEmail_(value) {
  const email = typeof value === 'string' ? value.trim() : '';
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email) ||
      email.startsWith('.') || email.includes('..') || email.includes('.@') || email.indexOf('@') > 64) {
    throw new Error('Enter a valid email address.');
  }
  return email;
}

// Use signup time, even when the organizer has sorted the Sheet. Later rows
// break ties and provide a fallback for old records with missing dates.
function latestEmails_(rows) {
  const latest = new Map();
  for (const [event, owner, email, at] of rows) {
    if (!event || !owner || !email) continue;
    const time = new Date(at).getTime();
    const rank = Number.isFinite(time) ? time : -Infinity;
    if (!latest.has(owner) || rank >= latest.get(owner).rank) {
      latest.set(owner, { rank, address: String(email).trim() });
    }
  }
  return latest;
}

// Only a verified account or the browser holding the original guest key can
// see its own destinations. Never attach addresses to shared market records.
function subscriptionState_(spreadsheet, person, input) {
  const keys = subscriberKeys_(person, input);
  if (!keys.length) return { subscriptions: [] };
  const sheet = spreadsheet.getSheetByName('Subscriptions');
  if (!sheet) return { subscriptions: [] };
  const subscriptions = rows_(sheet, 4).filter(([id, owner, email]) => id && keys.includes(owner) && email);
  const subscriptionEmails = Object.create(null);
  for (const [id, , email] of subscriptions) {
    const addresses = subscriptionEmails[id] || (subscriptionEmails[id] = []);
    const address = String(email).trim();
    if (!addresses.some(a => a.toLowerCase() === address.toLowerCase())) addresses.push(address);
  }
  const result = { subscriptions: Object.keys(subscriptionEmails), subscriptionEmails };
  if (person) {
    const saved = memberEmailCell_(spreadsheet, person);
    result.savedEmail = latestEmails_(subscriptions).get(person.id)?.address || String(saved?.getValue() || '');
  }
  return result;
}

function setSubscription_(spreadsheet, person, input) {
  const keys = subscriberKeys_(person, input);
  if (!keys.length || typeof input?.subscribe !== 'boolean' || typeof input.eventId !== 'string' || !input.eventId) {
    throw new Error('Invalid subscription request.');
  }
  const { eventId, subscribe } = input;
  const email = subscribe ? validSubscriptionEmail_(input.email) : '';
  const index = spreadsheet.getSheetByName('Events');
  const { columns, width } = eventIndexLayout_(index);
  const event = rows_(index, width).find(row => row[columns.id - 1] === eventId);
  if (subscribe && !event) throw new Error('This market is no longer available.');
  const sheet = makeTab_(spreadsheet, 'Subscriptions', SUBSCRIPTION_COLUMNS);
  const rows = rows_(sheet, 4);
  const matches = ([id, owner]) => id === eventId && keys.includes(owner);
  const matching = rows.filter(matches);
  const saved = person ? memberEmailCell_(spreadsheet, person) : null;
  if (subscribe && !matching.some(row => row[2])) {
    sheet.appendRow([eventId, keys[0], cellText_(email), pstStamp_(Date.now()), cellText_(event[columns.title - 1])]);
    if (saved) saved.setValue(cellText_(email));
  } else if (!subscribe && matching.length) {
    // Only remove a guest duplicate when the browser proves possession of
    // its key and the signed-in member already subscribed that same address.
    const guests = person ? subscriberKeys_(null, input) : [];
    const normalize = value => String(value || '').trim().toLowerCase();
    const addresses = new Set(matching.map(row => normalize(row[2])).filter(Boolean));
    for (let i = rows.length - 1; i >= 0; i--) {
      const [id, owner, address] = rows[i];
      if (matches(rows[i]) || (id === eventId && guests.includes(owner) && addresses.has(normalize(address)))) {
        sheet.deleteRow(i + 2);
      }
    }
    if (saved) {
      const remaining = rows.filter(([id, owner]) => id !== eventId && owner === person.id);
      saved.setValue(cellText_(latestEmails_(remaining).get(person.id)?.address || ''));
    }
  }
  SpreadsheetApp.flush();
  return subscriptionState_(spreadsheet, person, input);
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

function prepareInviteLinks_(sheet) {
  const headers = sheet.getRange(1, 1, 1, USER_COLUMNS.length).getValues()[0];
  if (USER_COLUMNS.some((name, i) => headers[i] !== name)) throw new Error('Unexpected Participants layout.');
  const columns = sheet.getMaxColumns();
  if (columns < 6) sheet.insertColumnsAfter(columns, 6 - columns);
  const inviter = sheet.getRange('F1');
  if (inviter.getValue() !== 'Invited by' && !sheet.getRange('F:F').isBlank()) {
    throw new Error('Column F of Participants is already in use.');
  }
  const header = sheet.getRange('E1');
  if (header.getValue() !== 'Invite link' && !sheet.getRange('E:E').isBlank()) {
    throw new Error('Column E of Participants is already in use.');
  }
  header.setValue('Invite link').setFontWeight('bold')
    .setNote('Private sign-in links. Share each link only with its owner. Never share the organizer link.');
  sheet.setColumnWidth(5, 530);
  inviter.setValue('Invited by').setFontWeight('bold')
    .setNote('The inviting participant’s current nickname. Blank if no inviter was recorded.');
  sheet.setColumnWidth(6, 200);
  const count = sheet.getLastRow() - 1;
  if (count > 0) sheet.getRange(2, 5, count, 1).setFormula(INVITE_LINK_FORMULA);
}

function inviteMember_(sheet, users, person, input) {
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 60 || /[\x00-\x1f\x7f]/.test(name)) {
    throw new Error('Enter a nickname of 1 to 60 characters on one line.');
  }
  const key = value => String(value).trim().normalize('NFKC').toLowerCase();
  if (users.some(user => key(user.name) === key(name))) {
    throw new Error('That nickname is already in use. Choose another or ask the organizer for the original link.');
  }
  if (sheet.getRange('F1').getValue() !== 'Invited by') throw new Error('Ask the organizer to finish setting up invitations.');
  // Only the authenticated account can be the inviter. The lookup follows renames.
  const inviter = `=IFNA(VLOOKUP("${String(person.id).replace(/"/g, '""')}",A:B,2,FALSE),"Former participant")`;
  const code = addUser_(sheet, name, false, inviter);
  return { name, link: INVITE_URL + code };
}

function addUser_(sheet, name, isAdmin, inviter = 'Organizer (Sheet)') {
  const invite = 'fc_' + Utilities.getUuid().replace(/-/g, '');
  sheet.appendRow([Utilities.getUuid(), cellText_(name), invite, isAdmin, INVITE_LINK_FORMULA, isAdmin ? '' : inviter, '', SUBSCRIBED_MARKETS]);
  SpreadsheetApp.flush();
  return invite;
}

function rows_(sheet, columns) {
  const length = sheet.getLastRow() - 1;
  return length > 0 ? sheet.getRange(2, 1, length, columns).getValues() : [];
}

function eventIndexLayout_(index) {
  const width = Math.max(1, index.getLastColumn());
  const [headings] = index.getRange(1, 1, 1, width).getValues();
  const columns = Object.fromEntries(Object.entries(EVENT_HEADERS)
    .map(([key, heading]) => [key, headings.indexOf(heading) + 1]));
  if (!columns.closes) columns.closes = headings.indexOf('Closes at (ISO)') + 1;
  const missing = Object.keys(columns).filter(key => !columns[key] && !EVENT_SETTINGS.includes(key));
  if (missing.length) throw new Error(`${index.getName()} is missing ${missing.map(key => EVENT_HEADERS[key]).join(', ')}.`);
  return { columns, width };
}

function ensureEventFields_(index, fields) {
  const layout = eventIndexLayout_(index);
  const missing = fields.filter(key => !layout.columns[key]);
  if (!missing.length) return layout;
  const last = layout.width + missing.length;
  const first = layout.columns.rules === layout.width ? layout.columns.rules : layout.width + 1;
  if (first === layout.columns.rules) {
    index.insertColumnsBefore(first, missing.length);
  } else if (last > index.getMaxColumns()) {
    const width = index.getMaxColumns();
    index.insertColumnsAfter(width, last - width);
  }
  index.getRange(1, first, 1, missing.length).setValues([missing.map(key => EVENT_HEADERS[key])]).setFontWeight('bold');
  return eventIndexLayout_(index);
}

function readEvents_(spreadsheet, index, include = () => true, now = Date.now()) {
  if (index.getLastRow() < 2) return [];
  const { columns, width } = eventIndexLayout_(index);
  return rows_(index, width).flatMap((row, i) => {
    const value = key => row[columns[key] - 1];
    const id = value('id');
    const currency = value('currency');
    const outcome = value('outcome');
    if (!id || !include({ id, currency, outcome })) return [];
    const sheet = spreadsheet.getSheetByName(value('tab'));
    const log = logColumns_(sheet);
    const additions = [];
    const removals = new Map();
    const opening = new Map();
    const ledger = Object.create(null);
    for (const row of rows_(sheet, log.width)) {
      const [betId, at, userId, side, cents, , settlementId, state] = row;
      if (settlementId) ledger[settlementId] = state;
      if (betId) {
        if (row[log.action - 1] === 'Allocated') {
          const units = Math.round(row[log.shares - 1] * 1000000);
          if (!Number.isSafeInteger(units) || units < 0 || opening.has(betId)) {
            throw new Error('Check the opening share rows in ' + sheet.getName() + '.');
          }
          opening.set(betId, String(units));
          continue;
        }
        if (row[log.action - 1] === 'Removed') {
          removals.set(betId, asIso_(at));
          continue;
        }
        const price = row[log.price - 1];
        if (price != null && price !== '' && (!Number.isInteger(price) || price < 1 || price > 99)) {
          throw new Error('Invalid share entry price in ' + sheet.getName() + '.');
        }
        additions.push({ id: betId, at: asIso_(at), userId, side, cents, entryPriceCents: price || undefined });
      }
    }
    const bets = [];
    const removedBets = [];
    for (const bet of additions) {
      if (opening.has(bet.id)) bet.openingMicroshares = opening.get(bet.id);
      if (removals.has(bet.id)) removedBets.push({ ...bet, removedAt: removals.get(bet.id) });
      else bets.push(bet);
    }
    let limits;
    try {
      limits = Market.betLimitsFromUnits(value('min'), value('max'));
    } catch {
      limits = { minBetCents: null, maxBetCents: null, invalidLimits: true };
    }
    const visibility = value('showBettors');
    const event = {
      id, currency, outcome, bets, removedBets, ledger, sheet, indexRow: i + 2,
      title: value('title'), category: value('category'), closesAt: value('closes') instanceof Date ? asIso_(value('closes')) : draftDeadline_(value('closes')), rules: value('rules'),
      showBettors: visibility === undefined || visibility === '' || visibility === true, ...limits
    };
    const allocated = Market.activateOpening(event, now);
    if (allocated.length) writeOpening_(sheet, allocated);
    return [event];
  });
}

// First request after midnight, under the same script lock as bets and reversals.
// One batch, linked to the original bet IDs, with no extra stake or entry price.
function writeOpening_(sheet, bets) {
  const log = logColumns_(sheet, true);
  const stamp = pstStamp_(Market.ENTRY_PRICING_START);
  const values = bets.map(bet => {
    const row = Array(log.width).fill('');
    row.splice(0, 5, bet.id, stamp, bet.userId, bet.side, 0);
    row[log.action - 1] = 'Allocated';
    row[log.shares - 1] = Number(bet.openingMicroshares) / 1000000;
    return row;
  });
  const last = sheet.getLastRow();
  const extra = last + values.length - sheet.getMaxRows();
  if (extra > 0) sheet.insertRowsAfter(sheet.getMaxRows(), extra);
  sheet.getRange(last + 1, 1, values.length, log.width).setValues(values);
  SpreadsheetApp.flush();
}

function logColumns_(sheet, initialize = false) {
  const width = Math.max(10, sheet.getLastColumn());
  const headings = width > 10 ? sheet.getRange(1, 11, 1, width - 10).getValues()[0] : [];
  const missing = LOG_HEADERS.filter(heading => !headings.includes(heading));
  if (initialize && missing.length) {
    const max = sheet.getMaxColumns();
    if (max < width + missing.length) sheet.insertColumnsAfter(max, width + missing.length - max);
    sheet.getRange(1, width + 1, 1, missing.length).setValues([missing]).setFontWeight('bold');
    headings.push(...missing);
  }
  const [price, action, shares] = LOG_HEADERS.map(heading => {
    const offset = headings.indexOf(heading);
    return offset < 0 ? 0 : 11 + offset;
  });
  return { price, action, shares, width: Math.max(10, price, action, shares) };
}

function shareChange_(bet) {
  if (!Market.hasShares(bet)) return 0;
  const quantity = Number(Market.pricedShares(bet)) / 1000000;
  return bet.removedAt ? -quantity : quantity;
}

// Keep internal instants canonical for comparisons. Sheet timestamps retain milliseconds.
function pstStamp_(value) {
  return new Date(new Date(value).getTime() - 8 * 3600000).toISOString().replace(/Z$/, '-08:00');
}

function asIso_(value) {
  return new Date(value).toISOString();
}

function createEvent_(spreadsheet, index, id, fields) {
  const hasLimits = Boolean(fields.minBetCents || fields.maxBetCents);
  const { columns, width } = hasLimits ? ensureEventFields_(index, ['min', 'max']) : eventIndexLayout_(index);
  const shortTitle = fields.title.replace(/[^a-zA-Z0-9 ]/g, '').trim().slice(0, 48);
  const tab = 'Market ' + id.slice(0, 8) + (shortTitle ? ' - ' + shortTitle : '');
  const amountHeading = fields.currency === 'PTS' ? 'Stake (hundredths of a point)' : 'Amount (cents)';
  const eventSheet = makeTab_(spreadsheet, tab, [
    'Bet ID', 'Placed at (PST)', 'Participant ID', 'Side', amountHeading, '',
    'Settlement ID', 'Settlement state', 'Updated at (PST)', 'Updated by'
  ]);
  eventSheet.setColumnWidth(2, 265).setColumnWidth(9, 265);
  logColumns_(eventSheet, true);
  const row = Array(width).fill('');
  const values = {
    id, tab, title: cellText_(fields.title), category: fields.category, closes: pstStamp_(fields.closesAt),
    currency: fields.currency, rules: cellText_(fields.rules)
  };
  for (const [key, value] of Object.entries(values)) row[columns[key] - 1] = value;
  if (hasLimits) {
    row[columns.min - 1] = limitAmount_(fields.minBetCents);
    row[columns.max - 1] = limitAmount_(fields.maxBetCents);
  }
  index.appendRow(row);
}

function limitAmount_(cents) {
  return cents == null ? '' : cents / 100;
}

function writeChange_(index, person, action, change) {
  const { event } = change;
  if (action === 'bet' || action === 'removeBet') {
    // One appended row is both the audit record and the change to the active position.
    const { bet } = change;
    const log = logColumns_(event.sheet, true);
    const row = Array(log.width).fill('');
    const cents = bet.removedAt ? -bet.cents : bet.cents;
    row.splice(0, 5, bet.id, pstStamp_(bet.removedAt || bet.at), bet.userId, bet.side, cents);
    row[log.price - 1] = bet.entryPriceCents ?? '';
    row[log.action - 1] = bet.removedAt ? 'Removed' : 'Added';
    row[log.shares - 1] = shareChange_(bet);
    event.sheet.appendRow(row);
    Market.recordBetChange(event, bet);
  } else if (action === 'resolve') {
    index.getRange(event.indexRow, eventIndexLayout_(index).columns.outcome).setValue(change.outcome);
    event.outcome = change.outcome;
  } else if (action === 'setBettorVisibility') {
    const { columns } = ensureEventFields_(index, ['showBettors']);
    index.getRange(event.indexRow, columns.showBettors).setValue(change.showBettors);
    event.showBettors = change.showBettors;
  } else if (action === 'setBetLimits') {
    const { columns } = ensureEventFields_(index, ['min', 'max']);
    const minimum = limitAmount_(change.minBetCents);
    const maximum = limitAmount_(change.maxBetCents);
    if (columns.max === columns.min + 1) {
      index.getRange(event.indexRow, columns.min, 1, 2).setValues([[minimum, maximum]]);
    } else {
      index.getRange(event.indexRow, columns.min).setValue(minimum);
      index.getRange(event.indexRow, columns.max).setValue(maximum);
    }
    event.minBetCents = change.minBetCents;
    event.maxBetCents = change.maxBetCents;
    event.invalidLimits = false;
  } else if (action === 'settle') {
    const id = change.transfer.id;
    const entries = rows_(event.sheet, 9);
    const existing = entries.findIndex(row => row[6] === id);
    const firstFree = entries.findIndex(row => !row[6]);
    const offset = existing >= 0 ? existing : (firstFree >= 0 ? firstFree : entries.length);
    event.sheet.getRange(offset + 2, 7, 1, 4).setValues([[id, change.state, pstStamp_(Date.now()), person.id]]);
    event.ledger[id] = change.state;
  }
}

// The overview reads the same append-only rows as the app. New event tabs join it through Events.
function prepareLogView_(book) {
  const headings = ['Timestamp (PST)', 'Market', 'Action', 'Bettor', 'Side', 'Unit',
    'Stake change', 'Share change', 'Entry price', 'Bet ID'];
  const sheet = makeTab_(book, 'Event log', headings);
  if (!sheet.getRange('A2').isBlank()) return sheet;
  sheet.getRange('A2').setFormula(logViewFormula_());
  styleLogSides_(sheet);
  sheet.getRange('A1:J1').setBackground('#1c393c').setFontColor('#ffffff');
  sheet.setColumnWidth(1,215).setColumnWidth(2,330).setColumnWidth(4,140).setColumnWidth(10,280);
  sheet.setColumnWidths(7,3,130);
  sheet.getRange('G2:G').setNumberFormat('0.00');
  sheet.getRange('I2:I').setNumberFormat('0.00');
  return sheet;
}

// Match the site’s side colors while keeping text readable on a light sheet.
function styleLogSides_(sheet) {
  const range = sheet.getRange('E2:E');
  const rules = [['YES', '#243d32', '#a4f1bb'], ['NO', '#3a2b32', '#f4aab0']].map(([side, bg, fg]) =>
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(side).setBackground(bg)
      .setFontColor(fg).setBold(true).setRanges([range]).build());
  sheet.setConditionalFormatRules([...rules, ...sheet.getConditionalFormatRules()]);
}

// Normalize legacy UTC and new PST rows before sorting, retaining milliseconds for ordering.
function logViewFormula_() {
  return `=LET(
    tabs,IFNA(FILTER(Events!G2:G,Events!A2:A<>"",Events!G2:G<>""),""),
    entries,REDUCE({"","","","","","","","","",""},tabs,LAMBDA(acc,tabname,
      IF(tabname="",acc,LET(
        source,INDIRECT("'"&SUBSTITUTE(tabname,"'","''")&"'!A2:M"),
        ids,CHOOSECOLS(source,1),
        IF(COUNTA(ids)=0,acc,LET(
          data,FILTER(source,ids<>""),
          keys,CHOOSECOLS(data,1),
          price,CHOOSECOLS(data,11),
          stamps,CHOOSECOLS(data,2),
          pst,ARRAYFORMULA(IF(RIGHT(stamps,6)="-08:00",SUBSTITUTE(LEFT(stamps,23),"T"," "),
            TEXT(DATE(VALUE(LEFT(stamps,4)),VALUE(MID(stamps,6,2)),VALUE(MID(stamps,9,2)))+
              TIME(VALUE(MID(stamps,12,2)),VALUE(MID(stamps,15,2)),VALUE(MID(stamps,18,2)))-8/24,
              "yyyy-mm-dd hh:mm:ss")&MID(stamps,20,4))),
          VSTACK(acc,HSTACK(
            pst,
            ARRAYFORMULA(IF(keys<>"",XLOOKUP(tabname,Events!G2:G,Events!B2:B),"")),
            CHOOSECOLS(data,12),
            ARRAYFORMULA(IFNA(VLOOKUP(CHOOSECOLS(data,3),Participants!A:B,2,FALSE),"Former member")),
            CHOOSECOLS(data,4),
            ARRAYFORMULA(IF(keys<>"",XLOOKUP(tabname,Events!G2:G,Events!E2:E),"")),
            ARRAYFORMULA(CHOOSECOLS(data,5)/100),
            CHOOSECOLS(data,13),
            ARRAYFORMULA(IF(price="","",price/100)),
            keys
          ))
        ))
      ))
    )),
    IFNA(LET(
      ordered,SORT(FILTER(entries,CHOOSECOLS(entries,1)<>""),1,FALSE),
      HSTACK(ARRAYFORMULA(LEFT(CHOOSECOLS(ordered,1),19)&" PST"),CHOOSECOLS(ordered,2,3,4,5,6,7,8,9,10))
    ),"")
  )`;
}
