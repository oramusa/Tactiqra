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
