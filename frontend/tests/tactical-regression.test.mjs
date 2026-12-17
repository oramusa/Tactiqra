import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const source=fs.readFileSync(new URL('../src/main.tsx',import.meta.url),'utf8');
const ast=ts.createSourceFile('main.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
function loadFunction(name){
 const node=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);
 assert.ok(node,'Missing '+name);
 const js=ts.transpileModule(node.getText(ast),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 return new Function(js+'\nreturn '+name)();
}
const dribble=loadFunction('dribblePoint');
test('dribble starts and ends at authored positions',()=>{
 const a={x:20,y:40},b={x:80,y:40};
 assert.deepEqual(dribble(a,b,0),a);
 assert.deepEqual(dribble(a,b,1),b);
});
test('left and right dribbles curve in opposite directions',()=>{
 const a={x:20,y:40},b={x:80,y:40};
 assert.ok(dribble(a,b,.5,'left').y<40);
 assert.ok(dribble(a,b,.5,'right').y>40);
});
test('dribble stays inside playable bounds',()=>{
 for(const side of ['left','right'])for(let i=0;i<=100;i++){
 const p=dribble({x:4,y:4},{x:116,y:4},i/100,side);
 assert.ok(p.x>=4&&p.x<=116&&p.y>=4&&p.y<=76);
 }
});
test('recommendations use end opponent snapshot independently of risk selector',()=>{
 const block=source.slice(source.indexOf('const recReady='),source.indexOf('const [autoStepCount'));
 assert.ok(block.includes('endRiskRivals'));
 assert.ok(!/\briskRivals\b/.test(block));
});

function scheduleFixture(movements,mode='staged'){
 const start=source.indexOf(' const tracks=players.map',source.indexOf('function TacticalPlayback'));
 const end=source.indexOf(' return {timelines,stageStarts,stageEnd,duration,boundaries,tracks,rivalTracks};',start);
 assert.ok(start>=0&&end>start);
 const code=source.slice(start,end)+' return {timelines,stageStarts,stageEnd,duration,boundaries,tracks,rivalTracks};';
 const js=ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 const roster=Array.from({length:11},(_,i)=>({x:10+i*8,y:40}));
 return new Function('players','rivals','movements','mode','movementDuration',js)(roster,roster,movements,mode,m=>m.duration??2);
}
const pass=(player,receiver,stage,duration=1)=>({player,receiver,stage,duration,kind:'Pass',x:60,y:40});
const run=(player,stage,duration=2,extra={})=>({player,stage,duration,kind:'Run',x:70,y:40,...extra});
test('11v11: pass and independent runs overlap, next stage waits',()=>{
 const result=scheduleFixture([pass(0,2,1),run(1,1,3),run(4,1),run(6,1,2,{rival:true}),pass(2,7,2)]);
 assert.equal(result.timelines.length,22);
 assert.equal(result.timelines[0][0].start,0);
 assert.equal(result.timelines[1][0].start,0);
 assert.equal(result.timelines[17][0].start,0);
 assert.equal(result.stageStarts.get(2),3);
 assert.equal(result.timelines[2][0].start,3);
});
test('one ball: simultaneous passes are serialized',()=>{
 const result=scheduleFixture([pass(0,2,1),pass(2,7,1),pass(7,9,1)],'simultaneous');
 assert.deepEqual([0,2,7].map(i=>result.timelines[i][0].start),[0,1,2]);
});
test('stage minimum duration and delay are respected',()=>{
 const result=scheduleFixture([run(1,1,2,{stageDuration:5}),run(2,2,2,{delay:1})]);
 assert.equal(result.stageStarts.get(2),5);
 assert.equal(result.timelines[2][0].start,6);
 assert.equal(result.duration,8);
});
test('same player chained moves never overlap',()=>{
 const result=scheduleFixture([run(1,1),run(1,1,3)]);
 assert.equal(result.timelines[1][1].start,2);
 assert.equal(result.duration,5);
});
test('large scenario schedules 1000 actions without dropping valid entries',()=>{
 const moves=Array.from({length:1000},(_,i)=>run(i%11,Math.floor(i/11)+1,1));
 const result=scheduleFixture(moves);
 assert.equal(result.timelines.flat().length,1000);
 assert.equal(result.duration,91);
});

function possessionFixture(actions,{t=20,opponents=[],defenseEnabled=true, tackles=[],duel=true,positions=null}={}){
 const start=source.indexOf(' const findBlock=',source.indexOf('function TacticalPlayback'));
 const end=source.indexOf(' const rivalPositions=positionAt(t,true);',start);
 assert.ok(start>=0&&end>start);
 const body=source.slice(start,end);
 const prefix=`let owner=0,interceptor=null,loose=null,busyUntil=-1,activePass=false,skipped=0,shotResult='',goals=0,duelWins=0,duelLosses=0,recoveries=0,counterPasses=0,ball={x:10,y:40};const turnovers=[],possessionEvents=[],tackleEntries=tackles,duelEnabled=duel;const positionAt=(at,rival=false)=>positionProvider?positionProvider(at,rival,rival?rivals:players):(rival?rivals:players);const attribute=()=>50;`;
 const syncStart=source.indexOf(' if(interceptor!==null&&!activePass)ball=',end);
 const syncEnd=source.indexOf('\n',syncStart);
 assert.ok(syncStart>=0&&syncEnd>syncStart);
 const sync=source.slice(syncStart,syncEnd);
 const js=ts.transpileModule(prefix+body+'const positions=positionAt(t),rivalPositions=positionAt(t,true);'+sync+'\nreturn {owner,interceptor,loose,skipped,goals,recoveries,counterPasses,activePass,ball,duelWins,duelLosses};',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 const players=[{x:10,y:40},{x:40,y:40},{x:70,y:40}];
 return new Function('passes','players','rivals','t','defenseEnabled','tackles','duel','positionProvider',js)(actions,players,opponents,t,defenseEnabled,tackles,duel,positions);
}
const action=(m,start,end)=>({m,start,end});
test('completed pass chain transfers possession twice',()=>{
 const r=possessionFixture([action(pass(0,1,1),0,1),action(pass(1,2,2),1,2)]);
 assert.equal(r.owner,2);assert.equal(r.skipped,0);
});
test('interception invalidates the next own-team pass',()=>{
 const r=possessionFixture([action(pass(0,1,1),0,1),action(pass(1,2,2),1,2)],{opponents:[{x:25,y:40}]});
 assert.equal(r.owner,null);assert.equal(r.interceptor,0);assert.equal(r.skipped,1);
});
test('unreceived free pass leaves a loose ball',()=>{
 const r=possessionFixture([action({kind:'Pass',player:0,x:55,y:10},0,1)]);
 assert.equal(r.owner,null);assert.deepEqual(r.loose,{x:55,y:10});
});
test('loose ball can be recovered by a nearby player',()=>{
 const r=possessionFixture([action({kind:'Pass',player:0,x:40,y:46},0,1),action({kind:'Recover',player:1,x:40,y:40},1,2)]);
 assert.equal(r.owner,null);assert.equal(r.recoveries,0);
 const q=possessionFixture([action({kind:'Pass',player:0,x:10,y:43},0,1),action({kind:'Recover',player:0,x:10,y:40},1,2)]);
 assert.equal(q.owner,0);assert.equal(q.recoveries,1);
});
test('unblocked shot inside goal mouth records a goal',()=>{
 const r=possessionFixture([action({kind:'Shoot',player:0,x:119,y:40},0,1)]);
 assert.equal(r.goals,1);assert.equal(r.owner,null);
});

const control=(kind,player=0)=>action({kind,player,x:20,y:40},0,2);
for(const kind of ['Dribble','Carry','Shield']){
 test(kind+' retains possession without opposition and permits subsequent pass',()=>{
  const r=possessionFixture([control(kind),action(pass(0,1,2),2,3)]);
  assert.equal(r.owner,1);assert.equal(r.skipped,0);
 });
 test(kind+' rejects action by non-owner',()=>{
  const r=possessionFixture([control(kind,1)]);
  assert.equal(r.owner,0);assert.equal(r.skipped,1);
 });
}
test('challenged dribble outside loss radius records a duel win only after completion',()=>{
 const options={opponents:[{x:13,y:40}]};
 assert.equal(possessionFixture([control('Dribble')],{...options,t:1}).duelWins,0);
 const r=possessionFixture([control('Dribble')],options);
 assert.equal(r.owner,0);assert.equal(r.duelWins,1);
});
test('carry loses possession under close pressure and invalidates subsequent pass',()=>{
 const r=possessionFixture([control('Carry'),action(pass(0,1,2),2,3)],{opponents:[{x:12,y:40}]});
 assert.equal(r.owner,null);assert.equal(r.interceptor,0);assert.equal(r.duelLosses,1);assert.equal(r.skipped,1);
});
test('shield retains possession at distance where carry loses it',()=>{
 const options={opponents:[{x:12,y:40}]};
 assert.equal(possessionFixture([control('Shield')],options).owner,0);
 assert.equal(possessionFixture([control('Carry')],options).owner,null);
});
test('active tackle increases loss radius; expired tackle does not',()=>{
 const options={opponents:[{x:12.8,y:40}]};
 assert.equal(possessionFixture([control('Dribble')],options).owner,0);
 assert.equal(possessionFixture([control('Dribble')],{...options,tackles:[action({kind:'Tackle',player:0},0,2)]}).owner,null);
 assert.equal(possessionFixture([control('Dribble')],{...options,tackles:[action({kind:'Tackle',player:0},-2,-1)]}).owner,0);
});
test('disabled duel or defense preserves possession under close pressure',()=>{
 for(const options of [{duel:false},{defenseEnabled:false}]){
  const r=possessionFixture([control('Carry')],{...options,opponents:[{x:10,y:40}]});
  assert.equal(r.owner,0);assert.equal(r.duelLosses,0);
 }
});

test('moving receiver: pass targets arrival position and transfers ownership at completion',()=>{
 const positions=(at,rival,roster)=>rival?roster:roster.map((p,i)=>i===1?{x:40+10*at,y:40}:p);
 const actions=[action(pass(0,1,1,2),0,2)];
 const mid=possessionFixture(actions,{t:1,positions});
 assert.equal(mid.activePass,true);assert.deepEqual(mid.ball,{x:35,y:40});
 const end=possessionFixture(actions,{t:2,positions});
 assert.equal(end.owner,1);assert.equal(end.activePass,false);
});
test('dribble pass and shot chain completes without invalid ownership transitions',()=>{
 const r=possessionFixture([control('Dribble'),action(pass(0,1,2),2,3),action({kind:'Shoot',player:1,x:119,y:40},4,5)]);
 assert.equal(r.goals,1);assert.equal(r.owner,null);assert.equal(r.skipped,0);
});
test('all 22 players can move concurrently and a fifth chained move is preserved',()=>{
 const moves=Array.from({length:22},(_,i)=>run(i%11,1,2,{rival:i>=11}));
 for(let i=2;i<=5;i++)moves.push(run(0,i,2));
 const r=scheduleFixture(moves);
 assert.equal(r.timelines.flat().length,26);
 assert.ok(r.timelines.every(track=>track[0].start===0));
 assert.equal(r.timelines[0].length,5);assert.equal(r.timelines[0][4].start,8);
});

test('tackle-induced turnover permits rival counter pass, not an own-team pass',()=>{
 const opponents=[{x:12.8,y:40},{x:65,y:30}];
 const tackles=[action({kind:'Tackle',player:0},0,2)];
 const counter=action({...pass(0,1,3),rival:true},3,4);
 const r=possessionFixture([control('Dribble'),action(pass(0,1,2),2,3),counter],{opponents,tackles});
 assert.equal(r.owner,null);assert.equal(r.interceptor,1);
 assert.equal(r.duelLosses,1);assert.equal(r.counterPasses,1);assert.equal(r.skipped,1);
});
test('loose ball recovery enables forward pass and subsequent shot',()=>{
 const r=possessionFixture([
  action({kind:'Pass',player:0,x:10,y:43},0,1),
  action({kind:'Recover',player:0,x:10,y:40},1,2),
  action(pass(0,1,3),2,3),
  action({kind:'Shoot',player:1,x:119,y:40},3,4)
 ]);
 assert.equal(r.recoveries,1);assert.equal(r.goals,1);assert.equal(r.skipped,0);
});
test('rival counter pass animates from actual rival carrier to receiver',()=>{
 const opponents=[{x:12,y:40},{x:60,y:30}];
 const r=possessionFixture([control('Carry'),action({...pass(0,1,2,2),rival:true},2,4)],{opponents,t:3});
 assert.equal(r.activePass,true);assert.deepEqual(r.ball,{x:36,y:35});
});

test('ball follows moving own carrier throughout dribble and at final position',()=>{
 const positions=(at,rival,roster)=>rival?roster:roster.map((p,i)=>i===0?{x:10+Math.min(at,2)*5,y:40}:p);
 for(const t of [0,1,2,5]){
  const r=possessionFixture([control('Dribble')],{t,positions});
  assert.equal(r.owner,0);assert.deepEqual(r.ball,{x:10+Math.min(t,2)*5+2.4,y:42.4});
 }
});
test('ball follows rival carrier after turnover and rival pass completion',()=>{
 const opponents=[{x:12,y:40},{x:60,y:30}];
 const positions=(at,rival,roster)=>rival?roster.map((p,i)=>i===1?{x:60+at,y:30}:p):roster;
 const actions=[control('Carry'),action({...pass(0,1,2,2),rival:true},2,4)];
 assert.deepEqual(possessionFixture(actions,{opponents,positions,t:1}).ball,{x:12,y:40});
 const end=possessionFixture(actions,{opponents,positions,t:5});
 assert.equal(end.interceptor,1);assert.deepEqual(end.ball,{x:65,y:30});
});
test('scrubbing backwards reconstructs initial possession without stale turnover',()=>{
 const actions=[control('Carry'),action({...pass(0,1,2),rival:true},2,3)];
 const opponents=[{x:12,y:40},{x:60,y:30}];
 assert.equal(possessionFixture(actions,{opponents,t:4}).interceptor,1);
 const reset=possessionFixture(actions,{opponents,t:0});
 assert.equal(reset.owner,0);assert.equal(reset.interceptor,null);assert.equal(reset.duelLosses,0);
 assert.deepEqual(reset.ball,{x:12.4,y:42.4});
});
test('unreceived pass remains at its destination after playback ends',()=>{
 const actions=[action({kind:'Pass',player:0,x:55,y:10},0,1)];
 for(const t of [1,5,20])assert.deepEqual(possessionFixture(actions,{t}).ball,{x:55,y:10});
});

function loadModuleFunction(file,name){
 const src=fs.readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
 const tree=ts.createSourceFile(file,src,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const node=tree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);
 assert.ok(node,'Missing '+name);
 const js=ts.transpileModule(node.getText(tree).replace(/^export\s+/,''),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 return new Function(js+'\nreturn '+name)();
}
const validateEvidence=loadModuleFunction('evidence.ts','isTacticalEvidence');
const evidenceIdentity=loadModuleFunction('evidence.ts','evidenceKey');
const evidenceFixture=()=>({version:1,module:'OpponentIQ',provider:'football-data.org',scope:'LaLiga score only',title:'Score profile',observation:'Two scored matches',coverage:{matched:2,eligible:2,analyzed:2},matches:[1,2].map(matchId=>({matchId,source:'https://api.football-data.org/v4/matches/'+matchId,eventIds:[]})),limitations:['No event data']});
test('CoachIQ accepts score-only evidence without invented event IDs',()=>assert.equal(validateEvidence(evidenceFixture()),true));
test('CoachIQ rejects duplicate match IDs',()=>{const e=evidenceFixture();e.matches.push(e.matches[0]);assert.equal(validateEvidence(e),false)});
test('CoachIQ rejects inconsistent coverage',()=>{const e=evidenceFixture();e.coverage.matched=3;assert.equal(validateEvidence(e),false)});
test('CoachIQ rejects untrusted source host',()=>{const e=evidenceFixture();e.matches[0].source='https://example.com/matches/1';assert.equal(validateEvidence(e),false)});
test('CoachIQ evidence identity ignores match ordering',()=>{const e=evidenceFixture();assert.equal(evidenceIdentity(e),evidenceIdentity({...e,matches:[...e.matches].reverse()}))});
const recurrence=loadModuleFunction('HistoricalMultiMatch.tsx','recurringEvidence');
test('recurrence counts distinct eligible matches with nonblank IDs',()=>{const rows=[{match_id:1,ok:true,ids:['a']},{match_id:1,ok:true,ids:['a']},{match_id:2,ok:true,ids:[' ']},{match_id:3,ok:false,ids:['b']}];const p=recurrence(rows,m=>m.ok,m=>m.ids);assert.equal(p.analyzed,3);assert.equal(p.eligible.length,2);assert.equal(p.hits.length,1)});
const zones=loadModuleFunction('HistoricalMultiMatch.tsx','shotZoneCounts');
test('shot zones include pitch edges and exclude invalid locations',()=>{const p=zones([{x:0,y:0,goal:true},{x:120,y:80,goal:false},{x:121,y:0,goal:false}]);assert.equal(p.located,2);assert.equal(p.invalid,1);assert.equal(p.cells[0].goals,1);assert.equal(p.cells[8].shots,1)});
const pressure=loadModuleFunction('HistoricalMultiMatch.tsx','pressureProfile');
test('pressure coverage rejects located counts above total',()=>assert.equal(pressure({pressures:1},{cells:[{kind:'Pressure',x:0,y:0,count:2}]}),null));
const passing=loadModuleFunction('HistoricalMultiMatch.tsx','passingProfile');
test('passing profile excludes unmapped players and self links',()=>{const p=passing({nodes:[{id:1},{id:2}],links:[{from:1,to:2,count:3},{from:1,to:1,count:9},{from:1,to:3,count:9}]});assert.equal(p.total,3);assert.equal(p.ranked.length,1)});

const validWindow=loadModuleFunction('MatchWindowComparison.tsx','validWindowResponse');
const windowFixture=()=>({own:{teamId:1,requestedCount:13,selectedCount:1,matches:[{id:10,utcDate:'2026-11-01',homeTeam:{id:1},awayTeam:{id:3}}]},opponent:{teamId:2,requestedCount:47,selectedCount:0,matches:[]}});
test('match windows accept incomplete but consistent coverage',()=>assert.equal(validWindow(windowFixture(),1,2,13,47),true));
test('match windows reject swapped team identity',()=>{const d=windowFixture();d.own.teamId=2;assert.equal(validWindow(d,1,2,13,47),false)});
test('match windows reject duplicate match records',()=>{const d=windowFixture();d.own.matches.push(d.own.matches[0]);d.own.selectedCount=2;assert.equal(validWindow(d,1,2,13,47),false)});
test('match windows reject unrelated fixture',()=>{const d=windowFixture();d.own.matches[0].homeTeam.id=4;assert.equal(validWindow(d,1,2,13,47),false)});
test('match windows reject stale requested count',()=>assert.equal(validWindow(windowFixture(),1,2,12,47),false));

const windowError=loadModuleFunction('MatchWindowComparison.tsx','windowHttpError');
test('match window rate limit provides wait guidance',()=>assert.match(windowError(429),/bekleyip/));
test('match window provider errors provide retry guidance',()=>{for(const status of [502,503,504])assert.match(windowError(status),/tekrar dene/i)});
test('match window invalid filters provide selection guidance',()=>assert.match(windowError(422),/filtrelerini/));
test('match window unknown errors have safe fallback',()=>assert.equal(windowError(500),'Maç geçmişi yüklenemedi. Tekrar dene.'));

function requestFixture(fetchMock){
 const src=fs.readFileSync(new URL('../src/MatchWindowComparison.tsx',import.meta.url),'utf8');
 const tree=ts.createSourceFile('MatchWindowComparison.tsx',src,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const nodes=['windowHttpError','fetchWindowJson'].map(name=>{const n=tree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);assert.ok(n);return n.getText(tree)});
 const js=ts.transpileModule(nodes.join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 return new Function('fetch',js+'\nreturn fetchWindowJson')(fetchMock);
}
const pendingFetch=(_url,{signal})=>new Promise((resolve,reject)=>{
 const fail=()=>reject(new DOMException('Aborted','AbortError'));
 if(signal.aborted)fail();else signal.addEventListener('abort',fail,{once:true});
});
test('match request returns valid JSON',async()=>{
 const load=requestFixture(async()=>new Response(JSON.stringify({matches:[]})));
 assert.deepEqual(await load('/test',new AbortController().signal,1000),{matches:[]});
});
test('match request timeout is reported explicitly',async()=>{
 await assert.rejects(requestFixture(pendingFetch)('/test',new AbortController().signal,10),/zaman aşımına/);
});
test('match request cancels when parent aborts',async()=>{
 const c=new AbortController(),p=requestFixture(pendingFetch)('/test',c.signal,1000);
 c.abort();await assert.rejects(p,{name:'AbortError'});
});
test('match request respects an already aborted parent',async()=>{
 const c=new AbortController();c.abort();
 await assert.rejects(requestFixture(pendingFetch)('/test',c.signal,1000),{name:'AbortError'});
});
test('match request handles invalid JSON',async()=>{
 await assert.rejects(requestFixture(async()=>new Response('invalid'))('/test',new AbortController().signal,1000),/geçersiz veri/);
});
test('match request handles HTTP errors before parsing body',async()=>{
 await assert.rejects(requestFixture(async()=>new Response('invalid',{status:429}))('/test',new AbortController().signal,1000),/bekleyip/);
});

function reportFixture(){
 const src=fs.readFileSync(new URL('../src/MatchWindowComparison.tsx',import.meta.url),'utf8');
 const tree=ts.createSourceFile('MatchWindowComparison.tsx',src,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const code=['scoreProfile','scoreSignals','buildWindowReport'].map(name=>{const n=tree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);assert.ok(n);return n.getText(tree)}).join('\n');
 return new Function(ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText+'\nreturn buildWindowReport')();
}
test('export retains independent match counts and source links',()=>{
 const d=windowFixture();d.warning='Score only';
 const report=reportFixture()(d,{own:'Own',opponent:'Opponent'},{own:'home',opponent:'away'},{},'Completed');
 assert.match(report,/13 \/ 1/);assert.match(report,/47 \/ 0/);
 assert.match(report,/https:\/\/api\.football-data\.org\/v4\/matches\/10/);
 assert.match(report,/taktik çıkarım yapılmadı/);
});
test('export distinguishes missing metrics from zero',()=>{
 const d=windowFixture();d.trends={own:{scoredCount:0,wins:0,draws:0,losses:0,pointsPerMatch:null,goalsForPerMatch:null,goalsAgainstPerMatch:null,chronologicalMatches:[]}};
 const report=reportFixture()(d,{own:'Own',opponent:'Opponent'},{own:'all',opponent:'all'},{},'Cancelled');
 assert.match(report,/Puan \/ maç: Veri yok/);assert.match(report,/Cancelled/);
});

const summarizeTraining=loadModuleFunction('main.tsx','trainingSummary');
const groupTraining=loadModuleFunction('main.tsx','trainingHistoryGroups');
test('empty training plan has no completion percentage',()=>{
 assert.deepEqual(summarizeTraining([]),{count:0,approved:0,completed:0,plannedMinutes:0,completedPlannedMinutes:0,completion:null});
});
test('training duration includes rest between repetitions only',()=>{
 const d={minutes:8,reps:3,rest:2,approved:true,completed:true};
 assert.equal(summarizeTraining([d]).plannedMinutes,28);
 assert.equal(summarizeTraining([d]).completedPlannedMinutes,28);
});
test('unapproved completed flags do not count as completion',()=>{
 const d={minutes:10,reps:1,rest:2};
 const result=summarizeTraining([{...d,approved:true,completed:true},{...d,approved:false,completed:true}]);
 assert.equal(result.completed,1);assert.equal(result.completion,50);assert.equal(result.completedPlannedMinutes,10);
});
test('training history groups Sunday and Monday into distinct weeks',()=>{
 const rows=[{date:'2026-11-29',planned:30,actual:35},{date:'2026-11-30',planned:40,actual:45},{date:'2026-12-01',planned:20,actual:25}];
 assert.deepEqual(groupTraining(rows,'','','week'),[{key:'2026-11-23',count:1,planned:30,actual:35},{key:'2026-11-30',count:2,planned:60,actual:70}]);
});
test('monthly training history filters inclusively without inventing empty periods',()=>{
 const rows=[{date:'2026-10-01',planned:10,actual:15},{date:'2026-12-01',planned:20,actual:25},{date:'2026-12-02',planned:30,actual:35}];
 assert.deepEqual(groupTraining(rows,'2026-10-01','2026-12-01','month'),[{key:'2026-10',count:1,planned:10,actual:15},{key:'2026-12',count:1,planned:20,actual:25}]);
});
test('training history rejects impossible calendar dates',()=>{
 assert.deepEqual(groupTraining([{date:'2026-02-30',planned:10,actual:15}],'','','month'),[]);
});
