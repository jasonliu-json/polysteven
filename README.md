# PolySteven

[Open PolySteven](https://polysteven.com/) to browse markets. Members use private links or invite codes to bet and view their own activity. The organizer manages participants and markets from the private Google Sheet and resolves markets on the site.

### Share a market

Open the market and copy its address, for example [polysteven.com/#market/gf-2027](https://polysteven.com/#market/gf-2027). Anyone can browse the link. An older link containing the market ID still opens the same market and updates the address bar. Invite links remain private.

The five initial short names are fixed in [market-links.js](market-links.js). New markets get a short name from their question, with a number added to distinguish duplicates. To keep a generated name through later question edits, pin its ID and name in that file and update both the website and the organizer alerts project. Keep IDs in Sheets unchanged.

## Organizer quick reference

| Task | Where to do it |
| --- | --- |
| Create an invite | Live site → **Invite**, or Google Sheets → **PolySteven → Add participant** |
| Set an event’s bet limits | **Events** → **Minimum bet** (I) and **Maximum bet** (J). For a draft, use **Market draft** → B9 and B10. |
| Start a market | Google Sheets → **PolySteven → New market**, then **Publish market draft** |
| Close betting | Wait for the deadline in **Events**. To close early, update that market’s deadline in column D. |
| Resolve a market | Live site → closed market → **Resolve market → Preview settlement → Confirm outcome** |
| Review what people owe | Live site → **Balances** |

## 1. Add participants and send invites

1. Open the private Google Sheet with the account that owns or manages it. Wait for the **PolySteven** menu to appear after opening the sheet.
2. Choose **PolySteven → Add participant**. Enter a recognizable display name or nickname and click **OK**. The dialog shows the new private link and manual code.
3. In **Participants**, find the nickname in B. Copy the **Invite link** from E and send it privately to that person. Anyone who has the link can act as that participant. Never share the organizer’s link or code (the row with `TRUE` in D).
4. Opening the link signs the recipient in, replacing any account already signed in on that browser. The site removes the invite from the address bar and remembers the session. Check the displayed name before placing a bet. To switch devices, open the original link on the new device.
5. The recipient can also click **Sign in** in the header and enter their code from C. Guests who choose **Yes** or **No** see the invite prompt first. Signing in returns them to that market and side if betting is still open.
6. HKD stakes start at HKD 50. The buttons and arrow keys jump between HKD 10, 50, 100, 150 and 200. You can also type a custom amount with up to two decimal places. From HKD 75, down goes to HKD 50 and up goes to HKD 100. Each arrow turns gray when there’s no valid preset in that direction. Market limits and available shares still apply. Only **Place bet** submits the stake. **My activity** shows recorded bets.

Column E uses the same code as C. To revoke access, clear only C. The link disappears and previous sessions fail their next server check. Keep the ID and name for historical bets. Replacing C with a fresh unique code updates E automatically. Leave the formulas in E intact. For a Sheet created before invite links, run **PolySteven → Set up this spreadsheet** once after updating the script to set up E and F.

### Invite a friend from the website

1. Sign in and select **Invite** beside your avatar, or open your account and choose **Invite a friend**.
2. Enter a nickname of 1–60 characters. Choose a name that is not already in use. It may appear on public bets.
3. Select **Invite**. This creates a regular participant immediately and displays their private link. If automatic copying is blocked, click the copy icon to the right of the read-only link or select the link and copy it manually.
4. Send the link privately to that person. PolySteven does not send it for you. If you lose it, ask the organizer to retrieve the link from column E.

**Invited by** in column F follows the inviting account’s nickname using its stable ID. Accounts added through the Sheet menu show **Organizer (Sheet)**. Older rows with no recorded inviter are blank. Inviting a friend never grants organizer access.

## 2. Start betting on a new market

1. In the Sheet, choose **PolySteven → New market**. The **Market draft** tab opens.
2. Fill in the values in column B.

   | Cell | What to enter |
   | --- | --- |
   | B2 | A question that can be answered Yes or No, between 8 and 110 characters |
   | B3 | A category from the dropdown |
   | B4 | **HKD** by default. The dropdown also supports **CAD**, **USD**, and **Practice points**. |
   | B5 | A future cutoff such as `2027-01-31 21:00` in PST (UTC−8 year-round), as shown in B7. An ISO timestamp such as `2027-01-31T21:00:00-08:00` also works. |
   | B6 | The criteria for Yes and No, the evidence to use, and when to void an inconclusive result |
   | B9 | Minimum amount per bet. Blank uses HKD 10 on an HKD market. |
   | B10 | Maximum amount per bet. Blank uses HKD 200 on an HKD market. |

3. Choose **PolySteven → Publish market draft**. When **Market published** appears, refresh the site and open the market. Betting opens as soon as the draft is published.
4. Check the new row in **Events**. Column G lists the **Event tab**, and **Resolution rules** is the last column. The script creates the event tab and records one row for each addition, opening allocation or removal. Each row includes the bet ID, timestamp, participant ID, side and stake. For example, `725` represents 7.25 practice points or 7.25 units of the market’s currency.

The **Events** index holds up to 10 markets, including closed and resolved markets that are still listed. Practice points let you test the whole flow without a cash stake.

### Change a market’s bet limits

Open **Events** in Google Sheets and find the market by its question. Enter the amounts in **Minimum bet** (I) and **Maximum bet** (J). Enter numbers in the market’s stake unit, such as `10` for HKD 10. Clear either cell to remove that bound on a published market. The limits apply to each new bet on that market. Everyone can see them on the market page, and the server checks them when a bet is submitted. You can also change them from **Edit bet limits** on an open market while signed in with the organizer invite.

### Choose whether visitors see bettor names, stakes and shares

The **Bettors** panel shows Yes on the left in green and No on the right in red. Each column ranks bettors by shares held on that side, largest first. Multiple bets on the same side are combined. A bettor holding both sides appears in both columns with separate stakes and percentages.

Percentages use the whole market as the denominator and display up to one decimal place. Rankings use unrounded quantities. The featured market uses all 100 shares, including available shares. Until January 1, its percentages are projections based on active stakes. Other markets show the share of total stake until shares are issued, then the share of all issued shares.

To change visibility, sign in with the organizer invite, open the market, and click **Show bettor names, sides, stakes and shares to visitors** in **Bettors**. The toggle applies to that market. The organizer can always see the list. Markets previously set to private stay private until the organizer turns visibility on.

### Share pricing from January 1, 2027

Starting at midnight PST on January 1, 2027, new bets buy shares. The bet form shows the price and share count before you submit. A stake of HKD 10 at HKD 0.40 per share buys 25 shares. The server locks the price when it records the bet. If the quote changes before submission, the form asks you to review it again.

Each side starts with a virtual stake of 100 in the market’s stake unit. The app uses those amounts and the market’s recorded Yes and No stakes to quote prices from 0.01 to 0.99 per share. The virtual stakes affect quotes only. The app records the entry price in the event tab and shows it in **My activity**.

### Opening allocation for the 2027 girlfriend market

At midnight PST on January 1, 2027, the featured market splits **100 shares total** across Yes and No. Each person receives 100 × their active stake ÷ all active stakes. For example, HKD 200 of HKD 500 earns 40 shares. Each person's shares are divided across their original bets in proportion to the amounts, preserving each side. Rounding uses largest remainders at six decimal places so the total is exactly 100.

No organizer action is needed. The first app request at or after the cutoff records one **Allocated** row per eligible bet in Sheets, effective at midnight, with zero change in stake. Bets removed before midnight are excluded. Once assigned, shares stay fixed. Removing a bet releases only its shares. No one else’s allocation changes.

If there are active bets at midnight, all 100 shares are taken. If there are none, all 100 are available. Later bets can buy available shares at the quoted entry price. A side becomes unavailable when the remaining shares cost less than the minimum bet. No additional shares are issued.

### Remove a bet and review the event log

While a market is open, members can remove their own whole bet under **Your bets** on the market page or **My activity**. Choose **Remove bet**, check the stake and shares, then **Confirm removal**. This reverses the original stake and releases all shares bought with that bet. A removed bet contributes to the history only. Other bettors keep their entry prices.

Open **Trading floor** on an event to review the event log. Green indicates Yes and red indicates No for both additions and removals. The sign shows the direction of each change. Anyone can read these logs. All site timestamps, chart dates and organizer logs use Pacific Standard Time (PST, UTC−8) year-round. Market deadlines, bet records and settlement updates in Sheets use the equivalent ISO offset `-08:00`. When the organizer hides the bettor list, visitors see the time and action only. The organizer can still see the details.

The private **Event log** tab combines the listed markets and shows changes in the market’s stake unit. Each event tab keeps the original row and appends a removal with the same bet ID, a new timestamp and negative changes. **Bet action** identifies additions and removals. **Share change** is in shares, and the stake and entry price are in hundredths of the market’s stake unit. Use the website to remove bets so both actions stay in the log.

### Trading floor and public chat

Open the speech bubble on a market card or select **Trading floor** below an event title. The preview shows the latest three messages. On desktop, chat docks on the right and the market stays interactive. Drag the divider or focus it and use the arrow keys to resize. Double-click it to reset the width. On smaller screens, chat expands below the event title. The browser remembers the width and whether chat is expanded on event pages. **All** combines messages and the trade log. **Chat** shows messages and **Trades** shows only market activity. Use **Load earlier messages** for older conversations. All three views are public, including after the result.

- The number beside the bubble counts messages. The green **new** badge counts messages since you last viewed the end of this conversation in this browser. Read positions are separate for each market and signed-in account or guest. Activity entries never increment the badge. The visible page checks for updates about every 20 seconds with the floor open and 40 seconds otherwise. The status dot turns amber on a failed refresh. Trade sounds start muted. Use the speaker button to enable a chime for newly observed bets.
- Sign in to post. Your display name, message and PST time will be public even if the organizer hides bettor names. Keep contact information and private links out of chat. Messages can contain up to 400 characters each. There is no hourly posting limit.
- The ticker shows the pool split and the last change in percentage points (pp). BUY adds a stake, REMOVE reverses one and ALLOC records opening shares. The tape includes shares and the entry price where available. It highlights HKD 200 or larger bets, lead changes and new HKD 1,000 pool milestones on public markets.
- Speaker badges reflect the current bettor list, including positions on both sides. Percentages represent projected ownership, issued shares or stake as shown on the event page. Hiding bettors removes badges. Names in public messages remain visible.
- **Market chat** in the organizer Sheet stores event ID, send time, participant ID, posting name and message. Keep the original row order. To hide a message, clear just its Message cell and keep the rest of the row intact. Archiving an event removes its chat from public browsing.

## 3. End betting and confirm an outcome

1. At the scheduled cutoff, the server stops taking bets and the market shows **Betting closed**. To close early, find the exact question in **Events** and set its **Closes at (PST)** cell in column D to the current time or a past time. Enter `YYYY-MM-DD HH:MM` in PST or an ISO timestamp with an explicit offset. Reload the site and verify **Betting closed** appears.
2. On the live site, open **Balances** or **My activity** and enter the organizer’s invite code. Return to **Markets** and open the closed market.
3. Click **Resolve market**. Select **Yes wins**, **No wins**, or **Void market** according to the published rules.
4. Click **Preview settlement** and review each payer, payee and amount. Use **Change outcome** if you need to revise the selection.
5. Click **Confirm outcome**. The site publishes the result and locks the outcome. Verify the winning side on the market page and the **Outcome** value in column F of **Events**.

The featured girlfriend market settles opening shares and later purchases together. Winners divide the losing stakes by their proportion of all winning shares. Other markets keep pre-cutover stakes and share-priced stakes in separate pools. Winning bets in the original pool split losing stakes by amount staked. Winning bets in the new pool split losing stakes by the number of shares bought. For example, if you hold one quarter of the winning shares, your profit is one quarter of the losing stakes in that pool. The app offsets each person’s wins and losses before preparing balances. Voided markets and pools with stakes on only one side produce no balances.

### Manage email subscriptions

On a market page, enter an email address under **Email updates** and click **Subscribe**. After the save succeeds, the panel shows **Subscribed** beside your email address and an **Unsubscribe** button. Unsubscribing removes the address for this market. Each market has a separate list.

You can also subscribe or unsubscribe under **My activity** beside **Remove bet**. If you have several bets on the same market, changing the subscription on any row updates them all. Your bets and subscriptions to other markets stay unchanged.

When you place a bet on a market you haven’t subscribed to, **Subscribe to event updates** is checked by default. The app subscribes the address shown when your bet is accepted. Uncheck the box or leave the address blank to bet without subscribing. A rejected bet never adds a subscription. If the bet succeeds but signup fails, subscribe on the market page without placing another bet.

When you sign in, the app restores your subscriptions and prefills the most recent active address on the bet form, other market pages and **My activity**. The app uses signup timestamps, so sorting the Sheet won’t change the address. Edit the address before clicking **Subscribe** to use a different one for a particular market. Each event requires its own opt-in. Existing subscriptions keep their original destinations.

In the private **Participants** tab, column G (**Email**) holds the most recently used subscription address and column H (**Subscribed markets**) lists the account’s signups automatically. Leave the formulas in H intact. When someone unsubscribes through the app, the saved email falls back to another active address or clears after the last subscription. Column G is a fallback when there are no active signups. Editing it never adds a subscription or redirects existing updates.

One **Unsubscribe** clears all repeat signups for your account on that market. It also clears a matching guest signup for the same address and market if this browser still holds its guest key. Other accounts and markets are unaffected.

Other guest subscriptions are separate. Manage them while signed out in the original browser. Clearing site data removes guest access to that subscription. The organizer can remove its row if needed.

The private **Subscriptions** tab records the event ID, subscriber ID, email, signup time in PST, and market title. Guest IDs are hashed. Keep the tab private. The app collects signups for the organizer and does not automatically send mail. Use only the current addresses for the specific event and keep recipients private.

### Organizer activity emails

The optional standalone **PolySteven Organizer Alerts** Google Apps Script project sends a summary of new activity across all listed markets to one organizer address. In the private **Organizer alerts** sheet, use **B2** to switch updates on or off. B4 shows status and B5 shows the last send time in PST. It checks every five minutes and skips periods with no changes. Re-enabling starts from current activity. This feature operates independently of participant subscriptions.

For a fresh install, create a private standalone Apps Script project. Copy [the alerts script](organizer-alerts/Code.gs) and [the shared market links](market-links.js) into the project as script files. In **Project Settings → Script Properties**, set `POLYSTEVEN_SHEET` to the spreadsheet ID and `POLYSTEVEN_TO` to a single organizer address. Run `installAlerts` as the organizer to authorize the triggers and send the initial summary. Keep this project private and separate from the public web app.

## 4. Review and record balances

Open **Balances** to see who owes whom, the amount, the market and the settlement status. The organizer sees the full ledger. Each participant sees the balances they owe or are owed.

- **Outstanding** is the initial status for an unpaid balance.
- **Record debt** changes the status to **Debt recorded** so the group can track payment later.
- **Mark paid** closes the balance after the payee receives payment. The payee or organizer can update the status.
- **Request via Venmo** (USD) or **Request via Interac e-Transfer** (CAD) prepares the payer, amount and market note. The payee sends the request using the payment provider’s own flow. For HKD, arrange payment directly and use **Record debt** or **Mark paid** to update the ledger. Practice balances use points and offer the same status controls.

## 5. Archive a market and keep the Sheet tidy

1. In **Events**, identify the market by its question and ID in columns B and A. Copy the row into the next free row of **Events archive**, matching each value by column header. Add any missing headers for settings you want to retain.
2. Verify the archived row matches, including the outcome and event tab name. Clear the copied cells from **Events**. The market drops out of the live list and frees a slot.
3. Keep the event’s own tab and its existing name. You can hide an archived event tab from the tab bar and later reopen it from **View → Hidden sheets**. Resolved currency balances from the archive stay available to the relevant users. The practice event tab retains its bet and settlement records.

The **Events** and **Events archive** rows link to their event tabs by exact name. Keep the **Participants**, **Market draft**, **Events**, **Events archive**, and referenced event tab names intact. If the live market list fails to load after a sheet edit, check that each active row’s **Event tab** in column G still names an existing tab. Archive a retired market’s index row before clearing it from **Events**.

## Source and deployment

| Path | Purpose |
| --- | --- |
| [`web/`](web/) | Editable HTML, CSS and browser code |
| [`market.js`](market.js) | Shared market status, bet validation, and settlement calculation |
| [`apps-script/`](apps-script/) | Google Sheets backend and Apps Script manifest |
| [`build.py`](build.py) | Frontend bundler |
| [`docs/`](docs/) | Built site deployed on GitHub Pages from `main` |
| [`serve.py`](serve.py) | Optional local website using the shared Sheet |

Run `node tests/chat.cjs`, `node tests/invites.cjs`, `node tests/member-invites.cjs`, `node tests/subscriptions.cjs` and `node tests/market.cjs` from the repository root to test with synthetic data.

### Build and publish GitHub Pages

1. Run `python3 build.py --pages <Apps-Script-exec-URL>` with the Apps Script web app’s HTTPS `/exec` URL.
2. Commit the frontend changes and the regenerated `docs/index.html`. Enable GitHub Pages with **Settings → Pages → Deploy from a branch → main → /docs** on a fresh repository.
3. For backend changes, update the files in the linked Apps Script project, save, and create a **New version** from **Deploy → Manage deployments**. Keep the existing deployment URL so the site continues to use it.
4. Open the published URL in a fresh browser tab. Verify the markets load as a guest and a bet opens the invite prompt. Use a practice-points market to test a bet and verify its row in the Sheet.

### Set up a new Google Sheet and Apps Script backend

1. Create a private Google Sheet owned by the organizer. Open **Extensions → Apps Script**.
2. Copy [`Code.gs`](apps-script/Code.gs) into the project’s `Code.gs`. Add a script named `Market` and paste [`market.js`](market.js) into it. Run `python3 build.py` and paste `dist/index.html` into an Apps Script HTML file named `Index`. The Apps Script manifest is in [`apps-script/appsscript.json`](apps-script/appsscript.json).
3. Save, reload the Sheet, and choose **PolySteven → Set up this spreadsheet**. Authorize the script when Google prompts you. The setup creates **Events**, **Participants**, **Market chat**, **Subscriptions**, the activity log and the organizer invite.
4. Set the script property `POLYSTEVEN_PUBLIC_SITE_ENABLED` to `true`. Deploy as a web app that executes as the organizer and is accessible to **Anyone** for public browsing. The application checks invite codes for private actions. Use the resulting `/exec` URL when building the Pages site. [Apps Script web app setup](https://developers.google.com/apps-script/guides/web)

### Run locally

- **Shared Sheet:** run `python3 serve.py` and open [http://127.0.0.1:8205](http://127.0.0.1:8205). The server reads `url` and `key` from the ignored `.polysteven-local.json` file. Use the Apps Script `/exec` URL and a randomly generated 64-character hexadecimal key. Set the script property `POLYSTEVEN_SITE_KEY_HASH` to the key’s URL-safe base64-encoded SHA-256 digest, including padding. Keep the key file private.
- **Sample data:** run `python3 build.py`, then `python3 -m http.server 8206 --bind 127.0.0.1 --directory dist`. Open [http://127.0.0.1:8206](http://127.0.0.1:8206) for sample markets and settlement flows saved in that browser.
