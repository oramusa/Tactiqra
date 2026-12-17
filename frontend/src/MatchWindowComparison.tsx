import React, {useEffect, useState, useRef} from 'react';
import type {TacticalEvidence} from './evidence';

type Team = {id:number; name:string; crest?:string|null};
type WindowData = {teamId:number; requestedCount:number; selectedCount:number; matches:Array<{id:number;utcDate:string;homeTeam:{id:number;name:string};awayTeam:{id:number;name:string};homeGoals:number|null;awayGoals:number|null}>;coverageNote?:string|null;coverage?:{ratio:number;complete:boolean;providerReturned:number;providerRequestLimit:number;source:string;competition:string;scoreOnly:boolean}};
type Identity={event_match_id:string;metadata_source:string;match_date:string;competition:string;home_team_id:number;away_team_id:number;home_goals:number;away_goals:number};
type MappingRow={providerMatchId:number;status:string;reason:string;eventSource?:string;identityStatus?:string;identity?:Identity|null};
function compareIdentity(m:WindowData['matches'][number],row?:MappingRow){
 if(row?.identityStatus==='ambiguous')return {status:'Ambiguous',reason:'Duplicate event match ID'};
 const v=row?.identity;
 if(!v)return {status:'Unverified',reason:'Explicit identity metadata unavailable'};
 const differences=[v.match_date!==m.utcDate?.slice(0,10)?'UTC date':null,v.competition!=='PD'?'competition':null,v.home_team_id!==m.homeTeam.id?'home team':null,v.away_team_id!==m.awayTeam.id?'away team':null,v.home_goals!==m.homeGoals||v.away_goals!==m.awayGoals?'score':null].filter(Boolean);
 return differences.length?{status:'Mismatch',reason:differences.join(', ')}:{status:row?.status==='verified_file'?'Consistent metadata + file':'Consistent metadata only',reason:'Declared metadata agrees; independent provider verification pending'};
}
type Trend = {metricType:string;scoredCount:number;wins:number;draws:number;losses:number;goalsForPerMatch:number|null;goalsAgainstPerMatch:number|null;pointsPerMatch:number|null;warning:string|null;chronologicalMatches:Array<{matchId:number;date:string;goalsFor:number;goalsAgainst:number;result:string}>};
type Comparison = {status:string;own:WindowData;opponent:WindowData;trends?:{own:Trend;opponent:Trend};warning:string};
const MAX_MATCHES=100; // Matches backend's currently validated maximum.
async function fetchWindowJson(url:string,signal:AbortSignal,timeoutMs=45000):Promise<unknown>{
 const controller=new AbortController();
 const cancel=()=>controller.abort();
 if(signal.aborted)cancel();
 else signal.addEventListener('abort',cancel,{once:true});
 let timedOut=false;
 const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
 try{
  const response=await fetch(url,{signal:controller.signal});
  if(!response.ok)throw new Error(windowHttpError(response.status));
  return await response.json();
 }catch(e){
  if(timedOut)throw new Error('Veri isteği zaman aşımına uğradı. Tekrar dene.');
  if(e instanceof SyntaxError)throw new Error('Sunucudan geçersiz veri geldi. Tekrar dene.');
  throw e;
 }finally{clearTimeout(timer);signal.removeEventListener('abort',cancel);}
}
function windowHttpError(status:number):string{
 if(status===429)return 'API kullanım sınırına ulaşıldı. Bir süre bekleyip tekrar dene.';
 if(status===503)return 'Veri servisi şu anda hazır değil. Daha sonra tekrar dene.';
 if(status===502||status===504)return 'Futbol veri sağlayıcısına ulaşılamadı. Tekrar dene.';
 if(status===401||status===403)return 'Veri servisine erişim izni yok.';
 if(status===422)return 'Takım seçimini ve maç filtrelerini kontrol et.';
 return 'Maç geçmişi yüklenemedi. Tekrar dene.';
}
function validWindowResponse(data:unknown,ownId:number,oppId:number,ownCount:number,oppCount:number):data is Comparison{
 if(!data||typeof data!=='object')return false;
 const d=data as Comparison;
 const valid=(w:WindowData,id:number,count:number)=>!!w&&w.teamId===id&&w.requestedCount===count&&Number.isSafeInteger(w.selectedCount)&&w.selectedCount>=0&&w.selectedCount<=count&&Array.isArray(w.matches)&&w.matches.length===w.selectedCount&&new Set(w.matches.map(m=>m?.id)).size===w.matches.length&&w.matches.every(m=>!!m&&Number.isSafeInteger(m.id)&&m.id>0&&typeof m.utcDate==='string'&&!!m.homeTeam&&!!m.awayTeam&&(m.homeTeam.id===id||m.awayTeam.id===id));
 return valid(d.own,ownId,ownCount)&&valid(d.opponent,oppId,oppCount);
}
function scoreProfile(rows:Trend['chronologicalMatches']){
 const n=rows.length;
 const count=(predicate:(m:Trend['chronologicalMatches'][number])=>boolean)=>rows.filter(predicate).length;
 return {n,scored:count(m=>m.goalsFor>0),multiple:count(m=>m.goalsFor>=2),blank:count(m=>m.goalsFor===0),clean:count(m=>m.goalsAgainst===0),concededMultiple:count(m=>m.goalsAgainst>=2),both:count(m=>m.goalsFor>0&&m.goalsAgainst>0)};
}
function scoreSignals(p:ReturnType<typeof scoreProfile>){
 if(p.n<5)return [];
 const signals:{label:string;count:number;kind:'strength'|'weakness'}[]=[];
 if(p.scored/p.n>=.8)signals.push({label:'Düzenli gol üretimi',count:p.scored,kind:'strength'});
 if(p.clean/p.n>=.4)signals.push({label:'Gol yemeden bitirme eğilimi',count:p.clean,kind:'strength'});
 if(p.blank/p.n>=.4)signals.push({label:'Gol üretilemeyen maçlar',count:p.blank,kind:'weakness'});
 if(p.concededMultiple/p.n>=.4)signals.push({label:'Birden fazla gol yenilen maçlar',count:p.concededMultiple,kind:'weakness'});
 return signals;
}
type TacticalProfile={analyzed:number;eligible:number;transitions:number;shots:number;goals:number};
function readTacticalProfile(raw:unknown,eligible:number):TacticalProfile|null{
 if(!raw||typeof raw!=='object')return null;
 const a=raw as {status?:string;analyzedMatches?:number;requestedMatches?:number;perAnalyzedMatch?:{transitions:number;shotsAfterTransition:number;goalsAfterTransition:number}};
 const n=a.analyzedMatches,m=a.perAnalyzedMatch;
 if(a.status==='not_configured'||typeof n!=='number'||!Number.isInteger(n)||n<=0||n>eligible||a.requestedMatches!==eligible||!m)return null;
 const values=[m.transitions,m.shotsAfterTransition,m.goalsAfterTransition];
 if(!values.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0)||values[2]>values[1])return null;
 return {analyzed:n,eligible,transitions:values[0],shots:values[1],goals:values[2]};
}
function preparationTasks(p:ReturnType<typeof scoreProfile>){
 const tasks=['Maç videosundan skor eğilimlerini doğrula.','Antrenman hedeflerini teknik ekip ile belirle.'];
 for(const signal of scoreSignals(p)){
  if(signal.label==='Düzenli gol üretimi')tasks.push('Rakibin gol öncesi pozisyonlarını videoda incele.');
  if(signal.label==='Gol yemeden bitirme eğilimi')tasks.push('Rakibin gol yemediği maçlarda savunma organizasyonunu videoda incele.');
  if(signal.label==='Gol üretilemeyen maçlar')tasks.push('Rakibin gol atamadığı maçlarda hücum sekanslarını incele.');
  if(signal.label==='Birden fazla gol yenilen maçlar')tasks.push('Rakibin gol yediği pozisyonları videoda incele.');
 }
 return tasks;
}
function buildWindowReport(data:Comparison,names:{own:string;opponent:string},venues:{own:string;opponent:string},profiles:Partial<Record<'own'|'opponent',TacticalProfile>>,note:string){
 const lines=['TACTIQRA | OpponentIQ maç hazırlık raporu','Kaynak: football-data.org / LaLiga','Skor analizi taktik veya oyuncu performansı ölçümü değildir.',note];
 const fmt=(n:number|null|undefined)=>n==null?'Veri yok':n.toFixed(2);
 for(const side of ['own','opponent'] as const){
  const w=data[side],t=data.trends?.[side],p=profiles[side];
  lines.push('',names[side]+' | Saha: '+venues[side],'İstenen / seçilen: '+w.requestedCount+' / '+w.selectedCount);
  if(w.coverageNote)lines.push(w.coverageNote);
  if(t){
   lines.push('Skorlu maç: '+t.scoredCount,'G/B/M: '+t.wins+'/'+t.draws+'/'+t.losses,'Puan / maç: '+fmt(t.pointsPerMatch),'Gol / maç: '+fmt(t.goalsForPerMatch),'Yenilen / maç: '+fmt(t.goalsAgainstPerMatch));
   const profile=scoreProfile(t.chronologicalMatches);
   lines.push('Gol atılan / gol yenilmeyen / 2+ gol yenilen: '+profile.scored+'/'+profile.clean+'/'+profile.concededMultiple+' (örneklem '+profile.n+')');
   if(side==='opponent')lines.push(...scoreSignals(profile).map(v=>v.label+': '+v.count+'/'+profile.n),'Sinyaller betimleyici eşiklere dayanır; video doğrulaması gerekir.');
   if(t.warning)lines.push(t.warning);
  }else lines.push('Skor trendi mevcut değil.');
  lines.push(p?'Geçici olay raporu: '+p.analyzed+'/'+p.eligible+' uygun maç; geçiş/maç '+fmt(p.transitions)+'; şut/maç '+fmt(p.shots)+'; gol/maç '+fmt(p.goals)+'; bağımsız doğrulama bekliyor.':'Geçerli olay raporu yok; taktik çıkarım yapılmadı.');
  for(const m of w.matches)lines.push(m.utcDate+' | '+m.homeTeam.name+' '+(m.homeGoals??'—')+':'+(m.awayGoals??'—')+' '+m.awayTeam.name+' | https://api.football-data.org/v4/matches/'+m.id);
 }
 lines.push('',data.warning);
 return lines.join('\n');
}
function printWindowReport(report:string,notes:string,data:Comparison,own:Team|undefined,opponent:Team|null){
 const popup=window.open('','_blank');
 if(!popup)return false;
 popup.opener=null;
 const doc=popup.document;
 doc.title='Tactiqra | OpponentIQ';
 const style=doc.createElement('style');
 style.textContent='@page{size:A4;margin:16mm}body{font:11pt system-ui,sans-serif;color:#17221c;margin:24px}h1{font-size:24pt;margin:0}h2{font-size:13pt;border-bottom:1px solid #bbb;padding-bottom:6px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:10pt/1.55 system-ui,sans-serif}button{padding:10px 16px;margin-bottom:16px}@media print{button{display:none}body{margin:0}}';
 doc.head.append(style);
 const button=doc.createElement('button');button.textContent='Yazdır / PDF kaydet';button.onclick=()=>popup.print();
 const heading=doc.createElement('h1');heading.textContent='TACTIQRA';
 const subtitle=doc.createElement('h2');subtitle.textContent='OpponentIQ · Maç hazırlık raporu';
 const body=doc.createElement('pre');body.textContent=report;
 doc.body.append(button,heading,subtitle);
 const grid=doc.createElement('div');grid.style.cssText='display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:16px 0';
 for(const side of ['own','opponent'] as const){
  const team=side==='own'?own:opponent,w=data[side],t=data.trends?.[side];
  const card=doc.createElement('section');card.style.cssText='border:1px solid #aaa;padding:12px;break-inside:avoid';
  if(team?.crest){try{const url=new URL(team.crest);if(url.protocol==='https:'){const img=doc.createElement('img');img.src=url.href;img.referrerPolicy='no-referrer';img.alt='';img.width=40;img.height=40;img.style.objectFit='contain';img.onerror=()=>img.remove();card.append(img)}}catch{/* optional logo */}}
  const name=doc.createElement('h2');name.textContent=team?.name??(side==='own'?'Kendi takımım':'Rakip');card.append(name);
  const coverage=doc.createElement('p');coverage.textContent='Seçilen / istenen: '+w.selectedCount+'/'+w.requestedCount;card.append(coverage);
  const meter=doc.createElement('progress');meter.max=w.requestedCount;meter.value=w.selectedCount;meter.setAttribute('aria-label','Maç kapsamı');card.append(meter);
  const form=doc.createElement('p');form.textContent='Son 5 skorlu maç (eskiden yeniye): '+(t?.chronologicalMatches.slice(-5).map(m=>m.result==='W'?'G':m.result==='D'?'B':'M').join(' · ')||'Veri yok');card.append(form);
  const points=doc.createElement('p');points.textContent='Puan / maç: '+(t?.pointsPerMatch==null?'Veri yok':t.pointsPerMatch.toFixed(2));card.append(points);grid.append(card);
 }
 doc.body.append(grid,body);
 if(notes.trim()){const label=doc.createElement('h2');label.textContent='Antrenör notları (manuel)';const content=doc.createElement('pre');content.textContent=notes;doc.body.append(label,content);}
 return true;
}
function positiveCount(text:string, fallback:number){const n=Number(text);return Number.isInteger(n)&&n>=1&&n<=MAX_MATCHES?n:fallback;}
function MatchCount({title,value,onChange}:{title:string;value:number;onChange:(v:number)=>void}){
 const [draft,setDraft]=useState(String(value));
 useEffect(()=>setDraft(String(value)),[value]);
 return <div className="window-count"><label>{title}<span>Last {value} matches</span></label><div className="window-number"><input aria-label={`${title} match count`} type="number" min="1" max={MAX_MATCHES} step="1" value={draft} onChange={e=>{setDraft(e.target.value);const n=Number(e.target.value);if(Number.isInteger(n)&&n>=1&&n<=MAX_MATCHES)onChange(n);}} onBlur={()=>{const n=positiveCount(draft,value);onChange(n);setDraft(String(n));}}/><span>matches</span></div><input aria-label={`${title} match slider`} type="range" min="1" max={MAX_MATCHES} value={value} onChange={e=>onChange(Number(e.target.value))}/><div className="window-range"><span>1</span><span>{MAX_MATCHES}</span></div></div>;
}
export default function MatchWindowComparison({teams,opponent,onOpponentLimitApplied,onCoachEvidence}:{teams:Team[];opponent:Team|null;onOpponentLimitApplied:(n:number)=>void;onCoachEvidence?:(e:TacticalEvidence)=>void}){
 const [ownTeamId,setOwnTeamId]=useState<number|null>(null);
 const [ownCount,setOwnCount]=useState(13),[opponentCount,setOpponentCount]=useState(47);
 const [ownVenue,setOwnVenue]=useState('all'),[opponentVenue,setOpponentVenue]=useState('all');
 const [result,setResult]=useState<Comparison|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 const [phase,setPhase]=useState<'idle'|'matches'|'coverage'|'tactical'>('idle');
 const [reportNotes,setReportNotes]=useState('');
 const [preparationDraft,setPreparationDraft]=useState<string|null>(null);
 const [printError,setPrintError]=useState('');
 const generation=useRef(0);
 const activeRequest=useRef<AbortController|null>(null);
 useEffect(()=>()=>{generation.current++;activeRequest.current?.abort();},[]);
 const [profiles,setProfiles]=useState<Partial<Record<'own'|'opponent',TacticalProfile>>>({});
 const [mapping,setMapping]=useState<Record<string,{status:string;rows:MappingRow[]}>>({});
 const [eventAudit,setEventAudit]=useState<{own:string;opponent:string}|null>(null);
 const [tacticalAudit,setTacticalAudit]=useState<{own:string;opponent:string}|null>(null);
 useEffect(()=>{generation.current++;activeRequest.current?.abort();setLoading(false);setPhase('idle');setReportNotes('');setPreparationDraft(null);setPrintError('');setMapping({});setResult(null);setEventAudit(null);setTacticalAudit(null);setProfiles({});setError('')},[ownTeamId,opponent?.id,ownCount,opponentCount,ownVenue,opponentVenue]);
 useEffect(()=>{if(ownTeamId===opponent?.id)setOwnTeamId(null)},[opponent?.id,ownTeamId]);
 async function apply(){if(!ownTeamId||!opponent){setError('Kendi takımını ve rakip takımı seç.');return;}
  const q=new URLSearchParams({own_team_id:String(ownTeamId),opponent_team_id:String(opponent.id),own_match_limit:String(ownCount),opponent_match_limit:String(opponentCount),own_venue:ownVenue,opponent_venue:opponentVenue});
  activeRequest.current?.abort();const controller=new AbortController();activeRequest.current=controller;const request=++generation.current;setLoading(true);setPhase('matches');setPreparationDraft(null);setError('');setResult(null);setMapping({});setEventAudit(null);setTacticalAudit(null);setProfiles({});
  try{const data=await fetchWindowJson(`/api/v1/opponentiq/match-windows?${q}`,controller.signal);if(request!==generation.current)return;if(!validWindowResponse(data,ownTeamId,opponent.id,ownCount,opponentCount))throw new Error('Maç verisi kimliği veya kapsamı uyuşmuyor.');setResult(data);setPhase('coverage');onOpponentLimitApplied(opponentCount);
   const tactical = async (teamId:number,ids:number[],side:'own'|'opponent') => {if(!ids.length)return 'Maç bulunamadı';try{const a=await fetchWindowJson(`/api/v1/opponentiq/tactical-batch?${new URLSearchParams({team_id:String(teamId),match_ids:ids.join(',')})}`,controller.signal,20000) as {status?:string;analyzedMatches:number;requestedMatches:number;perAnalyzedMatch?:{transitions:number;shotsAfterTransition:number;goalsAfterTransition:number}};if(a.status==='not_configured')return 'Taktik rapor manifesti yapılandırılmadı';const profile=readTacticalProfile(a,ids.length);if(!profile)return 'Geçerli taktik metrik bulunamadı';if(request===generation.current)setProfiles(old=>({...old,[side]:profile}));const metrics=a.perAnalyzedMatch;return `${a.analyzedMatches} / ${a.requestedMatches} uygun maç için geçici taktik raporu · ${metrics?`Geçiş/maç: ${metrics.transitions}; şut/maç: ${metrics.shotsAfterTransition}; gol/maç: ${metrics.goalsAfterTransition}`:'Doğrulanmış rapor yok'} · Taktik doğruluk bağımsız onay bekliyor`; }catch{return 'Taktik rapor servisine ulaşılamadı';}};
   const audit = async (w:WindowData,side:string) => {const ids=w.matches.map(m=>m.id);let rows:MappingRow[]=[];let status='unavailable';try{if(ids.length){const a=await fetchWindowJson(`/api/v1/opponentiq/event-coverage?${new URLSearchParams({match_ids:ids.join(',')})}`,controller.signal,20000) as {status?:string;matches?:MappingRow[]};status=typeof a?.status==='string'?a.status:'unavailable';rows=Array.isArray(a?.matches)?a.matches.filter(row=>!!row&&typeof row==='object'):[];}}catch{/* fail closed */}if(request===generation.current)setMapping(old=>({...old,[side]:{status,rows}}));const eligible=w.matches.filter(m=>compareIdentity(m,rows.find(r=>r.providerMatchId===m.id)).status==='Consistent metadata + file').map(m=>m.id);return {eligible,message:eligible.length+' / '+ids.length+' maç: metadata ve dosya tutarlı; bağımsız kimlik doğrulaması bekliyor ('+status+')'};};
   const [a,b]=await Promise.all([audit(data.own,'own'),audit(data.opponent,'opponent')]);if(request!==generation.current)return;setEventAudit({own:a.message,opponent:b.message});setPhase('tactical');
   const [ownTactical,opponentTactical]=await Promise.all([a.eligible.length?tactical(ownTeamId,a.eligible,'own'):Promise.resolve('Taktik analiz engellendi: tutarlı maç eşleştirmesi yok'),b.eligible.length?tactical(opponent.id,b.eligible,'opponent'):Promise.resolve('Taktik analiz engellendi: tutarlı maç eşleştirmesi yok')]);if(request===generation.current)setTacticalAudit({own:ownTactical,opponent:opponentTactical})}catch(e){if(request===generation.current)setError(e instanceof TypeError?'Bağlantı kurulamadı. İnternet bağlantını kontrol edip tekrar dene.':e instanceof Error?e.message:'Beklenmeyen hata. Tekrar dene.')}finally{if(request===generation.current){activeRequest.current=null;setLoading(false);setPhase('idle')}}
 }
 const trendProfile=(t:Trend)=>{
  const recent=t.chronologicalMatches.slice(-5),previous=t.chronologicalMatches.slice(-10,-5);
  const points=(m:Trend['chronologicalMatches'][number])=>m.result==='W'?3:m.result==='D'?1:0;
  const average=(rows:Trend['chronologicalMatches'],metric:(m:Trend['chronologicalMatches'][number])=>number)=>rows.length?rows.reduce((sum,m)=>sum+metric(m),0)/rows.length:null;
  return {recent,previous,recentPoints:average(recent,points),previousPoints:average(previous,points),recentFor:average(recent,m=>m.goalsFor),recentAgainst:average(recent,m=>m.goalsAgainst)};
 };
 const ownName=teams.find(t=>t.id===ownTeamId)?.name||'Kendi takımım';
 const fmt=(v:number|null|undefined)=>v==null?'—':v.toFixed(2);
 const summary=result?.trends;
 const displayTeam=(label:string, t:Trend, w:WindowData)=> <article className="insight-card" key={label}>
  <div className="insight-card-top"><span>{label}</span><strong>{w.selectedCount} / {w.requestedCount} maç</strong></div>
  <div className="insight-metrics"><div><small>Puan / maç</small><b>{fmt(t.pointsPerMatch)}</b></div><div><small>Gol / maç</small><b>{fmt(t.goalsForPerMatch)}</b></div><div><small>Yenilen / maç</small><b>{fmt(t.goalsAgainstPerMatch)}</b></div></div>
  <div className="insight-form" aria-label={`${label} son maç sonuçları`}>{t.chronologicalMatches.slice(-8).map(m=><span key={m.matchId} className={`form-${m.result}`} title={`${m.date.slice(0,10)} · ${m.goalsFor}-${m.goalsAgainst}`}>{m.result}</span>)}</div>
  <p>{t.scoredCount} skor doğrulandı · {t.wins}G / {t.draws}B / {t.losses}M</p>{t.warning&&<p role="status">{t.warning}</p>}
 </article>;
 return <section className="match-window-panel" aria-label="Independent match analysis windows"><div className="eyebrow">OPPONENTIQ / MATCH ANALYSIS WINDOW</div><h3>Bağımsız maç aralıkları</h3><p>Her takım için ayrı maç sayısı belirle. Slider ve sayı girişi aynı değeri kullanır.</p><div className="window-team-grid"><div className="window-team"><label htmlFor="own-team-select">Kendi takımım</label><select id="own-team-select" value={ownTeamId??''} onChange={e=>setOwnTeamId(e.target.value?Number(e.target.value):null)}><option value="">Takım seç</option>{teams.filter(t=>t.id!==opponent?.id).map(t=><option value={t.id} key={t.id}>{t.name}</option>)}</select><MatchCount title="My team" value={ownCount} onChange={setOwnCount}/><label>Saha filtresi<select value={ownVenue} onChange={e=>setOwnVenue(e.target.value)}><option value="all">Tüm maçlar</option><option value="home">İç saha</option><option value="away">Deplasman</option></select></label></div><div className="window-team"><label>Rakip takım</label><div className="window-selected">{opponent?.name||'Yukarıdan rakip seç'}</div><MatchCount title="Opponent team" value={opponentCount} onChange={setOpponentCount}/><label>Saha filtresi<select value={opponentVenue} onChange={e=>setOpponentVenue(e.target.value)}><option value="all">Tüm maçlar</option><option value="home">İç saha</option><option value="away">Deplasman</option></select></label></div></div><div className="window-footer"><span>{ownName}: son {ownCount} · {opponent?.name||'Rakip'}: son {opponentCount}</span><button onClick={apply} disabled={loading||!ownTeamId||!opponent}>{loading?'Yükleniyor…':'Analizi uygula'}</button></div>{loading&&<div role="status" aria-live="polite" className="window-progress"><p>{phase==='matches'?'1 / 3 · Maç geçmişi yükleniyor':phase==='coverage'?'2 / 3 · Olay verisi kapsamı kontrol ediliyor':'3 / 3 · Uygun taktik raporları kontrol ediliyor'}</p><progress aria-label="Analiz aşaması" max={3} value={phase==='matches'?1:phase==='coverage'?2:3}/><button type="button" onClick={()=>{generation.current++;activeRequest.current?.abort();activeRequest.current=null;setLoading(false);setPhase('idle');setError('Analiz iptal edildi. Yeniden başlatabilirsin.')}}>Analizi iptal et</button></div>}{error&&<p role="alert" className="window-error">{error}</p>}{result&&<div className="window-results"><div className="insight-heading"><div><div className="eyebrow">VERIFIED SCORELINE INTELLIGENCE</div><h4>Karşılaştırma özeti</h4><button type="button" disabled={loading} onClick={()=>{const report=buildWindowReport(result,{own:ownName,opponent:opponent?.name||'Rakip'},{own:ownVenue,opponent:opponentVenue},profiles,error||'Analiz isteği sona erdi.');const url=URL.createObjectURL(new Blob([report],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='tactiqra-opponentiq-report.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}}>Raporu indir (TXT)</button><button type="button" disabled={loading} onClick={()=>{setPrintError('');if(!printWindowReport(buildWindowReport(result,{own:ownName,opponent:opponent?.name||'Rakip'},{own:ownVenue,opponent:opponentVenue},profiles,error||'Analiz isteği sona erdi.'),reportNotes,result,teams.find(t=>t.id===ownTeamId),opponent))setPrintError('Yazdırma penceresi engellendi. Tarayıcıda açılır pencerelere izin ver.')}}>Yazdır / PDF</button>{printError&&<p role="alert">{printError}</p>}<label>Antrenör notları<textarea value={reportNotes} maxLength={4000} onChange={e=>setReportNotes(e.target.value)} placeholder="Maç hazırlığı için manuel notlar"/></label></div><span>Skor verileri · Taktik metrik değil</span></div>{summary&&<><div className="insight-grid">{displayTeam(ownName,summary.own,result.own)}{displayTeam(opponent?.name||'Rakip',summary.opponent,result.opponent)}</div><section aria-label="Comparison evidence quality" className="window-result-grid">{(['own','opponent'] as const).map(side=>{const w=result[side],t=summary[side];return <div key={side}><strong>{side==='own'?ownName:opponent?.name} · Analiz kapsamı</strong><p>İstenen: {w.requestedCount} · Seçilen: {w.selectedCount} · Skoru mevcut: {t.scoredCount}</p><p>Skor kapsamı: {w.requestedCount>0?Math.round(100*t.scoredCount/w.requestedCount)+'%':'—'}</p>{t.scoredCount===0?<p role="status">Karşılaştırılabilir skor verisi yok.</p>:t.scoredCount<5?<p role="status">Küçük örneklem: sonuçlar yalnızca betimleyicidir.</p>:null}</div>})}</section>{summary.own.scoredCount!==summary.opponent.scoredCount&&<p role="status">Takımların örneklem büyüklükleri farklı. Maç başına değerler betimleyici karşılaştırma sağlar; taktik üstünlük veya istatistiksel anlamlılık göstermez.</p>}{(result.own.selectedCount<result.own.requestedCount||result.opponent.selectedCount<result.opponent.requestedCount)&&<p role="status">En az bir maç aralığı eksik; sonuçlar yalnızca mevcut maçları temsil eder.</p>}</>}{summary&&<section aria-label="Recent scoreline performance"><h4>Son 5 maç · Performans trendi</h4><p>Seçilen maç aralığındaki skoru mevcut karşılaşmalar, kronolojik sırayla. Taktik veya oyuncu performansı ölçümü değildir.</p><div className="window-result-grid">{(['own','opponent'] as const).map(side=>{const p=trendProfile(summary[side]);const comparable=p.recent.length===5&&p.previous.length===5;const delta=comparable&&p.recentPoints!==null&&p.previousPoints!==null?p.recentPoints-p.previousPoints:null;return <article className="insight-card" key={side}><strong>{side==='own'?ownName:opponent?.name}</strong><p>Son {p.recent.length}/5 skorlu maç</p><div className="insight-form">{p.recent.map(m=><span key={m.matchId} className={'form-'+m.result} title={m.date.slice(0,10)+' · '+m.goalsFor+'-'+m.goalsAgainst}>{m.result}</span>)}</div><div className="insight-metrics"><div><small>Puan / maç</small><b>{fmt(p.recentPoints)}</b></div><div><small>Gol / maç</small><b>{fmt(p.recentFor)}</b></div><div><small>Yenilen / maç</small><b>{fmt(p.recentAgainst)}</b></div></div><p>{delta===null?'Trend farkı için 10 skorlu maç gerekli.':'Önceki 5 maça göre puan/maç farkı: '+(delta>0?'+':'')+delta.toFixed(2)}</p></article>})}</div></section>}{summary&&<section aria-label="Attack and defense scoreline profile"><h4>Hücum ve savunma · Skor profili</h4><p>Seçilen aralıktaki skoru mevcut maçlar. Bu oranlar şut kalitesi, pres, xG veya taktik davranış ölçümü değildir.</p><div className="window-result-grid">{(['own','opponent'] as const).map(side=>{const p=scoreProfile(summary[side].chronologicalMatches);const metrics=[['Gol atılan maç',p.scored],['2+ gol atılan maç',p.multiple],['Gol atılamayan maç',p.blank],['Gol yenilmeyen maç',p.clean],['2+ gol yenilen maç',p.concededMultiple],['İki takım da gol attı',p.both]] as const;return <article className="insight-card" key={side}><strong>{side==='own'?ownName:opponent?.name}</strong><p>{p.n} skorlu maç</p>{metrics.map(([label,count])=><div key={label}><p>{label}: {p.n?Math.round(100*count/p.n)+'% · '+count+'/'+p.n:'Veri yok'}</p>{p.n>0&&<div className="coverage-meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(100*count/p.n)}><div style={{width:100*count/p.n+'%'}}/></div>}</div>)}</article>})}</div></section>}{summary&&<section aria-label="Opponent scoreline signals"><h4>Rakip · Güçlü ve zayıf skor eğilimleri</h4><p>Betimleyici eşikler: gol atma ≥ %80; gol yememe, gol atamama veya 2+ gol yeme ≥ %40. En az 5 skorlu maç gerekir. Lig ortalamasına göre sıralama veya taktik teşhis değildir.</p>{(()=>{const p=scoreProfile(summary.opponent.chronologicalMatches),signals=scoreSignals(p);return <div className="window-result-grid">{(['strength','weakness'] as const).map(kind=><article className="insight-card" key={kind}><strong>{kind==='strength'?'Olumlu skor sinyalleri':'İncelenecek skor sinyalleri'}</strong>{p.n<5?<p>Yetersiz örneklem ({p.n}/5).</p>:signals.filter(v=>v.kind===kind).length? <ul>{signals.filter(v=>v.kind===kind).map(v=><li key={v.label}>{v.label}: {v.count}/{p.n} maç (%{Math.round(100*v.count/p.n)})</li>)}</ul>:<p>Bu eşikleri karşılayan sinyal yok.</p>}</article>)}</div>})()}<p>Maç videosu veya eşleştirilmiş olay verisiyle doğrulamadan antrenman ya da maç taktiği önerisi olarak kullanılmamalıdır.</p></section>}<section aria-label="Provisional tactical behavior"><h4>Tactical Behavior · Geçiş profili</h4><p>Yalnızca metadata ve dosya tutarlılığı kontrol edilen maçlardan geçici olay raporları. Bağımsız taktik doğrulaması bekleniyor.</p><div className="window-result-grid">{(['own','opponent'] as const).map(side=>{const p=profiles[side];return <article className="insight-card" key={side}><strong>{side==='own'?ownName:opponent?.name}</strong>{p?<><p>{p.analyzed}/{p.eligible} uygun maç analiz edildi · {result[side].selectedCount} seçilen maç</p><div className="insight-metrics"><div><small>Geçiş / maç</small><b>{fmt(p.transitions)}</b></div><div><small>Geçiş sonrası şut / maç</small><b>{fmt(p.shots)}</b></div><div><small>Geçiş sonrası gol / maç</small><b>{fmt(p.goals)}</b></div></div></>:<p role="status">{loading?'Olay kapsamı kontrol ediliyor…':'Geçerli olay raporu yok; davranış çıkarımı yapılmadı.'}</p>}</article>})}</div><p>Şut bölgeleri, pres ve tekrarlanan hareket örüntüleri bu metriklerden çıkarılamaz.</p></section>{summary&&opponent&&onCoachEvidence&&<section><h4>CoachIQ · Skor kanıtı aktarımı</h4><p>Rakibin seçili skor geçmişini inceleme notu olarak aktar. Taktik veya oyuncu davranışı çıkarılmaz.</p><label>Maç hazırlığı · Düzenlenebilir inceleme görevleri<textarea maxLength={2000} value={preparationDraft??preparationTasks(scoreProfile(summary.opponent.chronologicalMatches)).join('\n')} onChange={e=>setPreparationDraft(e.target.value)}/></label><p>Bu görevler video doğrulaması içindir; antrenman reçetesi değildir. CoachIQ aktarımına dahil edilir.</p><button type="button" disabled={!summary.opponent.chronologicalMatches.length||loading} onClick={()=>{const rows=summary.opponent.chronologicalMatches.filter(m=>Number.isSafeInteger(m.matchId)&&m.matchId>0);const unique=Array.from(new Map(rows.map(m=>[m.matchId,m])).values());if(!unique.length)return;const p=scoreProfile(unique);onCoachEvidence({version:1,module:'OpponentIQ',provider:'football-data.org',scope:opponent.name+' | LaLiga | '+opponentVenue+' | requested '+opponentCount,title:'Rakip skor profili',observation:p.n+' skorlu maç; gol atılan '+p.scored+'; gol yenilmeyen '+p.clean+'; 2+ gol yenilen '+p.concededMultiple,recommendation:(preparationDraft??preparationTasks(p).join('\n')).trim()||'Skor eğilimlerini video ve olay verisiyle karşılaştır; taktik görevleri manuel belirle.',coverage:{matched:p.n,eligible:p.n,analyzed:Math.max(p.n,result.opponent.selectedCount)},matches:unique.map(m=>({matchId:m.matchId,source:'https://api.football-data.org/v4/matches/'+m.matchId,eventIds:[]})),limitations:['Scoreline only; no event or tracking evidence.','Requested window: '+opponentCount+' matches; venue: '+opponentVenue]})}}>CoachIQ’ya skor kanıtı gönder</button></section>}<h4>Data Collection & Match Mapping</h4><p>Skor kaydı, olay dosyası bütünlüğü ve maç kimliği ayrı kontrollerdir. Dosya doğrulaması kimlik doğrulaması değildir.</p>{(['own','opponent'] as const).map(side=>{const w=result[side],audit=mapping[side],verified=audit?.rows.filter(r=>r.status==='verified_file').length??0;return <details key={side}><summary>{side==='own'?ownName:opponent?.name} · {w.selectedCount}/{w.requestedCount} maç · {audit?verified+' dosya doğrulandı':'Olay kontrolü bekleniyor / erişilemedi'}</summary><p>Manifest: {audit?.status??'unknown'} · Maç kimliği: beyan edilen metadata ile skor sağlayıcısı karşılaştırılır; bağımsız doğrulama yok</p><div style={{overflowX:'auto'}}><table><thead><tr><th>Match ID</th><th>Match</th><th>Score</th><th>Event file</th><th>Identity check</th><th>Reason / source</th></tr></thead><tbody>{w.matches.map(m=>{const row=audit?.rows.find(r=>r.providerMatchId===m.id),identity=compareIdentity(m,row);return <tr key={m.id}><td>{m.id}</td><td>{m.utcDate?.slice(0,10)} · {m.homeTeam.name} – {m.awayTeam.name}</td><td>{m.homeGoals??'—'}:{m.awayGoals??'—'}</td><td>{row?.status??(audit?.status==='not_configured'?'not configured':'unknown')}</td><td><strong>{identity.status}</strong><br/>{identity.reason}{row?.identity&&<><br/>Event ID: {row.identity.event_match_id}<br/>{row.identity.metadata_source}</>}</td><td>{row?.reason??'No verified mapping'} {row?.eventSource??''}</td></tr>})}</tbody></table></div></details>})}<h4>Gerçek maç kapsamı</h4><div className="window-result-grid">{([['Kendi takımım',result.own],['Rakip',result.opponent]] as const).map(([label,window])=><div key={label}><strong>{label}: {window.selectedCount} / {window.requestedCount} maç</strong><div role="meter" aria-label={`${label} veri kapsamı`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(100*window.selectedCount/window.requestedCount)} className="coverage-meter"><div style={{width:`${100*window.selectedCount/window.requestedCount}%`}} /></div><p className="coverage-caption">Kapsam: %{Math.round(100*window.selectedCount/window.requestedCount)} · Kaynak: football-data.org / LaLiga · Yalnızca skor verisi</p>{window.coverageNote&&<p role="status">{window.coverageNote}</p>}{window.selectedCount<window.requestedCount&&<p role="status">İstenen maçların tamamı mevcut değil.</p>}<ol>{window.matches.map(m=><li key={m.id}>{m.utcDate?.slice(0,10)} · {m.homeTeam.name} {m.homeGoals??'–'}:{m.awayGoals??'–'} {m.awayTeam.name}</li>)}</ol></div>)}</div>{tacticalAudit&&<div className="window-result-grid" role="status"><p>Kendi takımım — {tacticalAudit.own}</p><p>Rakip — {tacticalAudit.opponent}</p></div>}{eventAudit&&<div className="window-result-grid" role="status"><p>Kendi takımım — {eventAudit.own}</p><p>Rakip — {eventAudit.opponent}</p></div>}{result.trends&&<div className="window-result-grid" aria-label="Scoreline trends">{([['Kendi takımım',result.trends.own],['Rakip',result.trends.opponent]] as const).map(([label,t])=><div key={label}><h4>{label} — Skor trendi</h4><p>Skoru bulunan maç: {t.scoredCount} · G/B/M: {t.wins}/{t.draws}/{t.losses}</p><p>Maç başına puan: {t.pointsPerMatch??'Veri yok'} · Atılan gol: {t.goalsForPerMatch??'Veri yok'} · Yenilen gol: {t.goalsAgainstPerMatch??'Veri yok'}</p>{t.warning&&<p role="status">{t.warning}</p>}<div aria-label="Chronological results">{t.chronologicalMatches.map(m=><span key={m.matchId} title={`${m.date.slice(0,10)} · ${m.goalsFor}-${m.goalsAgainst}`} style={{display:'inline-block',padding:'5px 8px',margin:'3px',borderRadius:5,background:m.result==='W'?'#16634e':m.result==='D'?'#66572c':'#743d43'}}>{m.result}</span>)}</div></div>)}</div>}<p className="window-warning">{result.warning}</p></div>}<p className="window-disclaimer">Şimdilik LaLiga maç geçmişi seçilir; ısı haritası ve taktik metrikler için ayrıca eşleştirilmiş event verisi gerekir. Sunucu şu anda en fazla 100 maç kabul eder.</p></section>;
}
