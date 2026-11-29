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
