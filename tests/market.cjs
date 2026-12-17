const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const project = vm.createContext({ console, assert });
vm.runInContext(fs.readFileSync('market.js','utf8') + '\n' + fs.readFileSync('apps-script/Code.gs','utf8'), project);
vm.runInContext(`
// PST stays at UTC-08:00 in both winter and summer. Sheet round trips keep milliseconds.
for (const day of ['2027-01-01','2027-07-01']) {
  assert.equal(draftDeadline_(day+' 00:00'),day+'T08:00:00.000Z');
  assert.equal(draftDeadline_(day+'T00:00:00-07:00'),day+'T07:00:00.000Z');
  const stamp=day+'T08:01:02.123Z';
  assert.equal(pstStamp_(stamp),day+'T00:01:02.123-08:00');
  assert.equal(asIso_(pstStamp_(stamp)),stamp);
}
assert.throws(()=>draftDeadline_('2027-02-29 09:00'),/deadline/);
assert.equal(pstStamp_('2027-01-01T07:59:59.999Z'),'2026-12-31T23:59:59.999-08:00');
const users = ['admin','legacy-yes','legacy-no','early','late','loser'].map(id => ({id,name:id,admin:id==='admin'}));
const event = {id:'event', title:'Event', currency:'HKD', bets:[], ledger:{}, closesAt:'2028-01-01T08:00:00Z'};
const data = {users, events:[event]};
const cutover = Date.parse('2027-01-01T08:00:00Z');
assert.equal(Market.ENTRY_PRICING_START, cutover);
const placed = (id, side, cents, t, entryPriceCents) => {
  const change = Market.apply(data, users.find(person=>person.id===id), 'bet', {
    id: 'order-reference-' + id, eventId:'event', side, cents, entryPriceCents
  },t);
  if (change) event.bets.push(change.bet);
  return change?.bet;
};
assert.equal(Market.browse([event], users, cutover-1).events[0].entryPrices,undefined);
assert.equal(placed('legacy-yes','YES',10000,cutover-2).entryPriceCents,undefined);
assert.equal(placed('legacy-no','NO',20000,cutover-1).entryPriceCents,undefined);
assert.equal(Market.browse([event], users, cutover).events[0].entryPrices.YES,40);
assert.throws(()=>placed('early','YES',10000,cutover),/entry price changed/);
assert.equal(event.bets.length,2);
const early=placed('early','YES',10000,cutover,40);
assert.equal(early.entryPriceCents,40);
assert.equal(Market.pricedShares(early),250000000n);
assert.throws(()=>placed('late','YES',10000,cutover+1,40),/entry price changed/);
const late=placed('late','YES',10000,cutover+1,50);
assert.equal(late.entryPriceCents,50);
assert.equal(Market.pricedShares(late),200000000n);
assert.equal(placed('early','YES',10000,cutover+2,40),undefined);
assert.throws(()=>placed('early','YES',10000,cutover+2,50),/already been used/);
placed('loser','NO',9000,cutover+2,43);
assert.equal(Market.publicState(data,'early',cutover+3).events[0].myBets[0].entryPriceCents,40);
assert.equal(Market.browse([event], users, cutover+3).events[0].myBets,undefined);
const preview = Market.previewResolution(data,users[0],{eventId:event.id,outcome:'YES'},Date.parse(event.closesAt)+1);
const balance = id => preview.settlements.reduce((net,row)=>net+(row.to===id?row.cents:0)-(row.from===id?row.cents:0),0);
assert.equal(balance('legacy-no'),-20000);
assert.equal(balance('legacy-yes'),20000);
assert.equal(balance('loser'),-9000);
assert.equal(balance('early'),5000);
assert.equal(balance('late'),4000);
assert.equal(Market.previewResolution(data,users[0],{eventId:event.id,outcome:'VOID'},Date.parse(event.closesAt)+1).settlements.length,0);
const isolated = {...event,bets:[event.bets[0],event.bets[4]],outcome:'YES'};
assert.equal(Market.publicState({users,events:[isolated]},'admin',cutover+3).events[0].settlements.length,0);
const repeat = n => new Array(n).fill('');
const mockSheet = (initial, name) => {
  const grid = initial.map(row=>row.slice());
  let width=10;
  return {
    getMaxRows:()=>1000, getName:()=>name, getLastColumn:()=>Math.max(...grid.map(row=>row.length)),
    getLastRow:()=>grid.length,getMaxColumns:()=>width,
    insertColumnsAfter: (start,count)=>{assert.equal(start,width);width+=count;},
    appendRow: row=>{grid.push(row.slice());},
    getRange(r,c,h=1,w=1) {
      return {
        getValues:()=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>grid[r-1+i]?.[c-1+j]??'')),
        setValue(value){grid[r-1][c-1]=value;return this;},
        setValues(values){values.forEach((row,i)=>row.forEach((value,j)=>{(grid[r-1+i] ??= [])[c-1+j]=value;}));return this;},
        setFontWeight(){return this;}
      };
    }
  };
};
const sheet=mockSheet([['Bet ID',...repeat(9)],['original',event.bets[0].at,'legacy-yes','YES',10000]],'Ledger');
const index=mockSheet([Object.values(EVENT_HEADERS),['event','Event','Other',event.closesAt,'HKD','','Ledger','','','','Rules']],'Events');
const book={getSheetByName:name=>{assert.equal(name,'Ledger');return sheet;}};
const [loaded]=readEvents_(book,index);
assert.equal(loaded.bets[0].entryPriceCents,undefined);
writeChange_(index,users[0],'bet',{event:loaded,bet:early});
writeChange_(index,users[0],'bet',{event:loaded,bet:late});
assert.equal(logColumns_(sheet).price,11);
assert.equal(readEvents_(book,index)[0].bets[0].entryPriceCents,undefined);
assert.equal(readEvents_(book,index)[0].bets[1].entryPriceCents,40);
assert.equal(readEvents_(book,index)[0].bets[2].entryPriceCents,50);
assert.equal(sheet.getRange(3,7,2,4).getValues().flat().filter(Boolean).length,0);

const testSheet = mockSheet([['Bet ID',...repeat(9)]],'Test');
const testIndex = mockSheet([Object.values(EVENT_HEADERS),[Market.FEATURED_ID,'Default market','Other',event.closesAt,'HKD','','Test','',10,200,'Rules']],'Events');
const fixture = {getSheetByName:name=>testSheet};
const SpreadsheetApp={flush(){}};
const reread=(now=cutover)=>readEvents_(fixture,testIndex,undefined,now)[0];
const summary=(now=cutover)=>Market.browse([reread(now)],users,now).events[0];
const transact=(user,action,input,now=cutover)=>{
  const change=Market.apply({events:[reread(now)]},user,action,{eventId:Market.FEATURED_ID,...input},now);
  if(change)writeChange_(testIndex,user,action,change);
  return change;
};
const betA={id:'new-test-bet-0001',side:'YES',cents:2500,entryPriceCents:50};
const betB={id:'new-test-bet-0002',side:'NO',cents:2200,entryPriceCents:44};
assert.equal(summary(cutover-1).availableMicroshares,undefined);
assert.equal(summary().availableMicroshares,'100000000');
assert.equal(summary().log.length,0);
assert.throws(()=>transact(users[1],'bet',{...betA,cents:5001}),/few shares/);
transact(users[1],'bet',betA);
assert.equal(summary().availableMicroshares,'50000000');
assert.equal(testSheet.getRange(2,2).getValues()[0][0],'2027-01-01T00:00:00.000-08:00');
assert.equal(summary().entryPrices.NO,44);
assert.equal(summary().log[0].microshares,'50000000');
assert.equal(Market.maxStakeForShares(summary().availableMicroshares,44),2200);
assert.equal(transact(users[1],'bet',betA),null);
transact(users[2],'bet',betB,cutover+1);
assert.equal(summary().availableMicroshares,'0');
assert.equal(summary().log.length,2);
assert.throws(()=>transact(users[3],'bet',{...betA,id:'new-test-bet-0003',entryPriceCents:summary().entryPrices.YES}),/few shares/);
assert.throws(()=>transact(users[2],'removeBet',betA),/your own/);
assert.throws(()=>transact(users[1],'removeBet',betA,Date.parse(event.closesAt)),/closed/);
transact(users[1],'removeBet',betA,cutover+2);
assert.equal(summary().availableMicroshares,'50000000');
assert.equal(summary().bettorCount,1);
assert.equal(summary().pools.YES,0);
assert.equal(summary().pools.NO,2200);
assert.equal(summary().log[0].action,'Removed');
assert.equal(summary().log[0].microshares,'50000000');
assert.equal(summary().log[2].action,'Added');
assert.equal(summary().history.at(-1).value,0);
assert.equal(transact(users[1],'removeBet',betA),null);
assert.equal(transact(users[1],'bet',betA),null);
assert.equal(testSheet.getLastRow(),4);
assert.equal(testSheet.getRange(4,5).getValues()[0][0],-2500);
assert.equal(testSheet.getRange(4,13).getValues()[0][0],-50);
assert.equal(testSheet.getRange(4,12).getValues()[0][0],'Removed');
assert.equal(summary().log.length,3);
assert.equal(summary().log.some(entry=>'id' in entry||'userId' in entry||'invite' in entry),false);
const privateMarket={...reread(),showBettors:false};
const privateState={events:[privateMarket],users};
for (const view of [Market.browse([privateMarket], users), Market.publicState(privateState,users[1].id)]) {
  assert.equal(view.events[0].bettors,undefined);
  assert.ok(view.events[0].log.every(item=>Object.keys(item).sort().join(',')==='action,at'));
}
assert.equal(Market.publicState(privateState,users[0].id).events[0].log[0].name,users[1].name);
const closed={...reread(),outcome:'YES'};
assert.equal(Market.publicState({events:[closed],users},users[0].id).events[0].settlements.length,0);
transact(users[2],'removeBet',betB,cutover+3);
assert.equal(summary().availableMicroshares,'100000000');
assert.equal(summary().bettorCount,0);
assert.equal(summary().log.length,4);
assert.equal(summary().history.some(point=>!Number.isFinite(point.value)),false);

// Start a clean sheet for the midnight allocation. Simulate an early removal,
// several stakes on both sides and a delayed first visit after January 1.
const openingSheet = mockSheet([['Bet ID',...repeat(9)]],'Test');
fixture.getSheetByName = () => openingSheet;
const stakes = [12000, 15000, 10000, 5000, 8000, 5000].map((cents, i) => ({
  cents, id:'opening-bet-0000'+i, side:i%2 ? 'NO':'YES'
}));
const owners = [1,2,3,4,1,2];
stakes.forEach((bet,i) => transact(users[owners[i]],'bet',bet,cutover-100+i));
transact(users[2],'removeBet',stakes[5],cutover-2);
// Sides are distinct, ordered Yes then No and based only on active bets.
const mixed = reread(cutover-1);
const sidesFor = () => Market.browse([mixed],users,cutover-1).events[0].bettors
  .find(b=>b.name===users[1].name).sides;
assert.deepEqual(sidesFor(), ['YES']);
const otherSide = {...mixed.bets[0],id:'opposite-side-bet',side:'NO'};
mixed.bets.unshift(otherSide);
assert.deepEqual(sidesFor(), ['YES','NO']);
const across = Market.bettorLists(Market.browse([mixed],users,cutover-1).events[0]);
assert.equal(across.byStake,false);
assert.deepEqual(across.lists.map(l=>l.side),['YES','NO']);
assert.deepEqual(across.lists.map(l=>l.percent),[48.4,51.6]);
assert.deepEqual(across.lists[0].entries.map(row=>row.percent),[32.3,16.1]);
assert.deepEqual(across.lists[1].entries.map(row=>row.percent),[24.2,19.4,8.1]);
assert.deepEqual(across.lists.map(l=>l.entries.find(row=>row.name===users[1].name).cents),[20000,12000]);
const unpriced = Market.bettorLists(Market.browse([{...mixed,id:'uncapped'}],users,cutover-1).events[0]);
assert.equal(unpriced.byStake,true);
assert.deepEqual(unpriced.lists,across.lists);
const rounded = Market.bettorLists({availableMicroshares:'0',bettors:[
  {name:'Alex',holdings:[{side:'YES',cents:10000,microshares:'33330000'}]},
  {name:'Jamie',holdings:[{side:'YES',cents:3000,microshares:'33340000'}]},
  {name:'Sam',holdings:[{side:'YES',cents:1000,microshares:'33330000'}]}
]});
assert.deepEqual(rounded.lists[0].entries.map(row=>row.name),['Jamie','Alex','Sam']);
assert.equal(rounded.lists[0].percent,100);
assert.equal(rounded.lists[1].entries.length,0);
Market.recordBetChange(mixed,{...otherSide,removedAt:new Date(cutover-1).toISOString()});
assert.deepEqual(sidesFor(), ['YES']);
const projected = summary(cutover-1);
assert.deepEqual(projected.bettors.find(b=>b.name===users[2].name).sides,['NO']);
assert.deepEqual(users.slice(1,5).map(user=>projected.bettors.find(b=>b.name===user.name).projectedMicroshares),['40000000','30000000','20000000','10000000']);
assert.ok(projected.bettors.every(b=>b.microshares==='0'));
assert.equal(openingSheet.getLastRow(),8);
const first = summary(cutover+50000);
assert.equal(first.availableMicroshares,'0');
assert.deepEqual(first.pools,{YES:30000,NO:20000});
assert.deepEqual(first.bettors.map(b=>b.microshares),projected.bettors.map(b=>b.projectedMicroshares));
assert.equal(first.log.filter(row=>row.action==='Allocated').length,5);
assert.ok(first.log.filter(row=>row.action==='Allocated').every(row=>Date.parse(row.at)===cutover && row.cents===undefined));
assert.equal(first.log.filter(row=>row.action==='Added' && row.microshares!=null).length,0);
assert.equal(openingSheet.getLastRow(),13);
assert.deepEqual(openingSheet.getRange(9,13,5).getValues().flat(),[24,30,20,10,16]);
assert.ok(openingSheet.getRange(9,5,5).getValues().flat().every(n=>n===0));
assert.deepEqual(summary(cutover+50001),first);
assert.equal(openingSheet.getLastRow(),13);
assert.throws(()=>transact(users[5],'bet',{...betA,entryPriceCents:first.entryPrices.YES},cutover+50002),/few shares/);
const myBets=Market.publicState({events:[reread()],users},users[1].id,cutover).events[0].myBets;
assert.deepEqual(myBets.map(b=>b.openingMicroshares),['24000000','16000000']);
assert.ok(Market.browse([{...reread(),showBettors:false}],users,cutover).events[0].log.every(e=>!e.name&&!e.microshares));
transact(users[1],'removeBet',stakes[0],cutover+50003);
const released=summary(cutover+50004);
assert.equal(released.availableMicroshares,'24000000');
assert.deepEqual(Market.bettorLists(released).lists.map(l=>l.percent),[36,40]);
assert.equal(released.log[0].microshares,'24000000');
assert.equal(openingSheet.getRange(14,13).getValues()[0][0],-24);
assert.equal(released.bettors.find(b=>b.name===users[1].name).microshares,'16000000');
assert.equal(transact(users[1],'removeBet',stakes[0],cutover+50005),null);
const price=released.entryPrices.YES;
transact(users[5],'bet',{...betA,entryPriceCents:price,cents:24*price},cutover+50006);
assert.equal(summary(cutover+50007).availableMicroshares,'0');
const transfers = Market.previewResolution({events:[reread()],users},users[0],
  {eventId:Market.FEATURED_ID,outcome:'YES'},Date.parse(event.closesAt)).settlements;
assert.equal(transfers.reduce((sum,t)=>sum+t.cents,0),20000);
// Later buyer holds 24 of 60 winning shares, including the original winners.
assert.equal(transfers.filter(t=>t.to===users[5].id).reduce((sum,t)=>sum+t.cents,0),8000);

for (let n=1;n<=50;n++) {
  const original = Array.from({length:n},(_,i)=>({
    id:String(i),userId:String(i%11),at:new Date(cutover-1).toISOString(),side:i%2?'YES':'NO',cents:1000+i
  }));
  const make = bets => {
    const featured={...event,id:Market.FEATURED_ID,bets:bets.map(b=>({...b}))};
    Market.activateOpening(featured,cutover);
    assert.equal(featured.bets.reduce((sum,b)=>sum+Number(b.openingMicroshares),0),100000000);
    return new Map(featured.bets.map(b=>[b.id,b.openingMicroshares]));
  };
  assert.deepEqual(make(original),make(original.reverse()));
}
console.log('Passed pricing, opening allocation, sheet replay, capacity, privacy, removal and settlement tests.');
`,project);
