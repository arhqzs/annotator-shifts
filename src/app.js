(function(){
"use strict";
/* Annotator Shifts v8
   Two separate experiences driven by S.mode:
     'me'   -> the annotator screen: who am I, what do I do next. Nothing about managing the team.
     'lead' -> the lead console (PIN): live board, tasks, team + shift times, timesheet.
   The lead console is reached with ?lead in the link (or 5 quick taps on the logo). */

/* ---------- tiny helpers ---------- */
var $ = function(s,r){return (r||document).querySelector(s);};
var esc = function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
var uid = function(){ try{ if(crypto&&crypto.randomUUID) return crypto.randomUUID(); }catch(e){} return 'id_'+Date.now().toString(36)+Math.random().toString(36).slice(2,9); };
var nowISO = function(){ return new Date().toISOString(); };
var DOW=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
var DOWFULL=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
var WEEK=[1,2,3,4,5,6,0];

/* ---------- link parameters ---------- */
var QS=(function(){ var o={}; try{ String(location.search||'').replace(/^\?/,'').split('&').forEach(function(kv){ if(!kv) return; var i=kv.indexOf('='); var k=decodeURIComponent(i<0?kv:kv.slice(0,i)); o[k]=i<0?'':decodeURIComponent(kv.slice(i+1)); }); }catch(e){} return o; })();
var HASH=''; try{ HASH=String(location.hash||''); }catch(e){}
var WANT_LEAD=Object.prototype.hasOwnProperty.call(QS,'lead') || /(^|[#&])lead\b/.test(HASH);
/* ?sandbox=name keeps test data (and this device's remembered state) completely apart from the real board.
   Any sandbox parameter, even an empty or odd one, always gets a namespace — it can never fall through to real data. */
var SBXRAW=null; Object.keys(QS).forEach(function(k){ if(k.toLowerCase()==='sandbox') SBXRAW=QS[k]; });
var SBX=SBXRAW==null?'':(String(SBXRAW).replace(/[^a-zA-Z0-9]/g,'').slice(0,24)||'test');
var NS=SBX?('sbx_'+SBX+'_'):'';
var STANDALONE=!!window.FIREBASE_CONFIG;

function lsGet(k){ try{return localStorage.getItem(NS+k);}catch(e){return null;} }
function lsSet(k,v){ try{localStorage.setItem(NS+k,v);}catch(e){} }
function lsDel(k){ try{localStorage.removeItem(NS+k);}catch(e){} }

/* ---------- state ---------- */
var S = {
  db:null, user:null, canWrite:null, writeBlocked:false, notConfigured:false,
  people:[], shifts:[], sessions:[], tasks:[], settings:null,
  loaded:{people:false,shifts:false,sessions:false,tasks:false,settings:false},
  loadTimedOut:false, loadError:false,
  meId:lsGet('as_me'), mode:WANT_LEAD?'lead':'me',
  leadOk:false, leadDev:lsGet('as_lead_dev')==='1', _memLead:null, _leadInit:false,
  theme:lsGet('as_theme'),
  tab:null, now:new Date(),
  modal:false, boardFilterProblems:false, taskFilter:'all', histPerson:'', expand:{},
  pendingAlerts:[], _alertIds:[], _ackMem:{}, _ac:null, weekOffset:0, histMode:'hours', _csv:null,
  flash:null, qaWho:'', qaErr:'', paErr:'', pinErr:false, hs:null, focusAfter:null, _meApplied:false, _brandTaps:[]
};
function isLead(){ return S.mode==='lead' && S.leadOk; }

/* theme */
function applyTheme(){
  if(S.theme==='dark'||S.theme==='light') document.documentElement.setAttribute('data-theme',S.theme);
  else document.documentElement.removeAttribute('data-theme');
}
applyTheme();

/* ---------- timezone-aware helpers ---------- */
var _tzCache={}, _tzN=0;
function tzParts(date, tz){
  var key=tz+'|'+Math.floor(date.getTime()/30000);
  if(_tzCache[key]) return _tzCache[key];
  var p={};
  try{
    var dtf=new Intl.DateTimeFormat('en-US',{timeZone:tz,hour12:false,weekday:'short',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
    dtf.formatToParts(date).forEach(function(x){p[x.type]=x.value;});
  }catch(e){
    var d=date; p.weekday=DOW[d.getDay()]; p.year=d.getFullYear(); p.month=d.getMonth()+1; p.day=d.getDate(); p.hour=d.getHours(); p.minute=d.getMinutes();
  }
  var wd={Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6}[p.weekday]; if(wd==null) wd=0;
  var hour=parseInt(p.hour,10)%24; var min=parseInt(p.minute,10);
  var r={dow:wd,minOfDay:hour*60+min,hour:hour,minute:min,y:+p.year,mo:+p.month,d:+p.day};
  if(++_tzN>3000){ _tzCache={}; _tzN=0; }
  _tzCache[key]=r; return r;
}
function viewerTz(){ try{return Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';}catch(e){return 'UTC';} }
function validTz(tz){ if(!tz) return false; try{ new Intl.DateTimeFormat('en-US',{timeZone:tz}); return true; }catch(e){ return false; } }
function tzAbbr(tz){ if(!tz) return ''; return tz.split('/').pop().replace(/_/g,' '); }
function fmtClock(date, tz){
  try{ return new Intl.DateTimeFormat('en-US',{timeZone:tz,hour:'numeric',minute:'2-digit',hour12:true}).format(date); }
  catch(e){ return new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',hour12:true}).format(date); }
}
function minLabel(min){
  min=((min%1440)+1440)%1440; var h=Math.floor(min/60), m=min%60; var ap=h<12?'AM':'PM'; var h12=h%12; if(h12===0) h12=12;
  return h12+':'+(m<10?'0':'')+m+' '+ap;
}
function validISO(v){ return !!v && !isNaN(new Date(v).getTime()); }
function elapsedLabel(fromISO, to){
  var ms=(to||new Date()).getTime()-new Date(fromISO).getTime(); if(!(ms>0)) ms=0;
  return msLabel(ms);
}
function hoursBetween(a,b){ var ms=new Date(b).getTime()-new Date(a).getTime(); return ms>0?ms/3600000:0; }
function msLabel(ms){ if(!(ms>0))ms=0; var mins=Math.floor(ms/60000); var h=Math.floor(mins/60),m=mins%60; return (h>0?h+'h ':'')+m+'m'; }
/* breaks live on a session as sess.breaks = [{start,end}] (end null while on break) */
function openBreak(sess){ if(!sess||!sess.breaks||!sess.breaks.length) return null; var b=sess.breaks[sess.breaks.length-1]; return (b&&!b.end)?b:null; }
function breakMs(sess, uptoISO){ if(!sess||!sess.breaks) return 0; var end=(uptoISO?new Date(uptoISO):new Date()).getTime(); var t=0; sess.breaks.forEach(function(b){ if(!b||!b.start) return; var s=new Date(b.start).getTime(); var e=b.end?new Date(b.end).getTime():end; if(e>end) e=end; if(e>s) t+=e-s; }); return t; }
function workedMs(sess){ if(!sess||!validISO(sess.checkInAt)) return 0; var endISO=sess.checkOutAt||nowISO(); var gross=new Date(endISO).getTime()-new Date(sess.checkInAt).getTime(); if(!(gross>0))gross=0; return Math.max(0, gross-breakMs(sess, endISO)); }

/* ---------- derivations ---------- */
function activePeople(){ return S.people.filter(function(p){return p.active!==false;}); }
function sortedPeople(){ return activePeople().slice().sort(function(a,b){ return String(a.name||'').localeCompare(String(b.name||'')); }); }
function personById(id){ for(var i=0;i<S.people.length;i++) if(S.people[i].id===id) return S.people[i]; return null; }
function taskById(id){ for(var i=0;i<S.tasks.length;i++) if(S.tasks[i].id===id) return S.tasks[i]; return null; }
function sessionById(id){ for(var i=0;i<S.sessions.length;i++) if(S.sessions[i].id===id) return S.sessions[i]; return null; }
function firstName(p){ return String((p&&p.name)||'').trim().split(/\s+/)[0]||''; }
function shiftsFor(id){ return S.shifts.filter(function(s){return s.personId===id && s.active!==false;}); }
function openSessionFor(id){ for(var i=0;i<S.sessions.length;i++){ var s=S.sessions[i]; if(s.personId===id && !s.checkOutAt) return s; } return null; }
function tasksFor(id){ return S.tasks.filter(function(t){return t.assigneeId===id;}); }
/* a task whose person was removed counts as unassigned */
function hasAssignee(t){ var p=t&&t.assigneeId?personById(t.assigneeId):null; return !!(p&&p.active!==false); }
function grace(){ return (S.settings&&S.settings.shiftGraceMinutes!=null)?S.settings.shiftGraceMinutes:15; }
function openFlagHrs(){ return (S.settings&&S.settings.openPunchFlagHours!=null)?S.settings.openPunchFlagHours:12; }
function orgName(){ return (S.settings&&S.settings.orgName)||'Annotator Shifts'; }
/* lead PIN: 0000 until the lead chooses another one; an explicitly empty PIN means "no PIN" */
function pinChosen(){ return !!(S.settings && S.settings.leadPin!=null); }
function leadPin(){ return pinChosen()?String(S.settings.leadPin):'0000'; }
function leadTok(){ return 'pin:'+leadPin(); }
function grantLead(){ S.leadOk=true; S.leadDev=true; S._memLead=leadTok(); lsSet('as_lead2',leadTok()); lsSet('as_lead_dev','1'); }

function onShiftNow(p){
  var z=tzParts(S.now,p.timezone||'UTC');
  var list=shiftsFor(p.id), best=null;
  for(var i=0;i<list.length;i++){ var sh=list[i];
    var overnight=sh.endMin<=sh.startMin;
    if(!overnight){
      if(sh.dayOfWeek===z.dow && z.minOfDay>=sh.startMin && z.minOfDay<sh.endMin) best={onShift:true,startMin:sh.startMin,endMin:sh.endMin,shift:sh,crossed:false};
    } else {
      if(sh.dayOfWeek===z.dow && z.minOfDay>=sh.startMin) best={onShift:true,startMin:sh.startMin,endMin:sh.endMin,shift:sh,crossed:true};
      else if(sh.dayOfWeek===((z.dow+6)%7) && z.minOfDay<sh.endMin) best={onShift:true,startMin:sh.startMin,endMin:sh.endMin,shift:sh,crossed:true,tail:true};
    }
    if(best) break;
  }
  return best||{onShift:false};
}
function todaysShift(p){
  var z=tzParts(S.now,p.timezone||'UTC');
  var list=shiftsFor(p.id);
  for(var i=0;i<list.length;i++){ if(list[i].dayOfWeek===z.dow) return list[i]; }
  return null;
}
/* absolute start of the shift that is running now */
/* wall-clock time in a timezone -> real instant (correct across daylight-saving changes) */
function tzOffsetMin(ms,tz){ var z=tzParts(new Date(ms),tz); return Math.round((Date.UTC(z.y,z.mo-1,z.d,z.hour,z.minute)-Math.floor(ms/60000)*60000)/60000); }
function localToMs(y,mo,d,min,tz){ var guess=Date.UTC(y,mo-1,d)+min*60000; var off=tzOffsetMin(guess,tz); var t=guess-off*60000; var off2=tzOffsetMin(t,tz); if(off2!==off) t=guess-off2*60000; return t; }
function shiftStartMs(p, os){
  var tz=p.timezone||'UTC'; var z=tzParts(S.now,tz);
  var d=new Date(Date.UTC(z.y,z.mo-1,z.d-(os.tail?1:0)));
  return localToMs(d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate(),os.startMin||0,tz);
}
var EARLY_MS=180*60000; // a session counts for a shift if it began at most 3h before the shift
function openOverdue(sess){ if(!sess) return false; return hoursBetween(sess.checkInAt,nowISO())>openFlagHrs(); }
function prioRank(t){ var m={high:0,normal:1,low:2}; var v=m[t.priority]; return v==null?1:v; }
function queueFor(pid){
  return tasksFor(pid).filter(function(t){return t.status==='todo'||!t.status;})
    .sort(function(a,b){ return (prioRank(a)-prioRank(b)) || ((a.rank||0)-(b.rank||0)); });
}
function currentTask(p){
  var mine=tasksFor(p.id);
  var inprog=mine.filter(function(t){return t.status==='in_progress';});
  if(inprog.length){ inprog.sort(function(a,b){return String(b.updatedAt||'').localeCompare(String(a.updatedAt||''));}); return {task:inprog[0],kind:'working'}; }
  var blocked=mine.filter(function(t){return t.status==='blocked';});
  var todo=queueFor(p.id);
  if(todo.length) return {task:todo[0],kind:'next'};
  if(blocked.length) return {task:blocked[0],kind:'blocked'};
  return {task:null,kind:'none'};
}
function stuckTaskOf(p){ return tasksFor(p.id).filter(function(t){return t.status==='blocked';})[0]||null; }
function statusOf(p){
  var os=onShiftNow(p); var sess=openSessionFor(p.id); var clocked=!!sess; var overdue=clocked&&openOverdue(sess);
  if(overdue) return {key:'overdue',label:'Forgot to clock out?',cls:'warn',color:'var(--warn)'};
  if(clocked && openBreak(sess)) return {key:'break',label:'On break',cls:'info',color:'var(--info)'};
  if(os.onShift && clocked) return {key:'working',label:'On shift',cls:'ok',color:'var(--ok)'};
  if(os.onShift && !clocked){
    var start=shiftStartMs(p,os);
    var wasIn=S.sessions.some(function(s){ return s.personId===p.id && s.checkOutAt && validISO(s.checkInAt) && new Date(s.checkOutAt).getTime()>start && new Date(s.checkInAt).getTime()>=start-EARLY_MS; });
    if(wasIn) return {key:'left',label:'Clocked out early',cls:'warn',color:'var(--warn)'};
    if(S.now.getTime() < start+grace()*60000) return {key:'expected',label:'Expected soon',cls:'muted',color:'var(--muted)'};
    return {key:'absent',label:'Absent',cls:'bad',color:'var(--bad)'};
  }
  if(!os.onShift && clocked) return {key:'unscheduled',label:'Clocked in (off-schedule)',cls:'info',color:'var(--info)'};
  var z2=tzParts(S.now,p.timezone||'UTC');
  var didToday=S.sessions.some(function(s){ if(s.personId!==p.id||!s.checkOutAt||!validISO(s.checkInAt)) return false; return [s.checkInAt,s.checkOutAt].some(function(v){ var zz=tzParts(new Date(v),p.timezone||'UTC'); return zz.y===z2.y&&zz.mo===z2.mo&&zz.d===z2.d; }); });
  if(didToday) return {key:'done',label:'Done for the day',cls:'muted',color:'var(--muted)'};
  return {key:'off',label:'Off',cls:'muted',color:'var(--muted)'};
}
/* late = first arrival for the running shift came after start + grace (a lunch re-clock-in is not "late") */
function isLateClockedIn(p){
  var os=onShiftNow(p), sess=openSessionFor(p.id); if(!os.onShift||!sess) return false;
  var start=shiftStartMs(p,os); var first=null;
  S.sessions.forEach(function(s){ if(s.personId!==p.id||!validISO(s.checkInAt)) return; var ci=new Date(s.checkInAt).getTime(); var co=s.checkOutAt?new Date(s.checkOutAt).getTime():Infinity; if(co>start && ci>=start-EARLY_MS && (first==null||ci<first)) first=ci; });
  return first!=null && first > start+grace()*60000;
}
function coverage(){
  var ppl=activePeople(); var sched=0,clocked=0,gap=0,late=0,absent=0,blocked=0,notask=0,overdue=0,onbreak=0,left=0,unsched=0;
  ppl.forEach(function(p){
    var os=onShiftNow(p), sess=openSessionFor(p.id), od=sess&&openOverdue(sess);
    var st=statusOf(p);
    if(os.onShift) sched++;
    if(sess&&!od) clocked++;
    if(sess&&openBreak(sess)) onbreak++;
    if(os.onShift&&!sess) gap++;
    if(st.key==='absent') absent++;
    if(st.key==='left') left++;
    if(st.key==='unscheduled') unsched++;
    if(isLateClockedIn(p)) late++;
    if(od) overdue++;
    var ct=currentTask(p);
    if(os.onShift&&sess&&!od&&!openBreak(sess)&&ct.kind!=='working'&&ct.kind!=='next') notask++;
    if(stuckTaskOf(p)) blocked++;
  });
  return {sched:sched,clocked:clocked,gap:gap,late:late,absent:absent,left:left,blocked:blocked,notask:notask,overdue:overdue,onbreak:onbreak,unsched:unsched,total:ppl.length};
}
function exceptionRank(p){
  var st=statusOf(p); var ct=currentTask(p); var os=onShiftNow(p); var sess=openSessionFor(p.id);
  if(st.key==='overdue') return 0;
  if(st.key==='absent') return 1;
  if(isLateClockedIn(p)) return 2;
  if(os.onShift&&sess&&!openBreak(sess)&&ct.kind!=='working'&&ct.kind!=='next') return 3;
  if(stuckTaskOf(p)) return 4;
  if(st.key==='left') return 4;
  if(st.key==='expected') return 5;
  if(st.key==='working') return 6;
  if(st.key==='break') return 6.5;
  if(st.key==='unscheduled') return 7;
  return 9;
}

/* ---------- db init ---------- */
function toArr(snap){ var a=[]; snap.docs.forEach(function(d){ var o=Object.assign({}, d.data()||{}); o.id=d.id; a.push(o); }); return a; }
function allLoaded(){ return S.loaded.people&&S.loaded.shifts&&S.loaded.sessions&&S.loaded.tasks&&S.loaded.settings; }
function fromCache(snap){ return !!(snap&&snap.metadata&&snap.metadata.fromCache); }
function loadFailed(){ S.loadError=true; render(); }

async function initDb(){
  setTimeout(function(){ if(!allLoaded()){ S.loadTimedOut=true; render(); } }, 12000);
  if(STANDALONE){
    var cfg=window.FIREBASE_CONFIG||{};
    if(!cfg.projectId){ S.notConfigured=true; render(); return; }
    try{
      if(!firebase.apps.length) firebase.initializeApp(cfg);
      var signedIn=false;
      for(var attempt=0; attempt<2 && !signedIn; attempt++){ try{ await firebase.auth().signInAnonymously(); signedIn=true; }catch(e){} }
      S.user=firebase.auth().currentUser||null;
      S.db=firebase.firestore();
    }catch(e){ loadFailed(); return; }
    S.canWrite=true;
  } else {
    try{ S.user = await (window.claude&&window.claude.use?window.claude.use('user'):Promise.resolve(null)); }catch(e){ S.user=null; }
    if(S.user){ try{ S.canWrite = await S.user.can('data.write'); }catch(e){ S.canWrite=null; } }
    try{ S.db = await (window.claude&&window.claude.use?window.claude.use('db'):Promise.resolve(null)); }catch(e){ S.db=null; }
  }
  var db=S.db;
  if(!db){ loadFailed(); return; }
  /* a listener that fails must never look like "loaded and empty" */
  ['people','shifts','sessions','tasks'].forEach(function(c){
    try{
      db.collection(NS+c).onSnapshot(function(snap){ S[c]=toArr(snap); if(!fromCache(snap)) S.loaded[c]=true; render(); }, loadFailed);
    }catch(e){ S.loadError=true; }
  });
  try{
    db.doc(NS+'settings/config').onSnapshot(function(snap){ var ex=(typeof snap.exists==='function')?snap.exists():snap.exists; S.settings=ex?(function(){var o=Object.assign({}, snap.data()||{});o.id='config';return o;})():null; if(!fromCache(snap)) S.loaded.settings=true; render(); }, loadFailed);
  }catch(e){ S.loadError=true; }
  if(S.loadError) render();
}
/* if the database client itself falls over, say so instead of silently freezing */
window.addEventListener('error', function(e){ if(/INTERNAL ASSERTION FAILED|INTERNAL UNHANDLED ERROR/.test(String(e&&e.message||''))) loadFailed(); });
window.addEventListener('unhandledrejection', function(e){ var m=''; try{ m=String((e&&e.reason&&e.reason.message)||e.reason||''); }catch(x){} if(/INTERNAL ASSERTION FAILED|INTERNAL UNHANDLED ERROR/.test(m)) loadFailed(); });

/* ---------- writes ---------- */
async function write(path, data, isUpdate){
  if(!S.db){ toast('Not connected yet — try again in a moment',{bad:true}); return false; }
  try{
    var ref=S.db.doc(NS+path);
    if(isUpdate){
      try{ await ref.update(data); }
      catch(e){
        var c=String(e&&e.code||''); var gone=(c==='not-found'||c==='not_found');
        if(!gone && !STANDALONE && c==='invalid_argument'){ try{ var g=await ref.get(); gone=!((typeof g.exists==='function')?g.exists():g.exists); }catch(x){} }
        if(!gone) throw e;
        toast('That item no longer exists',{bad:true}); return false; // never re-create a deleted record as an empty shell
      }
    } else await ref.set(data);
    return true;
  }catch(err){
    var code=String(err&&err.code||'');
    if(code==='permission-denied'||code==='invalid_argument'){ S.writeBlocked=true; toast('You don’t have permission to save changes here',{bad:true}); }
    else if(code==='resource-exhausted'||code==='quota_exceeded'){ toast('The database is busy — try again in a moment',{bad:true}); }
    else { toast('Could not save — check your connection',{bad:true}); }
    return false;
  }
}
async function del(path){ if(!S.db) return false; try{ await S.db.doc(NS+path).delete(); return true;}catch(e){ toast('Could not delete — check your connection',{bad:true}); return false; } }
function stamp(o){ o.updatedAt=nowISO(); o.updatedBy=isLead()?'lead':(S.meId||null); return o; }

/* ---------- actions ---------- */
async function clockIn(pid){
  if(openSessionFor(pid)) return;
  var byLead=isLead();
  var id=uid(); var sess=stamp({ personId:pid, checkInAt:nowISO(), checkOutAt:null, openedBy:byLead?'lead':'self', closedBy:null, shiftId:null, note:null });
  var ok=await write('sessions/'+id, sess);
  if(ok){ var p=personById(pid); (byLead?leadToast:toast)((byLead&&p?firstName(p)+' clocked in':'Shift started')+' · '+fmtClock(new Date(sess.checkInAt),viewerTz()), {undoLabel:byLead?'Undo clock-in':'Undo', undo:function(){ del('sessions/'+id); }}); }
}
async function clockOut(pid){
  var sess=openSessionFor(pid); if(!sess) return;
  var byLead=isLead(); var c=closePatch(sess, byLead?'lead':'self');
  var ok=await write('sessions/'+sess.id, c.patch, true);
  if(ok){ var p=personById(pid); var worked=msLabel(workedMs(Object.assign({},sess,c.patch)));
    var msg=c.planned?((byLead&&p?firstName(p)+'’s':'Your')+' forgotten shift was closed at its scheduled end ('+fmtClock(new Date(c.end),viewerTz())+')')
      :((byLead&&p?firstName(p)+' clocked out':'Shift ended')+' · worked '+worked);
    (byLead?leadToast:toast)(msg, {undoLabel:byLead?'Undo clock-out':'Undo — I’m still working', undo:function(){ if(openSessionFor(pid)) return; write('sessions/'+sess.id, reopenPatch(c), true); }}); }
}
function resumeShift(sid){ var s=sessionById(sid); S.flash=null; clearTimeout(flashTimer); if(!s||!s.checkOutAt||openSessionFor(s.personId)){ render(); return; } write('sessions/'+sid, stamp({checkOutAt:null, closedBy:null}), true); }
/* the scheduled end of the shift a session was for (used to close a forgotten clock-out sensibly) */
function plannedEndISO(sess){
  var p=personById(sess.personId); if(!p||!validISO(sess.checkInAt)) return null; var tz=p.timezone||'UTC';
  var ci=new Date(sess.checkInAt).getTime(); var z=tzParts(new Date(ci),tz); var best=null, wall=null;
  shiftsFor(p.id).forEach(function(sh){ var on=sh.endMin<=sh.startMin; var m=null, w=null;
    if(sh.dayOfWeek===z.dow){ var end=on?sh.endMin+1440:sh.endMin; if(z.minOfDay<end && z.minOfDay>=sh.startMin-180){ m=end-z.minOfDay; w=end; } }
    else if(on && sh.dayOfWeek===((z.dow+6)%7) && z.minOfDay<sh.endMin){ m=sh.endMin-z.minOfDay; w=sh.endMin; }
    if(m!=null && m>0 && (best==null||m<best)){ best=m; wall=w; } });
  if(best==null) return null;
  var t=localToMs(z.y,z.mo,z.d,wall,tz); if(t<=ci || t>=Date.now()) return null;
  return new Date(t).toISOString();
}
/* how to close an open session: a forgotten one ends at its scheduled shift end, a running break ends with it */
function closePatch(sess, by){
  var planned=openOverdue(sess)?plannedEndISO(sess):null; var end=planned||nowISO();
  var patch=stamp({checkOutAt:end, closedBy:by}); var prevBreaks=(sess.breaks||[]).slice(); var ob=openBreak(sess);
  if(ob){ var br=prevBreaks.slice(); if(new Date(ob.start).getTime()<new Date(end).getTime()) br[br.length-1]={start:ob.start,end:end}; else br.pop(); patch.breaks=br; }
  return {patch:patch, planned:planned, end:end, prevBreaks:prevBreaks, ob:ob};
}
function reopenPatch(c){ var back={checkOutAt:null,closedBy:null}; if(c.ob) back.breaks=c.prevBreaks; return stamp(back); }
async function fixClockout(sess){
  var c=closePatch(sess,'lead');
  var ok=await write('sessions/'+sess.id, c.patch, true);
  if(ok){ var p=personById(sess.personId);
    leadToast(c.planned?('Closed at the end of '+(p?firstName(p)+'’s':'their')+' shift ('+fmtClock(new Date(c.end),viewerTz())+')'):'Shift closed now', {undoLabel:'Undo close', undo:function(){ write('sessions/'+sess.id, reopenPatch(c), true); }}); }
}
async function setTaskStatus(task, status, extra, silent){
  var byLead=isLead();
  var patch=stamp(Object.assign({status:status}, extra||{}));
  if(status==='in_progress'){ patch.startedAt=task.startedAt||nowISO();
    if(task.assigneeId){ tasksFor(task.assigneeId).forEach(function(t){ if(t.id!==task.id&&t.status==='in_progress'){ write('tasks/'+t.id, stamp({status:'todo'}), true); } }); }
  }
  if(status==='done'){ patch.completedAt=nowISO(); }
  if(status==='blocked'&&!(extra&&('blockedReason' in extra))){ patch.blockedReason=task.blockedReason||null; }
  var prev={status:task.status||'todo', startedAt:task.startedAt||null, completedAt:task.completedAt||null, blockedReason:task.blockedReason||null};
  var ok=await write('tasks/'+task.id, patch, true);
  if(!ok||silent) return ok;
  var verb=status==='done'?'Done':status==='in_progress'?'Started':status==='blocked'?'Your lead has been told':status==='todo'?'Back in the queue':'Updated';
  var ul={done:'Undo done','in_progress':'Undo start',blocked:'Undo',todo:'Undo'}[status]||'Undo';
  var tt=task.title&&task.title.length>44?task.title.slice(0,42)+'…':(task.title||'task');
  (byLead?leadToast:toast)(verb+' · '+tt, {undoLabel:ul, undo:function(){
    var cur=taskById(task.id);
    if(!cur || (cur.status||'todo')!==status){ (byLead?leadToast:toast)('That task was changed since — nothing to undo'); return; }
    if(prev.status==='in_progress' && cur.assigneeId){ tasksFor(cur.assigneeId).forEach(function(t){ if(t.id!==task.id&&t.status==='in_progress') write('tasks/'+t.id, stamp({status:'todo'}), true); }); }
    write('tasks/'+task.id, stamp(prev), true); }});
  return ok;
}
async function assignTask(task, pid){
  var prev={assigneeId:task.assigneeId||null, status:task.status||'todo', assignedAt:task.assignedAt||null, assignedBy:task.assignedBy||null, blockedReason:task.blockedReason||null};
  if((pid||null)===prev.assigneeId && hasAssignee(task)) return;
  /* handing a task to someone gives them a clean start: not half-done, not "stuck" with another person's reason */
  var st=(task.status==='done'||task.status==='in_progress'||(pid&&task.status==='blocked'))?'todo':(task.status||'todo');
  var patch=stamp({assigneeId:pid||null, status:st});
  if(st!=='blocked') patch.blockedReason=null;
  if(pid){ patch.assignedAt=nowISO(); patch.assignedBy=isLead()?'lead':(S.meId||null); }
  var ok=await write('tasks/'+task.id, patch, true);
  if(ok){ var p=pid?personById(pid):null; leadToast(pid?('Given to '+(p?firstName(p):'them')+' — they’ll be alerted'):'Taken back — not assigned', {undoLabel:'Undo', undo:function(){ write('tasks/'+task.id, stamp(prev), true); }}); }
}
async function startBreak(pid){
  var sess=openSessionFor(pid); if(!sess||openBreak(sess)) return;
  var breaks=(sess.breaks||[]).slice(); breaks.push({start:nowISO(), end:null});
  await write('sessions/'+sess.id, stamp({breaks:breaks}), true);
}
async function endBreak(pid){
  var sess=openSessionFor(pid); if(!sess) return;
  var breaks=(sess.breaks||[]).slice(); var b=breaks[breaks.length-1];
  if(!b||b.end) return;
  breaks[breaks.length-1]={start:b.start, end:nowISO()};
  var ok=await write('sessions/'+sess.id, stamp({breaks:breaks}), true);
  if(ok && S.mode!=='lead') toast('Welcome back · '+elapsedLabel(b.start)+' break');
}
/* task links: only ever real http(s) addresses */
function safeUrl(u){
  var s=String(u==null?'':u).trim(); if(!s) return '';
  if(!/^https?:\/\//i.test(s)){ if(/^[a-z][a-z0-9+.\-]*:(?!\d)/i.test(s)) return ''; s='https://'+s; }
  if(/\s/.test(s)) return '';
  try{ var x=new URL(s); if(!/^https?:$/.test(x.protocol)) return ''; var h=x.hostname; if(!h || !(h==='localhost' || h.indexOf('.')>0 || /^\[.*\]$/.test(h))) return ''; return s; }catch(e){ return ''; }
}

/* ---------- new-task alerts (annotator) ----------
   We remember WHICH assignments this device has already shown (task id + assignment time),
   so nothing depends on two devices' clocks agreeing. */
function myAssigned(){ return S.meId? S.tasks.filter(function(t){return t.assigneeId===S.meId;}) : []; }
function alertKey(t){ return t.id+'@'+(t.assignedAt||''); }
function getAcked(){ var m=null; try{ m=JSON.parse(lsGet('as_ack_'+S.meId)||'null'); }catch(e){ m=null; } if(!m||typeof m!=='object') m=S._ackMem[S.meId]||null; return m; }
function setAcked(m){ S._ackMem[S.meId]=m; lsSet('as_ack_'+S.meId, JSON.stringify(m)); }
function checkAlerts(me){
  if(!me){ S.pendingAlerts=[]; S._alertIds=[]; return; }
  var mine=myAssigned().filter(function(t){ return t.assignedAt && t.status!=='done'; });
  var acked=getAcked();
  if(!acked){ acked={}; mine.forEach(function(t){ acked[alertKey(t)]=1; }); setAcked(acked); } // first visit on this device: nothing is "new"
  else {
    // forget an acknowledgement only when the task was re-assigned to me afresh (new assignment time),
    // never just because it is done / taken away for a moment (undo, reopen and undo-delete must not re-alert)
    var cur={}, all={}, changed=false; myAssigned().forEach(function(t){ cur[t.id]=alertKey(t); }); S.tasks.forEach(function(t){ all[t.id]=1; });
    var ks=Object.keys(acked);
    ks.forEach(function(k){ var id=k.split('@')[0]; if((id in cur && cur[id]!==k) || (!all[id] && ks.length>300)){ delete acked[k]; changed=true; } });
    if(changed) setAcked(acked); }
  var news=mine.filter(function(t){ return !acked[alertKey(t)]; }).sort(function(a,b){ return String(a.assignedAt||'').localeCompare(String(b.assignedAt||'')); });
  var ids=news.map(function(t){return t.id;}); var prev=S._alertIds||[];
  S._alertIds=ids; S.pendingAlerts=ids;
  var fresh=news.filter(function(t){ return prev.indexOf(t.id)<0; });
  if(fresh.length){ notify('New task for you', String(fresh[0].title||'')+(fresh.length>1?' +'+(fresh.length-1)+' more':'')); beep(); }
}
function ackAlerts(){ if(!S.meId) return; var acked=getAcked()||{}; myAssigned().forEach(function(t){ if(t.assignedAt) acked[alertKey(t)]=1; }); setAcked(acked); S.pendingAlerts=[]; S._alertIds=[]; render(); }
function ackTask(t){ if(!t||!S.meId||t.assigneeId!==S.meId||!t.assignedAt) return; var a=getAcked()||{}; a[alertKey(t)]=1; setAcked(a); }
function canAskNotify(){ try{ return typeof Notification!=='undefined' && Notification.permission==='default' && !/Android/i.test(navigator.userAgent||''); }catch(e){ return false; } }
function notify(title, body){ try{ if(typeof Notification!=='undefined' && Notification.permission==='granted') new Notification(title,{body:body}); }catch(e){} }
function beep(){ try{ var Ac=window.AudioContext||window.webkitAudioContext; if(!Ac) return; var c=S._ac||(S._ac=new Ac()); if(c.state==='suspended'&&c.resume)c.resume(); var o=c.createOscillator(), g=c.createGain(); o.connect(g); g.connect(c.destination); o.type='sine'; o.frequency.value=880; g.gain.value=0.06; o.start(); g.gain.exponentialRampToValueAtTime(0.0001,c.currentTime+0.3); o.stop(c.currentTime+0.31);}catch(e){} }

/* ---------- messages ----------
   Annotator: a calm strip in a reserved slot of the page (nothing moves, nothing floats).
   Lead: one snackbar with fixed, always-readable colours. */
var flashTimer=null;
function toast(msg, opts){
  opts=opts||{}; msg=String(msg==null?'':msg).trim(); if(!msg) return;
  if(S.mode!=='lead'){
    S.flash={msg:msg, undo:opts.undo||null, undoLabel:opts.undoLabel||'Undo', bad:!!opts.bad};
    clearTimeout(flashTimer); flashTimer=setTimeout(function(){ S.flash=null; render(); }, opts.undo?10000:4500);
    render(); return;
  }
  var root=$('#toasts'); if(!root) return;
  root.innerHTML=''; // one at a time
  var el=document.createElement('div'); el.className='toast'; el.setAttribute('role','status');
  var span=document.createElement('span'); span.textContent=msg; el.appendChild(span);
  var t=setTimeout(function(){ remove(); }, opts.undo?7000:3500);
  function remove(){ clearTimeout(t); if(el.parentNode) el.parentNode.removeChild(el); }
  if(opts.undo){ var b=document.createElement('button'); b.type='button'; b.className='undo'; b.textContent=opts.undoLabel||'Undo';
    b.onclick=function(){ remove(); try{opts.undo();}catch(e){} }; el.appendChild(b); }
  root.appendChild(el);
}
/* confirmations of lead actions must never surface on the annotator screen (e.g. after Lock) */
function leadToast(msg, opts){ if(S.mode==='lead') toast(msg, opts); }
function clearToasts(){ var r=$('#toasts'); if(r) r.innerHTML=''; }
function flashHTML(){ var f=S.flash; if(!f) return ''; return '<div class="flash'+(f.bad?' bad':'')+'" role="status"><span>'+esc(f.msg)+'</span>'+(f.undo?'<button type="button" data-act="flash-undo">'+esc(f.undoLabel)+'</button>':'')+'</div>'; }

/* ---------- modal ---------- */
function openModal(html){ clearToasts(); S.modal=true; var r=$('#modalRoot'); r.innerHTML='<div class="scrim" id="scrim"><div class="sheet" role="dialog" aria-modal="true">'+html+'</div></div>';
  $('#scrim').addEventListener('mousedown',function(e){ if(e.target.id==='scrim') closeModal(); });
}
function closeModal(){ S.modal=false; S.hs=null; $('#modalRoot').innerHTML=''; render(); }
function sheetError(msg, focusSel){
  var stack=$('#modalRoot .sheet .stack'); if(!stack){ toast(msg,{bad:true}); return; }
  var e=$('#sheetErr'); if(!e){ e=document.createElement('div'); e.id='sheetErr'; e.className='sheeterr'; e.setAttribute('role','alert'); stack.insertBefore(e, stack.firstChild); }
  e.textContent=msg;
  if(focusSel){ var f=$(focusSel); if(f){ try{ f.focus(); }catch(x){} } }
}
function sheetHead(title, sub){ return '<div class="sheethead"><div style="min-width:0"><h2>'+title+'</h2>'+(sub?'<div class="muted" style="font-size:13px;overflow-wrap:anywhere">'+sub+'</div>':'')+'</div><button type="button" class="xbtn" data-act="close" aria-label="Close">✕</button></div>'; }
function focusSoon(sel){ setTimeout(function(){ var el=$(sel); if(el){ try{ el.focus(); }catch(e){} } },60); }
/* brief "it worked" feedback on the button itself (used inside sheets, where a snackbar would be hidden) */
function btnDone(el, text){ if(!el) return; var old=el.__old||el.textContent; el.__old=old; el.textContent=text; clearTimeout(el.__t); el.__t=setTimeout(function(){ try{ el.textContent=old; el.__old=null; }catch(e){} },1800); }

/* ---------- avatar ---------- */
function initials(name){ var p=String(name||'?').trim().split(/\s+/); return ((p[0]||'')[0]||'?').toUpperCase()+((p[1]||'')[0]||'').toUpperCase(); }
function safeColor(c){ return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(String(c||''))?String(c):'#6b7280'; }
/* dark initials on light colours, white on dark ones */
function inkOn(c){ var h=String(c).slice(1); if(h.length===3) h=h.charAt(0)+h.charAt(0)+h.charAt(1)+h.charAt(1)+h.charAt(2)+h.charAt(2); var w=[0.2126,0.7152,0.0722], L=0; for(var i=0;i<3;i++){ var v=parseInt(h.substr(i*2,2),16)/255; L+=w[i]*(v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)); } return L>0.2?'#161a22':'#ffffff'; }
function avatarHTML(p){ var c=safeColor(p&&p.color); return '<span class="avatar" style="background:'+c+';color:'+inkOn(c)+'" aria-hidden="true">'+esc(initials(p?p.name:'?'))+'</span>'; }
function cap(s){ return String(s||'').charAt(0).toUpperCase()+String(s||'').slice(1); }

/* ---------- links ---------- */
function baseUrl(){ try{ return location.origin+location.pathname; }catch(e){ return ''; } }
function linkFor(kind,id){ var q=[]; if(SBX) q.push('sandbox='+SBX); if(kind==='lead') q.push('lead'); if(kind==='me'&&id) q.push('me='+encodeURIComponent(id)); return baseUrl()+(q.length?'?'+q.join('&'):''); }
function syncUrl(){ if(!STANDALONE) return; try{ var q=[]; if(SBX) q.push('sandbox='+SBX); if(S.mode==='lead') q.push('lead'); history.replaceState(null,'',location.pathname+(q.length?'?'+q.join('&'):'')); }catch(e){} }

/* ========== RENDER ========== */
/* setView swaps the page content. It skips identical rebuilds (so a tap is never lost to a background
   refresh) and carries typed text + focus across rebuilds. */
function setView(html){
  var view=$('#view'); if(!view) return;
  if(view.__html===html){ applyFocus(); return; }
  var keep={}, act=document.activeElement, actId=(act&&act.id&&view.contains(act))?act.id:null, s0=null, s1=null;
  view.querySelectorAll('input[id],textarea[id]').forEach(function(el){ if(el.readOnly) return; keep[el.id]=(el.type==='checkbox')?el.checked:el.value; });
  if(actId){ try{ s0=act.selectionStart; s1=act.selectionEnd; }catch(e){} }
  view.__html=html; view.innerHTML=html;
  Object.keys(keep).forEach(function(id){ var el=document.getElementById(id); if(!el||!view.contains(el)) return; if(el.type==='checkbox') return; /* checkboxes are drawn from state */ el.value=keep[id]; });
  if(actId){ var n=document.getElementById(actId); if(n){ try{ n.focus(); if(s0!=null&&n.setSelectionRange) n.setSelectionRange(s0,s1); }catch(e){} } }
  applyFocus();
}
function applyFocus(){ if(!S.focusAfter) return; var el=document.getElementById(S.focusAfter); S.focusAfter=null; if(el){ try{ el.focus(); }catch(e){} } }
function setHeader(html){ var h=$('#topbar'); if(h.__html===html) return; h.__html=html; h.innerHTML=html; }
function setTabs(html){ var t=$('#tabs'); document.body.classList.toggle('has-tabs', !!html); if(t.__html===html) return; t.__html=html; t.innerHTML=html; }

function headerHTML(me){
  var org=orgName();
  var brand='<button type="button" class="brand" data-act="brand" aria-label="'+esc(org)+'"><span class="brandmark">'+esc(initials(org))+'</span>'+
    '<span class="brandwrap"><b>'+esc(org)+'</b>'+(isLead()?'<small>Lead console</small>':'')+'</span></button><div class="topspacer"></div>';
  if(isLead()){
    return brand+'<button type="button" class="iconbtn" data-act="theme" title="Light / dark" aria-label="Switch between light and dark">◐</button>'+
      '<button type="button" class="iconbtn" data-act="open-settings" title="Settings" aria-label="Settings">⚙</button>'+
      (S.people.length?'<button type="button" class="iconbtn" data-act="lock" title="Lock the lead console" aria-label="Lock the lead console">🔒 Lock</button>':'');
  }
  if(S.mode==='me' && me) return brand+'<button type="button" class="who" data-act="who" title="Not you? Switch person" aria-label="Signed in as '+esc(me.name)+'. Switch person">'+avatarHTML(me)+'<span class="nm">'+esc(me.name)+'</span></button>';
  return brand;
}

function render(){
  if(S.modal) return; // never rebuild behind an open sheet
  var me=S.meId?personById(S.meId):null;
  if(S.notConfigured){ setHeader(headerHTML(null)); setTabs(''); setView(bigNote('🔌','Database not connected yet','This site still needs its database connection. If you’re the owner, add the Firebase config and redeploy.')); return; }
  if(S.loadError || !allLoaded()){
    setHeader(headerHTML(null)); setTabs('');
    if(S.loadError || S.loadTimedOut){ setView(bigNote('⚠️',STANDALONE?'Can’t reach the shift board':'Can’t reach the shared data',STANDALONE?'Check your internet connection, then reload.':'This page needs to run inside Claude to load the shared shift data. Open it from your artifacts and make sure you’re signed in.')+'<div style="text-align:center"><button type="button" class="btn primary" data-act="reload">Reload</button></div>'); }
    else setView(loadingHTML());
    return;
  }
  // remembered lead access is tied to the CURRENT pin: changing the PIN locks every other device again
  if(!S._leadInit){ S._leadInit=true; if(lsGet('as_lead')!=null) lsDel('as_lead'); /* old-version key: no longer trusted */ }
  S.leadOk=(lsGet('as_lead2')===leadTok()) || (S._memLead===leadTok());

  // personal link (?me=<id>) — skips the "who are you" step
  if(!S._meApplied){ S._meApplied=true; if(QS.me && personById(QS.me) && personById(QS.me).active!==false){ S.meId=QS.me; lsSet('as_me',S.meId); me=personById(S.meId); syncUrl(); } }
  if(me && me.active===false) me=null;

  // a brand-new board (nobody added, no PIN chosen yet): whoever opens it sets it up.
  // An emptied board that already has a PIN only opens for a device that knows the PIN.
  var empty=S.people.length===0, virgin=empty && !pinChosen();
  if(empty && S.mode!=='lead' && (virgin || S.leadOk)){ S.mode='lead'; syncUrl(); }

  if(S.mode==='lead'){
    if(!S.leadOk){
      if(virgin || leadPin()==='') grantLead();
      else { document.title=orgName(); setHeader(headerHTML(null)); setTabs(''); if(!$('#f_pin')) S.focusAfter='f_pin'; setView(pinGateHTML()); return; }
    }
    renderLead(); return;
  }
  renderMe(me);
}

/* ---------- loading / notes ---------- */
function loadingHTML(){ return '<div class="empty"><div class="ic">⏳</div><div style="font-weight:600;color:var(--ink-2)">Loading…</div></div>'; }
function bigNote(ic,t,b){ return '<div class="empty"><div class="ic">'+ic+'</div><div style="font-weight:700;font-size:17px;color:var(--ink)">'+esc(t)+'</div><div style="margin-top:6px;max-width:42ch;margin-left:auto;margin-right:auto">'+esc(b)+'</div></div>'; }

/* =====================================================================
   ANNOTATOR SCREEN
   ===================================================================== */
function renderMe(me){
  setTabs('');
  setHeader(headerHTML(me));
  if(!me){
    document.title=orgName();
    var gone=S.meId?personById(S.meId):null;
    if(gone && gone.active===false){ setView('<div class="idwrap">'+bigNote('👋','You’re not on this board any more','If that’s a mistake, ask your lead to add you back.')+'<button type="button" class="linkbtn" data-act="switch-person">I’m someone else</button>'+leadDoorHTML()+'</div>'); return; }
    setView(identityHTML()); return;
  }
  checkAlerts(me);
  noteSorted(me);
  var n=(S.pendingAlerts||[]).length;
  document.title=(n?'('+n+') New task · ':'')+orgName();
  setView(meHTML(me));
}
/* tell the annotator when the lead has sorted a task they flagged as stuck */
function noteSorted(me){
  var now={}; tasksFor(me.id).forEach(function(t){ if(t.status==='blocked') now[t.id]=1; });
  var prev=(S._stuck&&S._stuck.pid===me.id)?S._stuck.ids:null; S._stuck={pid:me.id, ids:now};
  if(!prev) return;
  Object.keys(prev).forEach(function(id){ var t=taskById(id); if(t && !now[id] && t.assigneeId===me.id && (t.status||'todo')==='todo' && t.updatedBy==='lead'){
    S.flash={msg:'Your lead sorted “'+(t.title||'your task')+'” — it’s back in your list', undo:null, undoLabel:'', bad:false};
    clearTimeout(flashTimer); flashTimer=setTimeout(function(){ S.flash=null; render(); }, 6000); } });
}
function identityHTML(){
  var ppl=sortedPeople();
  if(!ppl.length) return '<div class="idwrap">'+bigNote('👋','Nothing here yet','Your lead is still setting things up. Check back soon.')+leadDoorHTML()+'</div>';
  var chips=ppl.map(function(p){ return '<button type="button" class="idchip" data-pick="'+esc(p.id)+'">'+avatarHTML(p)+'<span class="nm">'+esc(p.name)+'</span></button>'; }).join('');
  return '<div class="idwrap"><h1 style="font-size:26px">Who are you?</h1>'+
    '<p class="muted" style="margin:6px 0 0">Tap your name. This device will remember you.</p>'+
    '<div class="idgrid">'+chips+'</div>'+
    '<p class="muted" style="margin-top:22px;font-size:13px">Not on the list? Ask your lead to add you.</p>'+
    leadDoorHTML()+'</div>';
}
/* only ever shown on a device that has unlocked the lead console before */
function leadDoorHTML(){ return (S.leadDev||S.leadOk)?'<button type="button" class="linkbtn" data-act="go-lead">Lead console →</button>':''; }
function workedTodayMs(me){
  var z=tzParts(S.now,viewerTz()); var t=0;
  S.sessions.forEach(function(s){ if(s.personId!==me.id||!validISO(s.checkInAt)) return; var zz=tzParts(new Date(s.checkInAt),viewerTz()); if(zz.y===z.y&&zz.mo===z.mo&&zz.d===z.d) t+=workedMs(s); });
  return t;
}
function lastClosedSession(me){
  var best=null; S.sessions.forEach(function(s){ if(s.personId!==me.id||!s.checkOutAt||!validISO(s.checkOutAt)) return; if(!best||String(s.checkOutAt)>String(best.checkOutAt)) best=s; });
  return best;
}
function alertHTML(me){
  var pend=(S.pendingAlerts||[]).map(taskById).filter(function(x){ return x && x.assigneeId===me.id && x.status!=='done'; });
  if(!pend.length) return '';
  return '<div class="newtask" role="status"><span aria-hidden="true">🔔</span><div>New task for you: '+esc(pend[0].title)+(pend.length>1?' (+'+(pend.length-1)+' more)':'')+'</div><button type="button" data-act="ack-alerts">Got it</button></div>';
}
var ICO_END='<svg class="ai" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>';
var ICO_BREAK='<svg class="ai" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 8h1a4 4 0 0 1 0 8h-1M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z"/><path d="M6 2v2M10 2v2M14 2v2"/></svg>';
var ICO_DONE='<svg class="ai" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
function meHTML(me){
  var sess=openSessionFor(me.id); var ob=sess?openBreak(sess):null; var ct=currentTask(me);
  /* a reserved slot: messages appear here without pushing the buttons around */
  var noWrite=(S.writeBlocked||S.canWrite===false)?'<div class="flash bad" role="alert"><span>You can’t check in from here yet — ask your lead to give you “Can edit” access to this page.</span></div>':'';
  var slot='<div class="slot">'+(noWrite||flashHTML()||alertHTML(me))+'</div>';
  var pidA=' data-pid="'+esc(me.id)+'"';
  var door=leadDoorHTML();

  /* 1 — not on shift: one button */
  if(!sess){
    var os=onShiftNow(me); var ts=os.onShift?os.shift:todaysShift(me); var tail=os.onShift&&os.tail;
    var shiftLine=ts?((tail?'Your shift now: ':'Today’s shift: ')+minLabel(ts.startMin)+' – '+minLabel(ts.endMin)+((ts.endMin<=ts.startMin&&!tail)?' (next day)':'')):'No shift scheduled for you today';
    if(ts){ var dz=tzParts(S.now,viewerTz()), pz=tzParts(S.now,me.timezone||'UTC'); if(dz.minOfDay!==pz.minOfDay||dz.dow!==pz.dow) shiftLine+=' · '+tzAbbr(me.timezone||'UTC')+' time'; }
    var wt=workedTodayMs(me); var zme=tzParts(S.now,me.timezone||'UTC');
    var over=wt>=60000 && !os.onShift && (!ts || (ts.endMin>ts.startMin && zme.minOfDay>=ts.endMin));
    var last=lastClosedSession(me);
    var recent=last && last.closedBy!=='lead' && (Date.now()-new Date(last.checkOutAt).getTime())<10*60000;
    var first=(ct.task&&ct.kind!=='blocked'&&!over)?('<div class="peek">'+(ct.kind==='working'?'You’ll pick up':'First up')+': <b>'+esc(ct.task.title)+'</b></div>'):'';
    return '<div class="me">'+slot+
      '<div class="me-hello">'+(over?'Done for today':'Hi, '+esc(firstName(me)||me.name))+'</div>'+
      '<div class="me-sub">'+(over?('You worked '+esc(msLabel(wt))+' today'):esc(shiftLine))+'</div>'+
      '<button type="button" class="big '+(over?'plain':'go')+'" data-act="clock-in"'+pidA+'>'+(over?'Start another shift':'Start shift')+'</button>'+
      first+(!over&&wt>=60000?'<div class="peek">Worked '+esc(msLabel(wt))+' so far today</div>':'')+
      (recent?'<button type="button" class="linkbtn" data-act="resume-shift" data-sid="'+esc(last.id)+'">Ended by mistake? Carry on with your shift</button>':'')+
      door+'</div>';
  }

  /* 2 — on a break: one button */
  if(ob){
    return '<div class="me">'+slot+
      '<div class="me-hello">On a break</div><div class="me-sub">Away for <span class="tnum" data-live="since" data-since="'+esc(ob.start)+'">'+esc(elapsedLabel(ob.start))+'</span>'+(ct.task?' · your task is waiting for you':'')+'</div>'+
      '<button type="button" class="big go" data-act="break-end"'+pidA+'>I’m back</button>'+
      '<button type="button" class="linkbtn" data-act="clock-out"'+pidA+'>End shift instead</button>'+door+'</div>';
  }

  /* 3 — on shift */
  var status='<div><span class="pill ok"><span class="dot"></span>On shift · <span class="tnum" data-live="worked" data-sid="'+esc(sess.id)+'">'+esc(msLabel(workedMs(sess)))+'</span></span></div>';
  var brk='<button type="button" class="act" data-act="break-start"'+pidA+'>'+ICO_BREAK+'Take a break</button>';
  var end='<button type="button" class="act" data-act="clock-out"'+pidA+'>'+ICO_END+'End shift</button>';
  var askN=(canAskNotify()&&lsGet('as_notif_hide')!=='1')?'<div class="hint">Want a ping when you get a new task? <button type="button" data-act="notif-on">Turn on alerts</button> <button type="button" data-act="notif-off">No thanks</button></div>':'';

  if(!ct.task){
    return '<div class="me">'+slot+status+
      '<div class="taskcard"><div class="tt">You’re all caught up</div><div class="ds">No tasks for you right now. A new one will show up here the moment your lead assigns it.</div></div>'+
      '<div class="acts two">'+brk+end+'</div>'+askN+door+'</div>';
  }
  var t=ct.task; var url=safeUrl(t.url); var idA=' data-id="'+esc(t.id)+'"';
  var queue=queueFor(me.id).filter(function(x){return x.id!==t.id;});
  var peek=queue.length?('<div class="peek">Then: <b>'+esc(queue[0].title)+'</b>'+(queue.length>1?' · +'+(queue.length-1)+' more':'')+'</div>'):'';
  var blocked=ct.kind==='blocked'; var working=t.status==='in_progress';
  var card='<div class="taskcard"><div class="eyebrow" style="margin-bottom:8px">'+(blocked?'Stuck — your lead has been told':'Your task')+(t.priority==='high'?' · <span style="color:var(--bad-ink)">high priority</span>':'')+'</div>'+
    '<div class="tt">'+esc(t.title)+'</div>'+(t.detail?'<div class="ds">'+esc(t.detail)+'</div>':'')+
    (t.url&&!url?'<div class="ds">Where: '+esc(t.url)+'</div>':'')+
    (blocked&&t.blockedReason?'<div class="ds">You said: “'+esc(t.blockedReason)+'”</div>':'')+'</div>';
  var again=url?'<a class="big plain" href="'+esc(url)+'" target="_blank" rel="noopener">Open the task'+(blocked?'':' again')+' ↗</a>':'';
  var primary, doneTile=true;
  if(blocked){ primary='<button type="button" class="big primary" data-act="task-start"'+idA+'>It’s sorted — carry on</button>'+again; doneTile=false; }
  else if(working){ primary='<button type="button" class="big primary" data-act="task-done"'+idA+'>Done — next task</button>'+again; doneTile=false; }
  else if(url) primary='<a class="big primary" href="'+esc(url)+'" target="_blank" rel="noopener" data-act="me-open"'+idA+'>Open task ↗</a>';
  else primary='<button type="button" class="big primary" data-act="task-start"'+idA+'>Start this task</button>';
  var acts=doneTile?('<div class="acts">'+brk+'<button type="button" class="act" data-act="task-done"'+idA+'>'+ICO_DONE+'Done</button>'+end+'</div>'):('<div class="acts two">'+brk+end+'</div>');
  var stuck=blocked?'':'<button type="button" class="linkbtn" data-act="task-block"'+idA+'>Stuck on this task?</button>';
  return '<div class="me">'+slot+status+card+primary+acts+peek+stuck+askN+door+'</div>';
}
function blockSheet(t){
  var reasons=['The link doesn’t work','I don’t have access','The instructions are unclear','Something else'];
  openModal(sheetHead('What’s wrong?', esc(t.title))+
    '<div class="stack"><div class="listcard">'+reasons.map(function(r){ return '<button type="button" class="lrow" data-act="save-block" data-id="'+esc(t.id)+'" data-reason="'+esc(r)+'"><span class="pmeta">'+esc(r)+'</span><span aria-hidden="true">›</span></button>'; }).join('')+'</div>'+
    '<div class="muted" style="font-size:13px">One tap tells your lead and moves you to your next task.</div></div>');
}

/* =====================================================================
   LEAD CONSOLE
   ===================================================================== */
function pinGateHTML(){
  return '<div class="idwrap"><div class="card pad stack" style="max-width:340px;width:100%">'+
    '<div style="font-size:30px" aria-hidden="true">🔒</div><h2 style="font-size:20px">Lead console</h2>'+
    '<label class="field" style="text-align:left">Lead PIN<input id="f_pin" class="pin" type="text" inputmode="numeric" autocomplete="off" maxlength="12" data-enter="check-pin" aria-describedby="pinerr"></label>'+
    (S.pinErr?'<div id="pinerr" class="sheeterr" role="alert">Wrong PIN — try again.</div>':'<div id="pinerr" hidden></div>')+
    '<button type="button" class="btn primary block" data-act="check-pin">Unlock</button>'+
    '<button type="button" class="linkbtn" data-act="lock">← Back</button></div></div>';
}
function checkPin(){
  var f=$('#f_pin'); var pin=String(f&&f.value||'').trim(); var real=leadPin();
  if(pin===real){ grantLead(); S.pinErr=false; S.tab=null; syncUrl(); render(); }
  else { S.pinErr=true; if(f) f.value=''; S.focusAfter='f_pin'; render(); }
}
function anyShift(){ return S.shifts.some(function(s){return s.active!==false && personById(s.personId) && personById(s.personId).active!==false;}); }
function setupComplete(){ return activePeople().length>0 && anyShift() && S.tasks.length>0; }
function setupDismissed(){ return lsGet('as_setup_dismissed')==='1'; }
function showSetupTab(){ return S.tab==='setup' || (!setupComplete() && !setupDismissed()); }

function renderLead(){
  document.title=orgName()+' · Lead';
  setHeader(headerHTML(null));
  var empty=S.people.length===0;
  if(empty) S.tab='setup';
  var setup=showSetupTab();
  if(!S.tab) S.tab=setup?'setup':'now';
  if(S.tab==='setup' && !setup) S.tab='now';
  if(empty) setTabs('');
  else {
    var cov=coverage(); var probs=cov.absent+cov.late+cov.overdue+cov.blocked+cov.notask+cov.left;
    var tabs=[['now','Now',icoBoard(),probs],['tasks','Tasks',icoCheck(),0],['team','Team',icoTeam(),0],['hours','Timesheet',icoBars(),0]];
    if(setup) tabs.unshift(['setup','Setup',icoSpark(),0]);
    setTabs(tabs.map(function(x){ var badge=(x[3]>0)?'<span class="badge" aria-label="'+x[3]+' to look at">'+x[3]+'</span>':'';
      return '<button type="button" class="tab '+(S.tab===x[0]?'on':'')+'" data-tab="'+x[0]+'"'+(S.tab===x[0]?' aria-current="page"':'')+'><span class="tabic">'+x[2]+badge+'</span><span>'+esc(x[1])+'</span></button>'; }).join(''));
  }
  var html;
  if(S.tab==='setup') html=setupHTML();
  else if(S.tab==='tasks') html=tasksHTML();
  else if(S.tab==='team') html=teamHTML();
  else if(S.tab==='hours') html=historyHTML();
  else html=boardHTML();
  setView((S.writeBlocked?'<div class="sheeterr" style="margin-bottom:14px">This device can’t save changes here (view-only access).</div>':'')+html);
}

/* ----- shared one-line "add" cards (fewest fields possible) ----- */
function addPersonCardHTML(){
  return '<div class="card pad stack" style="gap:10px"><div class="eyebrow">Add a person</div>'+
    (S.paErr?'<div class="sheeterr" role="alert">'+esc(S.paErr)+'</div>':'')+
    '<div class="row"><input id="pa_name" placeholder="Name" autocomplete="off" maxlength="60" data-enter="pa-add" aria-label="Name of the person to add"><button type="button" class="btn primary" data-act="pa-add">Add</button></div>'+
    '<div class="muted" style="font-size:12px">Just a name. Their timezone is set to yours ('+esc(tzAbbr(viewerTz()))+') — change it with ⋯ if they work somewhere else.</div></div>';
}
function whoChipsHTML(sel, act){
  var ppl=sortedPeople();
  return '<div class="chips" role="group" aria-label="Who is it for"><button type="button" class="pchip noav'+(!sel?' on':'')+'" data-act="'+act+'" data-pid="" aria-pressed="'+(!sel?'true':'false')+'">Nobody yet</button>'+
    ppl.map(function(p){ var on=sel===p.id; return '<button type="button" class="pchip'+(on?' on':'')+'" data-act="'+act+'" data-pid="'+esc(p.id)+'" aria-pressed="'+(on?'true':'false')+'">'+avatarHTML(p)+'<span>'+esc(firstName(p)||p.name)+'</span></button>'; }).join('')+'</div>';
}
function addTaskCardHTML(){
  if(S.qaWho && !(personById(S.qaWho)&&personById(S.qaWho).active!==false)) S.qaWho='';
  return '<div class="card pad stack" style="gap:10px"><div class="eyebrow">New task</div>'+
    (S.qaErr?'<div class="sheeterr" role="alert">'+esc(S.qaErr)+'</div>':'')+
    '<input id="qa_title" placeholder="What needs doing?" autocomplete="off" maxlength="200" data-enter="qa-add" aria-label="What needs doing">'+
    '<input id="qa_url" placeholder="Link to the work (optional)" autocomplete="off" inputmode="url" data-enter="qa-add" aria-label="Link to the work, optional">'+
    '<div><div class="muted" style="font-size:12px;margin-bottom:6px">Who’s it for?</div>'+whoChipsHTML(S.qaWho,'qa-who')+'</div>'+
    '<div><button type="button" class="btn primary" data-act="qa-add">Add task</button></div></div>';
}
var BAD_LINK='That doesn’t look like a web link. Paste the full address, e.g. https://example.com/page';
/* a pasted link inside the "what" box moves to the link; a link on its own becomes its own title */
function splitUrl(title, url){
  title=String(title||'').trim(); url=String(url||'').trim();
  if(!url){ var m=/(https?:\/\/\S+)/i.exec(title); if(m){ url=m[1]; title=title.replace(m[1],'').replace(/\s{2,}/g,' ').replace(/[\s\-–—:·|]+$/,'').trim(); } }
  var safe=safeUrl(url);
  if(!title && safe){ title=safe.replace(/^https?:\/\//i,'').replace(/[?#].*$/,'').replace(/\/$/,''); if(title.length>80) title=title.slice(0,78)+'…'; }
  return {title:title, url:safe, rawUrl:url};
}
function createTask(title, url, pid, extra){
  var id=uid();
  var o=stamp(Object.assign({ title:title, detail:null, url:url||null, assigneeId:pid||null, priority:'normal', status:'todo', rank:Date.now(), createdAt:nowISO(), createdBy:isLead()?'lead':(S.meId||null) }, extra||{}));
  if(pid){ o.assignedAt=nowISO(); o.assignedBy=isLead()?'lead':(S.meId||null); }
  return write('tasks/'+id, o).then(function(ok){ if(ok){ var p=pid?personById(pid):null; leadToast('Task added'+(p?' for '+firstName(p)+' — they’ll be alerted':' · not assigned yet'), {undoLabel:'Undo add', undo:function(){ del('tasks/'+id); }}); } return ok; });
}
function quickAddTask(){
  var ti=$('#qa_title'), ui=$('#qa_url'); if(!ti) return;
  var r=splitUrl(ti.value, ui?ui.value:'');
  if(r.rawUrl && !r.url){ S.qaErr=BAD_LINK; S.focusAfter='qa_url'; render(); return; }
  if(!r.title){ S.qaErr='Type what needs doing first.'; S.focusAfter='qa_title'; render(); return; }
  var t0=ti.value, u0=ui?ui.value:'';
  S.qaErr=''; ti.value=''; if(ui) ui.value=''; S.focusAfter='qa_title';
  createTask(r.title, r.url, S.qaWho||null).then(function(ok){ if(!ok){ var f=$('#qa_title'); if(f&&!f.value) f.value=t0; var u=$('#qa_url'); if(u&&!u.value) u.value=u0; } });
  render();
}
function nameTaken(name, exceptId){ var n=String(name||'').trim().toLowerCase(); return activePeople().some(function(p){ return p.id!==exceptId && String(p.name||'').trim().toLowerCase()===n; }); }
function quickAddPerson(){
  var ni=$('#pa_name'); if(!ni) return;
  var name=String(ni.value||'').trim().replace(/\s+/g,' ');
  if(!name){ S.paErr='Type a name first.'; S.focusAfter='pa_name'; render(); return; }
  if(nameTaken(name)){ S.paErr='There’s already someone called “'+name+'”. Add a last initial to tell them apart.'; S.focusAfter='pa_name'; render(); return; }
  S.paErr=''; ni.value=''; S.focusAfter='pa_name';
  var id=uid();
  write('people/'+id, stamp({ name:name, role:'annotator', timezone:viewerTz(), color:pickColor(), email:null, active:true, createdAt:nowISO() }))
    .then(function(ok){
      if(!ok){ var f=$('#pa_name'); if(f&&!f.value) f.value=name; return; }
      leadToast(name+' added', {undoLabel:'Undo add', undo:function(){
        S.shifts.filter(function(s){return s.personId===id;}).forEach(function(s){ del('shifts/'+s.id); });
        S.tasks.filter(function(t){return t.assigneeId===id;}).forEach(function(t){ write('tasks/'+t.id, stamp({assigneeId:null}), true); });
        del('people/'+id); }});
    });
  render();
}

/* ----- setup guide ----- */
function hoursSummary(pid){
  var sh=shiftsFor(pid).filter(function(s){ return typeof s.startMin==='number' && typeof s.endMin==='number'; }); if(!sh.length) return null;
  var by={}; sh.forEach(function(s){ by[s.dayOfWeek]=s; });
  var days=WEEK.filter(function(d){ return by[d]; }); if(!days.length) return null;
  var first=by[days[0]]; var same=days.every(function(d){ return by[d].startMin===first.startMin && by[d].endMin===first.endMin; });
  var label;
  if(days.join(',')==='1,2,3,4,5') label='Mon–Fri';
  else if(days.length===7) label='Every day';
  else label=days.map(function(d){return DOW[d];}).join(', ');
  return label+(same?' · '+minLabel(first.startMin)+'–'+minLabel(first.endMin):' · different times');
}
function fmtH(h){ return (Math.round(h*10)%10)?h.toFixed(1):h.toFixed(0); }
function weekHours(pid){ var wh=0; shiftsFor(pid).forEach(function(s){ if(typeof s.startMin!=='number'||typeof s.endMin!=='number') return; wh+=((s.endMin<=s.startMin?s.endMin+1440:s.endMin)-s.startMin)/60; }); return wh; }
function hoursRowHTML(p){
  var hs=hoursSummary(p.id);
  return '<div class="lrow">'+avatarHTML(p)+'<div class="pmeta"><div class="ttl">'+esc(p.name)+'</div><div class="psub">'+(hs?'<span class="pill ok"><span class="dot"></span>'+esc(hs)+'</span>':'<span>No shift times yet</span>')+'</div></div>'+
    '<div class="pacts">'+(hs?'':'<button type="button" class="btn primary sm" data-act="preset-hours" data-pid="'+esc(p.id)+'">Mon–Fri 9–5</button>')+
    '<button type="button" class="btn sm" data-act="hours" data-pid="'+esc(p.id)+'">'+(hs?'Change':'Other times…')+'</button></div></div>';
}
function shareCardHTML(){
  var pin=leadPin();
  var pinLine='<div class="muted" style="font-size:12px">Lead PIN: <b style="color:var(--ink)">'+(pin?esc(pin):'none')+'</b>'+(pinChosen()?'':' (the starting PIN — you can change it in ⚙ Settings)')+'</div>';
  if(!STANDALONE) return '<div class="muted" style="font-size:13px">Share this page from the Share menu and give your annotators <b>Can edit</b> access so they can check in. To get back to this lead console later, tap the logo (top-left) 5 times.</div>'+pinLine;
  return '<label class="field">Link for annotators<div class="linkbox"><input readonly id="ln_me" value="'+esc(linkFor('me'))+'" aria-label="Link for annotators"><button type="button" class="btn sm" data-act="copy-link" data-kind="me">Copy</button></div></label>'+
    '<label class="field">Your lead link — keep this one to yourself<div class="linkbox"><input readonly id="ln_lead" value="'+esc(linkFor('lead'))+'" aria-label="Lead link"><button type="button" class="btn sm" data-act="copy-link" data-kind="lead">Copy</button></div></label>'+pinLine;
}
function setupHTML(){
  var ppl=sortedPeople();
  var s1=ppl.length>0, s2=s1&&ppl.every(function(p){ return shiftsFor(p.id).length>0; }), s3=S.tasks.length>0;
  var doneN=[s1,s2,s3].filter(Boolean).length; var pct=Math.round(doneN/3*100); var allset=s1&&s2&&s3;
  function head(n, done, title){ return '<div class="row"><span class="stepnum'+(done?' done':'')+'">'+(done?'✓':n)+'</span><div style="font-weight:700;font-size:16px">'+title+'</div></div>'; }
  var c1='<div class="stack" style="gap:10px">'+head(1,s1,'Add your team')+
    (ppl.length?'<div class="chips">'+ppl.map(function(p){return '<span class="tag">'+avatarHTML(p)+esc(p.name)+'</span>';}).join('')+'</div>':'')+
    addPersonCardHTML()+'</div>';
  var noHours=ppl.filter(function(p){ return !shiftsFor(p.id).length; });
  var c2='<div class="stack" style="gap:10px">'+head(2,s2,'Set their shift times')+
    (s1?('<div class="listcard">'+ppl.map(hoursRowHTML).join('')+'</div>'+
      (noHours.length>1?'<div><button type="button" class="btn sm" data-act="preset-all">Give everyone without times Mon–Fri 9–5</button></div>':''))
      :'<div class="muted" style="font-size:13px">Add at least one person first.</div>')+'</div>';
  var c3='<div class="stack" style="gap:10px">'+head(3,s3,'Create the first task')+
    (s1?((S.tasks.length?'<div class="muted" style="font-size:13px">'+S.tasks.length+' task'+(S.tasks.length>1?'s':'')+' so far.</div>':'')+addTaskCardHTML())
      :'<div class="muted" style="font-size:13px">Add at least one person first.</div>')+'</div>';
  var c4='<div class="card pad stack">'+head(4,false,'Share the link')+shareCardHTML()+
    '<div class="muted" style="font-size:12px">Annotators only ever see their own next task. Everything on this side stays behind the lead PIN.</div></div>';
  var footer=!s1?'':(allset?'<button type="button" class="btn primary block" data-act="finish-setup">All set — go to the live board →</button>'
    :'<div style="text-align:center"><button type="button" class="linkbtn" data-act="finish-setup">Skip the guide for now</button></div>');
  return '<div class="stack" style="gap:22px">'+
    '<div class="stack" style="gap:6px"><h2 style="font-size:22px">Set up your board</h2>'+
      '<div class="muted" style="font-size:13px">'+doneN+' of 3 done</div>'+
      '<div class="covbar" role="img" aria-label="'+doneN+' of 3 steps done"><i style="width:'+Math.max(pct,4)+'%;background:var(--brand)"></i></div></div>'+
    c1+c2+c3+c4+footer+'</div>';
}

/* ----- Now (live board) ----- */
function chip(n,cls,label){ if(!n) return ''; return '<span class="pill '+cls+'"><span class="dot"></span>'+n+' '+esc(label)+'</span>'; }
function statusChip(s){ var m={todo:['muted','To do'],in_progress:['brand','In progress'],blocked:['warn','Stuck'],done:['ok','Done']}; var x=m[s]||m.todo; return '<span class="pill '+x[0]+'"><span class="dot"></span>'+x[1]+'</span>'; }
function prioTag(p){ if(p==='high') return ' <span class="tag" style="color:var(--bad-ink)">High</span>'; if(p==='low') return ' <span class="tag">Low</span>'; return ''; }
function boardHTML(){
  var cov=coverage(); var vz=viewerTz();
  var all=activePeople();
  if(!all.length) return bigNote('👋','No one on the team right now','Add people in the Team tab.');
  var ppl=all.slice();
  if(S.boardFilterProblems) ppl=ppl.filter(function(p){ return exceptionRank(p)<=4; });
  ppl.sort(function(a,b){ return exceptionRank(a)-exceptionRank(b) || String(a.name||'').localeCompare(String(b.name||'')); });
  var inNow=cov.sched-cov.gap; var pct=cov.sched?Math.min(100,Math.round(inNow/cov.sched*100)):0;
  var chips=chip(cov.absent,'bad','absent')+chip(cov.late,'warn','late')+chip(cov.left,'warn','clocked out early')+chip(cov.overdue,'warn','forgot to clock out')+
      chip(cov.blocked,'warn','stuck')+chip(cov.notask,'warn','with no task')+chip(cov.onbreak,'info','on break')+chip(cov.unsched,'info','in outside their shift');
  var strip='<div class="card pad stack">'+
    '<div class="between"><div class="eyebrow">Right now</div><span class="muted tnum" style="font-size:12px" data-live="asof">'+esc(fmtClock(S.now,vz))+' your time</span></div>'+
    '<div class="cover"><div class="cell"><div class="num">'+cov.sched+'</div><div class="lab">Scheduled now</div></div>'+
      '<div class="cell"><div class="num" style="color:var(--ok-ink)">'+inNow+'</div><div class="lab">Clocked in</div></div>'+
      '<div class="cell"><div class="num" style="color:'+(cov.absent?'var(--bad-ink)':'var(--ink-3)')+'">'+cov.gap+'</div><div class="lab">Not clocked in</div></div></div>'+
    (cov.sched?'<div class="covbar" role="img" aria-label="'+inNow+' of '+cov.sched+' scheduled people are in"><i style="width:'+pct+'%;background:var(--ok-ink)"></i></div><div class="muted" style="font-size:12px;margin-top:-8px">'+inNow+' of '+cov.sched+' scheduled '+(cov.sched===1?'person is':'people are')+' in</div>':'<div class="muted" style="font-size:12px">Nobody is scheduled at the moment.</div>')+
    (chips?'<div class="chips">'+chips+'</div>':'')+
  '</div>';
  var filter='<div class="between" style="margin:2px"><div class="sectitle" style="margin:0">Team ('+ppl.length+')</div>'+
    '<button type="button" class="iconbtn '+(S.boardFilterProblems?'on':'')+'" data-act="toggle-problems" aria-pressed="'+(S.boardFilterProblems?'true':'false')+'">'+(S.boardFilterProblems?'Showing problems only':'Problems only')+'</button></div>';
  var rows=ppl.map(boardRow).join('');
  if(!rows) rows='<div class="empty"><div class="ic">👍</div><div>No problems right now.</div></div>';
  return '<div class="stack">'+strip+filter+'<div class="listcard">'+rows+'</div></div>';
}
function boardRow(p){
  var st=statusOf(p); var sess=openSessionFor(p.id); var os=onShiftNow(p); var ct=currentTask(p);
  var exc=exceptionRank(p)<=4;
  var sub=[];
  sub.push('<span class="tnum">'+esc(fmtClock(S.now,p.timezone||'UTC'))+'</span> '+esc(tzAbbr(p.timezone)));
  if(os.onShift) sub.push('on until '+minLabel(os.endMin));
  if(sess) sub.push('in for <span class="tnum" data-live="since" data-since="'+esc(sess.checkInAt)+'">'+esc(elapsedLabel(sess.checkInAt))+'</span>');
  var ob=sess&&openBreak(sess); if(ob) sub.push('break <span class="tnum" data-live="since" data-since="'+esc(ob.start)+'">'+esc(elapsedLabel(ob.start))+'</span>');
  var stuck=stuckTaskOf(p);
  var taskLine;
  if(ct.kind==='working') taskLine='<span class="pill brand"><span class="dot"></span>Working on</span> <span>'+esc(ct.task.title)+'</span>';
  else if(ct.kind==='next') taskLine='<span class="muted">Next:</span> <span>'+esc(ct.task.title)+'</span>';
  else if(sess&&!ob) taskLine='<span class="pill warn"><span class="dot"></span>No task</span>';
  else taskLine='<span class="muted">No tasks queued</span>';
  if(stuck) taskLine+=' <span class="pill warn"><span class="dot"></span><span>Stuck: '+esc(stuck.title)+(stuck.blockedReason?' — '+esc(stuck.blockedReason):'')+'</span></span>';
  var acts='';
  if(st.key==='overdue') acts+='<button type="button" class="btn danger sm" data-act="fix-clock" data-sid="'+esc(sess.id)+'">Close shift</button>';
  if(stuck) acts+='<button type="button" class="btn sm" data-act="task-unstick" data-id="'+esc(stuck.id)+'">Sorted — send back</button>';
  acts+='<button type="button" class="btn sm" data-act="give" data-pid="'+esc(p.id)+'">+ Task</button>';
  if(!sess) acts+='<button type="button" class="btn sm" data-act="clock-in" data-pid="'+esc(p.id)+'">Clock in</button>';
  else if(st.key!=='overdue') acts+='<button type="button" class="btn sm" data-act="clock-out" data-pid="'+esc(p.id)+'">Clock out</button>';
  return '<div class="prow '+(exc?'exc':'')+'">'+
    '<span class="lstripe" style="background:'+st.color+'"></span>'+avatarHTML(p)+
    '<div class="pmeta"><div class="pname"><span>'+esc(p.name)+'</span> <span class="pill '+st.cls+'"><span class="dot"></span>'+esc(st.label)+'</span>'+(isLateClockedIn(p)?' <span class="pill warn"><span class="dot"></span>Late</span>':'')+'</div>'+
      '<div class="psub">'+sub.join(' · ')+'</div><div class="ptask">'+taskLine+'</div></div>'+
    '<div class="pacts">'+acts+'</div></div>';
}
function giveSheet(pid){
  var p=personById(pid); if(!p) return;
  var pool=S.tasks.filter(function(t){return !hasAssignee(t) && t.status!=='done';});
  var rows=pool.map(function(t){ return '<button type="button" class="lrow" data-act="do-assign" data-id="'+esc(t.id)+'" data-pid="'+esc(pid)+'"><span class="pmeta ttl">'+esc(t.title)+'</span><span class="tag">Give →</span></button>'; }).join('');
  openModal(sheetHead('A task for '+esc(firstName(p)), 'They’re alerted the moment you add it.')+
    '<div class="stack"><input id="m_title" placeholder="What needs doing?" autocomplete="off" maxlength="200" data-enter="give-add" data-pid="'+esc(pid)+'" aria-label="What needs doing">'+
    '<input id="m_url" placeholder="Link to the work (optional)" autocomplete="off" inputmode="url" data-enter="give-add" data-pid="'+esc(pid)+'" aria-label="Link to the work, optional">'+
    '<button type="button" class="btn primary block" data-act="give-add" data-pid="'+esc(pid)+'">Add task for '+esc(firstName(p))+'</button>'+
    (rows?'<div class="eyebrow">Or give them a waiting task</div><div class="listcard">'+rows+'</div>':'')+'</div>');
  focusSoon('#m_title');
}
function giveAdd(pid){
  var r=splitUrl($('#m_title')&&$('#m_title').value, $('#m_url')&&$('#m_url').value);
  if(r.rawUrl && !r.url){ sheetError(BAD_LINK,'#m_url'); return; }
  if(!r.title){ sheetError('Type what needs doing first.','#m_title'); return; }
  closeModal(); createTask(r.title, r.url, pid);
}

/* ----- Tasks ----- */
function tasksHTML(){
  var f=S.taskFilter;
  var open=S.tasks.filter(function(t){return t.status!=='done';});
  var counts={all:open.length, unassigned:open.filter(function(t){return !hasAssignee(t);}).length, blocked:open.filter(function(t){return t.status==='blocked';}).length};
  var filters=[['all','Open'+(counts.all?' '+counts.all:'')],['unassigned','Unassigned'+(counts.unassigned?' '+counts.unassigned:'')],['blocked','Stuck'+(counts.blocked?' '+counts.blocked:'')],['done','Done']];
  var seg='<div class="seg" role="group" aria-label="Filter tasks">'+filters.map(function(x){return '<button type="button" class="'+(f===x[0]?'on':'')+'" data-tf="'+x[0]+'" aria-pressed="'+(f===x[0]?'true':'false')+'">'+esc(x[1])+'</button>';}).join('')+'</div>';
  var list=S.tasks.filter(function(t){
    if(f==='unassigned') return !hasAssignee(t) && t.status!=='done';
    if(f==='blocked') return t.status==='blocked';
    if(f==='done') return t.status==='done';
    return t.status!=='done';
  });
  var order={blocked:0,in_progress:1,todo:2,done:3};
  if(f==='done') list.sort(function(a,b){ return String(b.completedAt||'').localeCompare(String(a.completedAt||'')); });
  else list.sort(function(a,b){ var oa=order[a.status]; if(oa==null) oa=2; var ob=order[b.status]; if(ob==null) ob=2; return (oa-ob)||(prioRank(a)-prioRank(b))||((a.rank||0)-(b.rank||0)); });
  if(f==='done') list=list.slice(0,100);
  var rows=list.map(function(t){ var p=hasAssignee(t)?personById(t.assigneeId):null; var gone=(!p&&t.assigneeId)?personById(t.assigneeId):null; var url=safeUrl(t.url);
    var who=p?('<button type="button" class="tag" data-act="reassign" data-id="'+esc(t.id)+'" aria-label="Assigned to '+esc(p.name)+'. Change">'+avatarHTML(p)+'<span>'+esc(firstName(p))+' ▾</span></button>')
      :('<button type="button" class="tag" data-act="reassign" data-id="'+esc(t.id)+'" style="color:var(--warn-ink);border-color:var(--warn)">'+(gone?esc(firstName(gone))+' was removed — reassign':'+ Assign')+'</button>');
    var quick=t.status==='blocked'?'<button type="button" class="btn sm" data-act="task-unstick" data-id="'+esc(t.id)+'">Sorted — send back</button>'
      :(t.status==='done'?'<button type="button" class="btn sm" data-act="task-reopen" data-id="'+esc(t.id)+'">Reopen</button>':'');
    return '<div class="lrow"><div class="pmeta"><div class="ttl">'+esc(t.title)+prioTag(t.priority)+'</div>'+
      '<div class="psub">'+statusChip(t.status)+(url?'<a href="'+esc(url)+'" target="_blank" rel="noopener">link ↗</a>':(t.url?'<span>'+esc(t.url)+'</span>':'<span>no link</span>'))+(t.status==='blocked'&&t.blockedReason?'<span>“'+esc(t.blockedReason)+'”</span>':'')+'</div></div>'+
      '<div class="pacts">'+quick+who+'<button type="button" class="btn ghost sm" data-act="edit-task" data-id="'+esc(t.id)+'" aria-label="Edit task: '+esc(t.title)+'">⋯</button></div></div>';
  }).join('');
  if(!rows) rows='<div class="empty"><div class="ic">🗂️</div><div>'+(f==='all'?'No open tasks. Add one above.':'Nothing here.')+'</div></div>';
  return '<div class="stack">'+addTaskCardHTML()+seg+'<div class="listcard">'+rows+'</div></div>';
}
function reassignSheet(t){
  var cur=hasAssignee(t)?t.assigneeId:null;
  var rows=sortedPeople().map(function(p){ var sess=openSessionFor(p.id); var load=tasksFor(p.id).filter(function(x){return x.status==='in_progress'||x.status==='todo';}).length;
    return '<button type="button" class="lrow" data-act="do-assign" data-id="'+esc(t.id)+'" data-pid="'+esc(p.id)+'">'+avatarHTML(p)+'<span class="pmeta"><span class="ttl" style="display:block">'+esc(p.name)+'</span><span class="psub">'+(sess?'<span class="pill ok"><span class="dot"></span>clocked in</span>':'<span>not clocked in</span>')+'<span>'+load+' open task'+(load!==1?'s':'')+'</span></span></span>'+
      (cur===p.id?'<span class="tag">has it now</span>':'')+'</button>';
  }).join('');
  openModal(sheetHead('Who should do this?', esc(t.title))+
    '<div class="stack">'+(rows?'<div class="listcard">'+rows+'</div>':'<div class="muted">No one on the team yet.</div>')+
    (cur?'<button type="button" class="btn block" data-act="do-assign" data-id="'+esc(t.id)+'" data-pid="">Take it back (unassigned)</button>':'')+'</div>');
}
function taskSheet(t){
  var cur=hasAssignee(t)?t.assigneeId:'';
  var people='<option value="">Nobody yet</option>'+sortedPeople().map(function(p){ return '<option value="'+esc(p.id)+'" '+(cur===p.id?'selected':'')+'>'+esc(p.name)+'</option>';}).join('');
  var st=t.status||'todo';
  openModal(sheetHead('Edit task')+
    '<div class="stack"><label class="field">What needs doing<input id="f_title" value="'+esc(t.title||'')+'" maxlength="200" autocomplete="off"></label>'+
    '<label class="field">Link to the work <span class="muted" style="font-weight:400">(optional)</span><input id="f_url" value="'+esc(t.url||'')+'" inputmode="url" autocomplete="off" placeholder="https://…"></label>'+
    '<label class="field">Extra instructions <span class="muted" style="font-weight:400">(optional)</span><textarea id="f_detail">'+esc(t.detail||'')+'</textarea></label>'+
    '<div class="grid2"><label class="field">For<select id="f_assignee" data-orig="'+esc(cur)+'">'+people+'</select></label>'+
    '<label class="field">Status<select id="f_status" data-orig="'+esc(st)+'">'+[['todo','To do'],['in_progress','In progress'],['blocked','Stuck'],['done','Done']].map(function(x){return '<option value="'+x[0]+'" '+(st===x[0]?'selected':'')+'>'+x[1]+'</option>';}).join('')+'</select></label></div>'+
    '<label class="field">Priority<select id="f_prio">'+['low','normal','high'].map(function(x){return '<option value="'+x+'" '+((t.priority||'normal')===x?'selected':'')+'>'+cap(x)+'</option>';}).join('')+'</select></label>'+
    '<div class="between" style="margin-top:4px"><button type="button" class="btn danger sm" data-act="del-task" data-id="'+esc(t.id)+'">Delete</button>'+
      '<div class="row" style="gap:8px"><button type="button" class="btn" data-act="close">Cancel</button><button type="button" class="btn primary" data-act="save-task" data-id="'+esc(t.id)+'">Save</button></div></div></div>');
}
/* only what the lead actually changed in the sheet is written — an annotator's progress made meanwhile is kept */
function saveTask(id){
  var prev=taskById(id); if(!prev){ closeModal(); leadToast('That task no longer exists',{bad:true}); return; }
  var title=String($('#f_title').value||'').trim(); if(!title){ sheetError('Please say what needs doing.','#f_title'); return; }
  var rawUrl=String($('#f_url').value||'').trim(); var url=safeUrl(rawUrl);
  var keepOld=!!rawUrl && !url && rawUrl===String(prev.url||'').trim(); // an older free-text link the lead did not touch
  if(rawUrl && !url && !keepOld){ sheetError(BAD_LINK,'#f_url'); return; }
  var aEl=$('#f_assignee'), sEl=$('#f_status');
  var aNew=aEl.value||null, aOrig=aEl.getAttribute('data-orig')||null;
  var sNew=sEl.value||'todo', sOrig=sEl.getAttribute('data-orig')||'todo';
  var cur=prev.status||'todo';
  var o=stamp({ title:title, detail:String($('#f_detail').value||'').trim()||null, url:url||null, priority:$('#f_prio').value||'normal' });
  if(keepOld) o.url=prev.url;
  if(aNew!==aOrig){ o.assigneeId=aNew;
    if(aNew){ o.assignedAt=nowISO(); o.assignedBy='lead'; if(sNew===sOrig && (cur==='blocked'||cur==='in_progress')){ o.status='todo'; o.blockedReason=null; } } }
  if(sNew!==sOrig && sNew!==cur){
    o.status=sNew;
    if(sNew==='in_progress') o.startedAt=prev.startedAt||nowISO();
    if(sNew==='done') o.completedAt=nowISO();
    if(sNew!=='blocked') o.blockedReason=null;
  }
  closeModal();
  write('tasks/'+id, o, true).then(function(ok){ if(ok) leadToast('Task saved'); });
}

/* ----- Team (people + shift times in one place) ----- */
function teamHTML(){
  var removed=S.people.filter(function(p){return p.active===false;});
  if(!removed.length) S.expand.showRemoved=false;
  var showRemoved=!!S.expand.showRemoved;
  var ppl=S.people.slice().filter(function(p){return showRemoved?true:p.active!==false;}).sort(function(a,b){return String(a.name||'').localeCompare(String(b.name||''));});
  var rows=ppl.map(function(p){ var hs=hoursSummary(p.id); var off=p.active===false;
    var acts=off?'<button type="button" class="btn sm" data-act="reactivate" data-id="'+esc(p.id)+'">Bring back</button>'
      :((hs?'':'<button type="button" class="btn primary sm" data-act="preset-hours" data-pid="'+esc(p.id)+'">Mon–Fri 9–5</button>')+
        '<button type="button" class="btn sm" data-act="hours" data-pid="'+esc(p.id)+'">'+(hs?'Shift times':'Other times…')+'</button>'+
        (STANDALONE?'<button type="button" class="btn sm" data-act="copy-link" data-kind="me" data-id="'+esc(p.id)+'" title="Copy '+esc(firstName(p))+'’s personal link" aria-label="Copy personal link for '+esc(p.name)+'">🔗 Link</button>':'')+
        '<button type="button" class="btn ghost sm" data-act="edit-person" data-id="'+esc(p.id)+'" aria-label="Edit '+esc(p.name)+'">⋯</button>');
    return '<div class="lrow">'+avatarHTML(p)+'<div class="pmeta"><div class="ttl">'+esc(p.name)+(off?' <span class="tag">removed</span>':'')+'</div>'+
      '<div class="psub">'+(hs?'<span class="pill ok"><span class="dot"></span>'+esc(hs)+'</span>':'<span>No shift times yet</span>')+'<span>'+esc(tzAbbr(p.timezone))+'</span>'+(hs?'<span>'+fmtH(weekHours(p.id))+' h/week</span>':'')+'</div></div>'+
      '<div class="pacts">'+acts+'</div></div>';
  }).join('');
  if(!rows) rows='<div class="empty"><div>No one yet — add your first person above.</div></div>';
  return '<div class="stack">'+addPersonCardHTML()+'<div class="listcard">'+rows+'</div>'+
    (STANDALONE&&activePeople().length?'<div class="muted" style="font-size:12px">🔗 Link copies that person’s own link — it opens straight to their task, with no name to pick.</div>':'')+
    (removed.length?'<label class="row" style="font-size:13px;gap:8px;cursor:pointer"><input type="checkbox" id="ck_removed" '+(showRemoved?'checked':'')+' data-act="toggle-removed"> Show removed people ('+removed.length+')</label>':'')+'</div>';
}
function personSheet(p){
  openModal(sheetHead('Edit '+esc(firstName(p)))+
    '<div class="stack"><label class="field">Name<input id="f_name" value="'+esc(p.name||'')+'" autocomplete="off" maxlength="60"></label>'+
    '<label class="field">Timezone <span class="muted" style="font-weight:400">— their shift times are in this zone</span>'+
      '<input id="f_tz" list="tzlist" value="'+esc(p.timezone||'')+'" placeholder="Area/City" autocomplete="off"><datalist id="tzlist">'+tzOptions()+'</datalist></label>'+
    '<label class="field">Colour<input id="f_color" type="color" value="'+esc(safeColor(p.color))+'" style="padding:4px;height:42px"></label>'+
    '<div class="between" style="margin-top:6px"><button type="button" class="btn danger sm" data-act="deactivate" data-id="'+esc(p.id)+'">Remove from team</button>'+
      '<div class="row" style="gap:8px"><button type="button" class="btn" data-act="close">Cancel</button><button type="button" class="btn primary" data-act="save-person" data-id="'+esc(p.id)+'">Save</button></div></div></div>');
}
function savePerson(id){
  var name=String($('#f_name').value||'').trim().replace(/\s+/g,' '); if(!name){ sheetError('Please enter a name.','#f_name'); return; }
  if(nameTaken(name,id)){ sheetError('There’s already someone called “'+name+'”. Add a last initial to tell them apart.','#f_name'); return; }
  var tz=String($('#f_tz').value||'').trim()||viewerTz();
  if(!validTz(tz)){ sheetError('Pick a timezone from the list, like Europe/London.','#f_tz'); return; }
  var color=safeColor(($('#f_color')||{}).value); // read before the sheet closes
  closeModal();
  write('people/'+id, stamp({ name:name, timezone:tz, color:color }), true).then(function(ok){ if(ok) leadToast('Saved'); });
}
function setActive(id, on){
  var p=personById(id); if(!p) return;
  if(on && nameTaken(p.name,id)){ leadToast('There’s already an active “'+p.name+'” — rename one of them first',{bad:true}); return; }
  closeModal();
  var sess=!on?openSessionFor(id):null; var c=sess?closePatch(sess,'lead'):null;
  if(sess) write('sessions/'+sess.id, c.patch, true); // nobody stays clocked in after being removed
  write('people/'+id, stamp({active:!!on}), true).then(function(ok){ if(ok) leadToast(on?(firstName(p)+' is back on the team'):(firstName(p)+' removed — their timesheet history is kept'), {undoLabel:on?'Undo':'Undo remove', undo:function(){ write('people/'+id, stamp({active:!on}), true); if(sess) write('sessions/'+sess.id, reopenPatch(c), true); }}); });
}

/* ----- weekly shift-times sheet: one-tap days, same times every day by default ----- */
function minToTime(min){ min=((min%1440)+1440)%1440; var h=Math.floor(min/60),m=min%60; return (h<10?'0':'')+h+':'+(m<10?'0':'')+m; }
function timeToMin(v){ var m=/^(\d{1,2}):(\d{2})/.exec(v||''); if(!m) return null; var h=+m[1], mi=+m[2]; if(h>23||mi>59) return null; return h*60+mi; }
function hoursSheet(pid){
  var p=personById(pid); if(!p) return;
  var ex=shiftsFor(pid).filter(function(s){ return typeof s.startMin==='number' && typeof s.endMin==='number'; }); var times={}, days={}; var uniform=true;
  ex.forEach(function(s){ times[s.dayOfWeek]={s:s.startMin,e:s.endMin}; days[s.dayOfWeek]=true; });
  var first=ex[0];
  ex.forEach(function(s){ if(s.startMin!==first.startMin||s.endMin!==first.endMin) uniform=false; });
  if(!ex.length){ [1,2,3,4,5].forEach(function(d){ days[d]=true; }); }
  S.hs={pid:pid, days:days, times:times, perDay:!uniform, start:first?first.startMin:540, end:first?first.endMin:1020};
  drawHoursSheet();
}
function drawHoursSheet(){
  var h=S.hs; if(!h) return; var p=personById(h.pid); if(!p){ closeModal(); return; }
  var body;
  if(!h.perDay){
    body='<div class="grid2"><label class="field">Starts<input id="h_start" type="time" value="'+minToTime(h.start==null?540:h.start)+'"></label>'+
      '<label class="field">Ends<input id="h_end" type="time" value="'+minToTime(h.end==null?1020:h.end)+'"></label></div>'+
      '<div><div class="eyebrow" style="margin-bottom:6px">On these days</div><div class="dayrow7" role="group" aria-label="Working days">'+WEEK.map(function(d){ var on=!!h.days[d]; return '<button type="button" class="daychip'+(on?' on':'')+'" data-act="hs-day" data-day="'+d+'" aria-pressed="'+(on?'true':'false')+'">'+DOW[d]+'</button>'; }).join('')+'</div></div>'+
      '<button type="button" class="linkbtn" data-act="hs-mode">Different times on different days?</button>';
  } else {
    body='<div class="stack" style="gap:8px">'+WEEK.map(function(d){ var on=!!h.days[d]; var t=h.times[d]||{s:h.start,e:h.end};
      return '<div class="hsrow'+(on?'':' off')+'"><button type="button" class="daychip'+(on?' on':'')+'" data-act="hs-day" data-day="'+d+'" aria-pressed="'+(on?'true':'false')+'">'+DOW[d]+'</button>'+
        '<input type="time" id="h_s_'+d+'" value="'+minToTime(t.s==null?540:t.s)+'" aria-label="'+DOWFULL[d]+' start"><span class="muted" aria-hidden="true">–</span>'+
        '<input type="time" id="h_e_'+d+'" value="'+minToTime(t.e==null?1020:t.e)+'" aria-label="'+DOWFULL[d]+' end"></div>'; }).join('')+'</div>'+
      '<button type="button" class="linkbtn" data-act="hs-mode">Same times every day</button>';
  }
  openModal(sheetHead('Shift times · '+esc(firstName(p)), 'In '+esc(firstName(p))+'’s own time ('+esc(tzAbbr(p.timezone))+'). Tap a day to turn it on or off.')+
    '<div class="stack">'+body+
    '<div class="muted" style="font-size:12px">If the end is earlier than the start, the shift runs overnight into the next day.</div>'+
    '<div class="row" style="justify-content:flex-end;gap:8px"><button type="button" class="btn" data-act="close">Cancel</button><button type="button" class="btn primary" data-act="save-hours">Save</button></div></div>');
}
function setHoursDay(d, on){
  var h=S.hs; if(!h) return; h.days[d]=!!on;
  var c=document.querySelector('#modalRoot .daychip[data-day="'+d+'"]'); if(c){ c.classList.toggle('on',!!on); c.setAttribute('aria-pressed',on?'true':'false'); var row=c.closest('.hsrow'); if(row) row.classList.toggle('off',!on); }
}
function readHoursInputs(){
  var h=S.hs; if(!h) return;
  if(!h.perDay){ var a=$('#h_start'), b=$('#h_end'); if(a) h.start=timeToMin(a.value); if(b) h.end=timeToMin(b.value); }
  else WEEK.forEach(function(d){ var a=$('#h_s_'+d), b=$('#h_e_'+d); if(a&&b) h.times[d]={s:timeToMin(a.value), e:timeToMin(b.value)}; });
}
function toggleHoursMode(){
  var h=S.hs; if(!h) return; readHoursInputs();
  if(!h.perDay){ WEEK.forEach(function(d){ h.times[d]={s:h.start, e:h.end}; }); h.perDay=true; }
  else { var d0=WEEK.filter(function(d){return h.days[d];})[0]; var t=h.times[d0==null?1:d0]||{}; if(t.s!=null) h.start=t.s; if(t.e!=null) h.end=t.e; h.perDay=false; }
  drawHoursSheet();
}
function saveHours(){
  var h=S.hs; if(!h) return; readHoursInputs();
  var pid=h.pid; var want={}, bad=null;
  WEEK.forEach(function(d){ if(!h.days[d]) return; var s,e; if(h.perDay){ var t=h.times[d]||{}; s=t.s; e=t.e; } else { s=h.start; e=h.end; }
    if(s==null||e==null){ bad='Enter a start and end time'+(h.perDay?' for '+DOWFULL[d]:'')+'.'; return; }
    if(s===e){ bad='Start and end can’t be the same time'+(h.perDay?' ('+DOWFULL[d]+')':'')+'.'; return; }
    want[d]={s:s,e:e}; });
  if(bad){ sheetError(bad); return; }
  var by={}; shiftsFor(pid).forEach(function(x){ (by[x.dayOfWeek]=by[x.dayOfWeek]||[]).push(x); });
  var n=0, ops=[];
  for(var d=0;d<7;d++){ var w=want[d], ex=by[d]||[];
    if(w){ n++; var o=stamp({personId:pid, dayOfWeek:d, startMin:w.s, endMin:w.e, active:true});
      if(ex.length){ if(ex[0].startMin!==w.s||ex[0].endMin!==w.e) ops.push(write('shifts/'+ex[0].id, o, true)); ex.slice(1).forEach(function(x){ ops.push(del('shifts/'+x.id)); }); }
      else ops.push(write('shifts/'+uid(), o));
    } else ex.forEach(function(x){ ops.push(del('shifts/'+x.id)); });
  }
  var p=personById(pid);
  closeModal();
  Promise.all(ops).then(function(r){ if(r.every(Boolean)) leadToast(n?('Shift times saved for '+firstName(p)+' · '+n+' day'+(n>1?'s':'')+' a week'):('Shift times cleared for '+firstName(p))); });
}
function presetHours(pids){
  var made=[], ops=[];
  pids.forEach(function(pid){ if(shiftsFor(pid).length) return; [1,2,3,4,5].forEach(function(d){ var id=uid(); made.push(id); ops.push(write('shifts/'+id, stamp({personId:pid, dayOfWeek:d, startMin:540, endMin:1020, active:true}))); }); });
  if(!made.length) return;
  var one=pids.length===1?personById(pids[0]):null;
  Promise.all(ops).then(function(r){ if(r.every(Boolean)) leadToast('Mon–Fri 9–5 set'+(one?' for '+firstName(one):' for everyone who had none'), {undoLabel:'Undo', undo:function(){ made.forEach(function(id){ del('shifts/'+id); }); }}); });
}

/* ----- Timesheet (weekly totals + every shift) ----- */
function historyHTML(){
  var mode=(S.histMode==='log')?'log':'hours';
  var seg='<div class="seg" role="group" aria-label="View"><button type="button" class="'+(mode==='hours'?'on':'')+'" data-act="hist-mode" data-mode="hours" aria-pressed="'+(mode==='hours')+'">Weekly totals</button><button type="button" class="'+(mode==='log'?'on':'')+'" data-act="hist-mode" data-mode="log" aria-pressed="'+(mode==='log')+'">Every shift</button></div>';
  return '<div class="stack"><div class="between"><h2 style="font-size:20px">Timesheet</h2>'+seg+'</div>'+
    (mode==='hours'?hoursSummaryHTML():sessionLogHTML())+'</div>';
}
function pad2(n){ return (n<10?'0':'')+n; }
function weekStartsOn(){ return (S.settings&&S.settings.weekStartsOn!=null)?S.settings.weekStartsOn:1; }
function weekDays(){
  var vz=viewerTz(); var DAYMS=86400000; var ws=weekStartsOn();
  var zp=tzParts(S.now,vz); var fromStart=((zp.dow-ws)+7)%7;
  /* anchor to local noon before stepping whole days, so a clock change never shifts the week */
  var firstMs=S.now.getTime() + (720-zp.minOfDay)*60000 - fromStart*DAYMS + (S.weekOffset||0)*7*DAYMS;
  var out=[];
  for(var i=0;i<7;i++){
    var ms=firstMs + i*DAYMS; var p=tzParts(new Date(ms),vz);
    ms = ms + (720 - p.minOfDay)*60000; p=tzParts(new Date(ms),vz);
    var dt=new Date(ms);
    out.push({ y:p.y, mo:p.mo, d:p.d, dow:p.dow, ms:ms,
      iso:p.y+'-'+pad2(p.mo)+'-'+pad2(p.d),
      short:new Intl.DateTimeFormat('en-US',{timeZone:vz,weekday:'short'}).format(dt),
      label:new Intl.DateTimeFormat('en-US',{timeZone:vz,weekday:'short',month:'short',day:'numeric'}).format(dt) });
  }
  return out;
}
function weekRangeLabel(days){
  var vz=viewerTz();
  var f=new Intl.DateTimeFormat('en-US',{timeZone:vz,month:'short',day:'numeric'}).format(new Date(days[0].ms));
  var l=new Intl.DateTimeFormat('en-US',{timeZone:vz,month:'short',day:'numeric',year:'numeric'}).format(new Date(days[6].ms));
  return f+' – '+l;
}
function hoursForWeek(){
  var vz=viewerTz(); var days=weekDays(); var idx={}; days.forEach(function(d,i){ idx[d.iso]=i; });
  var per={}; S.people.forEach(function(p){ per[p.id]={total:0,days:[0,0,0,0,0,0,0],sessions:0,open:0}; });
  S.sessions.forEach(function(s){ var h=per[s.personId]; if(!h||!validISO(s.checkInAt)) return;
    var z=tzParts(new Date(s.checkInAt),vz); var k=z.y+'-'+pad2(z.mo)+'-'+pad2(z.d);
    if(!(k in idx)) return; var i=idx[k]; var w=workedMs(s);
    h.total+=w; h.days[i]+=w; h.sessions++; if(!s.checkOutAt) h.open++;
  });
  return {days:days, per:per};
}
function hrs(ms){ return (ms/3600000).toFixed(1); }
function hoursPeopleSorted(per){ return S.people.slice().filter(function(p){ var h=per[p.id]; return h && (h.sessions>0 || p.active!==false); }).sort(function(a,b){ return (per[b.id].total-per[a.id].total) || String(a.name||'').localeCompare(String(b.name||'')); }); }
function hoursSummaryHTML(){
  var data=hoursForWeek(); var days=data.days, per=data.per;
  var ppl=hoursPeopleSorted(per);
  var grand=0, anyOpen=0; ppl.forEach(function(p){ grand+=per[p.id].total; anyOpen+=per[p.id].open; });
  var isThis=(S.weekOffset||0)===0;
  var nav='<div class="between" style="margin-top:2px"><button type="button" class="btn ghost sm" data-act="week-prev">‹ Earlier</button>'+
    '<div style="text-align:center"><div style="font-weight:700">'+esc(weekRangeLabel(days))+'</div>'+
      (isThis?'<div class="muted" style="font-size:12px">This week</div>':'<button type="button" class="btn ghost sm" data-act="week-this" style="padding:2px 8px">Back to this week</button>')+'</div>'+
    '<button type="button" class="btn ghost sm" data-act="week-next" '+(isThis?'disabled':'')+'>Later ›</button></div>';
  var totCard='<div class="card pad between"><div><div class="eyebrow">Team total</div><div style="font-family:var(--display);font-weight:700;font-size:26px">'+hrs(grand)+' <span style="font-size:15px;font-weight:600;color:var(--ink-3)">hours</span></div></div>'+
    '<button type="button" class="btn sm" data-act="export-hours">Export CSV</button></div>';
  var rows=ppl.map(function(p){ var h=per[p.id]; var ex=!!S.expand['hrs_'+p.id];
    var dk=ex?'<span style="flex-basis:100%;display:block"><span class="daygrid" style="margin-top:8px">'+days.map(function(d,i){ return '<span class="dayrow"><span class="dn">'+esc(d.label)+'</span><span>'+(h.days[i]?esc(msLabel(h.days[i])):'<span class="muted">—</span>')+'</span></span>'; }).join('')+'</span></span>':'';
    return '<button type="button" class="lrow" style="flex-wrap:wrap" data-act="hours-expand" data-id="'+esc(p.id)+'" aria-expanded="'+(ex?'true':'false')+'">'+
      avatarHTML(p)+'<span class="pmeta"><span class="ttl" style="display:block">'+esc(p.name)+(p.active===false?' <span class="tag">removed</span>':'')+'</span>'+
        '<span class="psub">'+h.sessions+' shift'+(h.sessions!==1?'s':'')+(h.open?' · <span style="color:var(--info-ink)">'+h.open+' still open</span>':'')+' <span aria-hidden="true">'+(ex?'▴':'▾')+'</span></span></span>'+
      '<span style="text-align:right;font-family:var(--display);font-weight:700;font-size:18px">'+hrs(h.total)+'<span style="font-size:12px;font-weight:600;color:var(--ink-3)"> h</span></span>'+dk+'</button>';
  }).join('');
  if(!rows) rows='<div class="empty"><div class="ic">🕒</div><div>No time logged this week.</div></div>';
  return '<div class="stack">'+nav+totCard+'<div class="listcard">'+rows+'</div>'+
    '<div class="muted" style="font-size:12px">Time actually worked — breaks are taken out'+(anyOpen?'; shifts still open are counted up to now':'')+'. 8.5 means 8 h 30 m. Tap a person for a day-by-day breakdown.</div></div>';
}
function csvCell(v){ v=String(v==null?'':v); if(/^[=+\-@\t\r]/.test(v)) v="'"+v; if(/[",\n\r]/.test(v)) v='"'+v.replace(/"/g,'""')+'"'; return v; }
function exportHoursCSV(){
  var data=hoursForWeek(); var days=data.days, per=data.per; var ppl=hoursPeopleSorted(per);
  var head=['Name'].concat(days.map(function(d){return d.short+' '+d.mo+'/'+d.d;})).concat(['Total (h)','Shifts']);
  var lines=[head.map(csvCell).join(',')];
  ppl.forEach(function(p){ var h=per[p.id];
    lines.push([csvCell(p.name)].concat(h.days.map(function(ms){return (ms/3600000).toFixed(2);})).concat([(h.total/3600000).toFixed(2), String(h.sessions)]).join(','));
  });
  S._csv={text:lines.join('\r\n'), name:'hours_'+days[0].iso+'_to_'+days[6].iso+'.csv'};
  var c=S._csv;
  openModal(sheetHead('Export hours', esc(c.name))+
    '<div class="stack"><textarea readonly id="csv_t" style="min-height:150px;font-family:var(--mono);font-size:12px;white-space:pre" aria-label="CSV data">'+esc(c.text)+'</textarea>'+
    '<div class="row" style="gap:8px;justify-content:flex-end"><button type="button" class="btn" data-act="csv-copy">Copy</button><button type="button" class="btn primary" data-act="csv-download">Download .csv</button></div>'+
    '<div class="muted" style="font-size:12px">Opens in Excel or Google Sheets. If the download doesn’t arrive, use Copy and paste it into a sheet.</div></div>');
}
function downloadText(name, text, mime){
  try{ var blob=new Blob([text],{type:mime||'text/plain;charset=utf-8'}); var url=URL.createObjectURL(blob);
    var a=document.createElement('a'); a.href=url; a.download=name; document.body.appendChild(a); a.click();
    setTimeout(function(){ try{URL.revokeObjectURL(url);}catch(e){} if(a.parentNode)a.parentNode.removeChild(a); },800); return true;
  }catch(e){ return false; }
}
/* copy with visible feedback on the button; if the browser refuses, show the text ready to select */
function copyText(t, what, el){
  var ok=function(){ if(el&&document.body.contains(el)) btnDone(el,'Copied ✓'); else leadToast((what||'Text')+' copied'); };
  var manual=function(){ var ta=$('#csv_t'); if(ta && S.modal){ try{ ta.focus(); ta.select(); }catch(e){} if(el) btnDone(el,'Selected — now copy'); return; }
    openModal(sheetHead('Copy this')+'<div class="stack"><textarea readonly id="cp_t" style="min-height:90px;font-family:var(--mono);font-size:12px">'+esc(t)+'</textarea><div class="muted" style="font-size:13px">Your browser didn’t allow automatic copying — the text above is selected, so just copy it (Ctrl/⌘+C, or press and hold).</div></div>'); setTimeout(function(){ var e2=$('#cp_t'); if(e2){ try{ e2.focus(); e2.select(); }catch(e){} } },60); };
  try{ if(navigator.clipboard&&navigator.clipboard.writeText){ navigator.clipboard.writeText(t).then(ok, manual); return; } }catch(e){}
  manual();
}
function sessionLogHTML(){
  if(S.histPerson && !personById(S.histPerson)) S.histPerson='';
  var opts='<option value="">Everyone</option>'+S.people.slice().sort(function(a,b){return String(a.name||'').localeCompare(String(b.name||''));}).map(function(p){return '<option value="'+esc(p.id)+'" '+(S.histPerson===p.id?'selected':'')+'>'+esc(p.name)+'</option>';}).join('');
  var sess=S.sessions.slice().filter(function(s){return validISO(s.checkInAt) && (S.histPerson?s.personId===S.histPerson:true);})
    .sort(function(a,b){return String(b.checkInAt||'').localeCompare(String(a.checkInAt||''));}).slice(0,80);
  var vz=viewerTz();
  var body=sess.map(function(s){ var p=personById(s.personId); var open=!s.checkOutAt;
    var br=breakMs(s, s.checkOutAt||null); var dur=open?'<span class="pill info"><span class="dot"></span>still open</span>':(esc(msLabel(workedMs(s)))+(br>0?' <span class="muted">(+'+esc(msLabel(br))+' break)</span>':''));
    var di=new Date(s.checkInAt);
    return '<tr><td>'+esc(p?p.name:'(deleted)')+(open?'<div><button type="button" class="btn danger sm" style="margin-top:4px" data-act="fix-clock" data-sid="'+esc(s.id)+'">Close shift</button></div>':'')+'</td><td class="tnum">'+esc(new Intl.DateTimeFormat('en-US',{timeZone:vz,month:'short',day:'numeric'}).format(di))+'</td>'+
      '<td class="tnum">'+esc(fmtClock(di,vz))+'</td><td class="tnum">'+(open?'—':esc(fmtClock(new Date(s.checkOutAt),vz)))+'</td>'+
      '<td class="tnum">'+dur+(s.closedBy==='lead'?' <span class="tag">closed by lead</span>':'')+'</td></tr>';
  }).join('');
  if(!body) body='<tr><td colspan="5" style="text-align:center;color:var(--ink-3);padding:24px">No shifts recorded yet.</td></tr>';
  return '<div class="stack" style="margin-top:4px"><div class="between"><div class="sectitle" style="margin:0">Latest shifts</div>'+
    '<select id="hist_person" data-act="hist-person" aria-label="Show shifts for">'+opts+'</select></div>'+
    '<div class="logwrap"><table class="log"><thead><tr><th>Person</th><th>Date</th><th>In</th><th>Out</th><th>Worked</th></tr></thead><tbody>'+body+'</tbody></table></div>'+
    '<div class="muted" style="font-size:12px">The latest '+sess.length+' shift'+(sess.length!==1?'s':'')+', in your time ('+esc(tzAbbr(vz))+'). On a phone, swipe the table sideways to see every column.</div></div>';
}

/* ----- settings ----- */
function settingsSheet(){
  var s=S.settings||{}; S._pinShown=leadPin();
  openModal(sheetHead('Settings')+
    '<div class="stack"><label class="field">Team name<input id="s_org" value="'+esc(s.orgName||'')+'" placeholder="Annotator Shifts" maxlength="40" autocomplete="off"></label>'+
    '<label class="field">Lead PIN <span class="muted" style="font-weight:400">— leave empty for no PIN</span><input id="s_pin" inputmode="numeric" maxlength="12" value="'+esc(leadPin())+'" autocomplete="off"></label>'+
    '<div class="grid2"><label class="field">Counts as late after (minutes)<input id="s_grace" type="number" min="0" max="180" value="'+esc(s.shiftGraceMinutes!=null?s.shiftGraceMinutes:15)+'"></label>'+
    '<label class="field">Flag a forgotten clock-out after (hours)<input id="s_flag" type="number" min="1" max="48" value="'+esc(s.openPunchFlagHours!=null?s.openPunchFlagHours:12)+'"></label></div>'+
    '<div class="row" style="justify-content:flex-end"><button type="button" class="btn primary" data-act="save-settings">Save</button></div>'+
    '<hr class="hr">'+shareCardHTML()+
    '<button type="button" class="btn block sm" data-act="reopen-setup">Open the setup guide</button>'+
    '<hr class="hr"><div class="eyebrow" style="color:var(--bad-ink)">Danger zone</div>'+
    '<button type="button" class="btn danger sm" data-act="erase-all">Delete everything — all people, shift times, tasks and timesheet history</button>'+
    '<div class="muted" style="font-size:12px">The team name and lead PIN are kept.</div></div>');
}
function saveSettings(){
  var g=parseInt($('#s_grace').value,10); var fl=parseInt($('#s_flag').value,10);
  var pin=String($('#s_pin').value||'').trim(); var pinChanged=(pin!==S._pinShown);
  var o=stamp({ orgName:String($('#s_org').value||'').trim()||'Annotator Shifts', shiftGraceMinutes:(isNaN(g)||g<0)?15:g, openPunchFlagHours:(isNaN(fl)||fl<1)?12:fl });
  if(pinChanged || !S.settings) o.leadPin=pin;
  var oldMem=S._memLead;
  if(pinChanged) S._memLead='pin:'+pin; // this device stays unlocked when the new PIN arrives; other devices must enter it
  closeModal();
  write('settings/config', o, !!S.settings).then(function(ok){
    if(ok){ if(pinChanged) lsSet('as_lead2','pin:'+pin); leadToast('Settings saved'+(pinChanged?(pin?' · new lead PIN is '+pin:' · lead PIN removed'):'')); }
    else if(pinChanged){ S._memLead=oldMem; render(); }
  });
}
/* a destructive button needs a second, deliberate tap — a double-click does not count */
function confirmSoft(el, label){
  if(el.getAttribute('data-confirm')==='1') return (Date.now()-(el.__armedAt||0))>700;
  var old=el.textContent; el.setAttribute('data-confirm','1'); el.__armedAt=Date.now(); el.textContent=label||'Tap again to confirm';
  setTimeout(function(){ try{ if(el.getAttribute('data-confirm')==='1'){ el.removeAttribute('data-confirm'); el.textContent=old; } }catch(e){} },4000);
  return false;
}
async function eraseAll(el){
  if(!confirmSoft(el,'This can’t be undone — tap again to delete everything')) return;
  var all=[].concat(S.shifts.map(function(x){return 'shifts/'+x.id;}),S.sessions.map(function(x){return 'sessions/'+x.id;}),S.tasks.map(function(x){return 'tasks/'+x.id;}),S.people.map(function(x){return 'people/'+x.id;}));
  closeModal(); lsDel('as_setup_dismissed'); S.tab='setup';
  leadToast('Deleting '+all.length+' items…');
  // keep the PIN on record so an emptied board never opens itself to the next visitor
  await write('settings/config', stamp({leadPin:leadPin()}), !!S.settings);
  var res=await Promise.all(all.map(function(p){ return del(p); }));
  var failed=res.filter(function(x){return !x;}).length;
  leadToast(failed?('Could not delete '+failed+' item'+(failed>1?'s':'')+' — check your connection and try again'):'Everything deleted — start fresh with the setup guide', failed?{bad:true}:{});
}
var COLORS=['#4f46e5','#2563eb','#15803d','#db2777','#b45309','#7c3aed','#0e7490','#dc2626','#0f766e','#a21caf'];
function pickColor(){ var used=S.people.map(function(p){return p.color;}); for(var i=0;i<COLORS.length;i++) if(used.indexOf(COLORS[i])<0) return COLORS[i]; return COLORS[S.people.length%COLORS.length]; }
function tzOptions(){
  var list=[]; try{ if(Intl.supportedValuesOf) list=Intl.supportedValuesOf('timeZone'); }catch(e){}
  if(!list.length) list=['UTC','America/New_York','America/Chicago','America/Denver','America/Los_Angeles','America/Sao_Paulo','Europe/London','Europe/Lisbon','Europe/Madrid','Europe/Berlin','Africa/Lagos','Asia/Jerusalem','Asia/Kolkata','Asia/Manila','Asia/Tokyo','Asia/Shanghai','Australia/Sydney','Pacific/Auckland'];
  return list.map(function(z){return '<option value="'+esc(z)+'">';}).join('');
}

/* ---------- live-only updates (1s tick; no rebuild) ---------- */
function tickLive(){
  S.now=new Date();
  document.querySelectorAll('[data-live="since"]').forEach(function(el){ var v=elapsedLabel(el.getAttribute('data-since')); if(el.textContent!==v) el.textContent=v; });
  document.querySelectorAll('[data-live="worked"]').forEach(function(el){ var s=sessionById(el.getAttribute('data-sid')); if(!s) return; var v=msLabel(workedMs(s)); if(el.textContent!==v) el.textContent=v; });
  document.querySelectorAll('[data-live="asof"]').forEach(function(el){ var v=fmtClock(S.now,viewerTz())+' your time'; if(el.textContent!==v) el.textContent=v; });
}
function periodicRerender(){
  if(S.modal) return;
  var a=document.activeElement; if(a && a.tagName==='SELECT') return;
  render();
}

/* ---------- actions ---------- */
var _last={k:'',t:0};
/* anything that saves is protected from an accidental double-tap. On the annotator screen the buttons
   change in place (Start -> Done, this task -> next task), so there ANY second tap within 0.7s is ignored. */
var GUARDED={'clock-in':1,'clock-out':1,'break-start':1,'break-end':1,'resume-shift':1,'task-done':1,'task-start':1,'me-open':1,'task-unstick':1,'task-reopen':1,'qa-add':1,'pa-add':1,'give-add':1,'save-task':1,'save-person':1,'save-hours':1,'save-settings':1,'save-block':1,'do-assign':1,'preset-hours':1,'preset-all':1,'fix-clock':1,'check-pin':1,'reactivate':1,'flash-undo':1,'end-and-switch':1};
function doAct(act, el){
  var id=el.getAttribute('data-id'), pid=el.getAttribute('data-pid'), sid=el.getAttribute('data-sid');
  if(GUARDED[act]){
    var now=Date.now();
    var k=(act==='clock-in'||act==='clock-out')?('clock|'+(pid||'')):(act+'|'+(id||'')+'|'+(pid||'')+'|'+(sid||''));
    if(now-_last.t<700 && (S.mode!=='lead' || k===_last.k)) return false;
    _last={k:k,t:now};
  }
  var task=id?taskById(id):null;
  switch(act){
    case 'close': closeModal(); break;
    case 'reload': try{ location.reload(); }catch(e){} break;
    case 'brand': { var t=Date.now(); S._brandTaps=S._brandTaps.filter(function(x){return t-x<2500;}); S._brandTaps.push(t); if(S._brandTaps.length>=5 && S.mode!=='lead'){ S._brandTaps=[]; goLead(); } break; }
    case 'go-lead': goLead(); break;
    case 'lock': S._memLead=null; lsDel('as_lead2'); S.leadOk=false; S.pinErr=false; S.mode='me'; S.tab=null; clearToasts(); syncUrl(); scrollTop(); render(); break;
    case 'check-pin': checkPin(); break;
    case 'theme': { var cur=document.documentElement.getAttribute('data-theme'); var sysDark=false; try{ sysDark=window.matchMedia&&window.matchMedia('(prefers-color-scheme:dark)').matches; }catch(e){} var next=cur?(cur==='dark'?'light':'dark'):(sysDark?'light':'dark'); S.theme=next; lsSet('as_theme',next); applyTheme(); break; }
    case 'who': { var onNow=S.meId&&openSessionFor(S.meId);
      openModal(sheetHead('Signed in as '+esc((personById(S.meId)||{}).name||''), 'Not you? Switch to your own name.')+'<div class="stack">'+
        (onNow?'<div class="muted" style="font-size:13px">You’re still on shift. If you’re finished, end it first so your hours stay right.</div><button type="button" class="btn primary block" data-act="end-and-switch">End my shift and switch</button><button type="button" class="btn block" data-act="switch-person">Switch without ending</button>'
          :'<button type="button" class="btn primary block" data-act="switch-person">Switch person</button>')+
        '<button type="button" class="btn block" data-act="close">Stay as I am</button></div>'); break; }
    case 'end-and-switch': { var who=S.meId; closeModal(); clockOut(who).then(function(){ S.meId=null; lsDel('as_me'); S.flash=null; S.pendingAlerts=[]; S._alertIds=[]; render(); }); break; }
    case 'switch-person': S.meId=null; lsDel('as_me'); S.flash=null; S.pendingAlerts=[]; S._alertIds=[]; closeModal(); break;
    case 'flash-undo': { var f=S.flash; S.flash=null; clearTimeout(flashTimer); render(); if(f&&f.undo){ try{ f.undo(); }catch(e){} } break; }
    case 'notif-on': { try{ var pr=Notification.requestPermission(function(){ render(); }); if(pr&&pr.then) pr.then(function(){ render(); }, function(){ render(); }); }catch(e){} lsSet('as_notif_hide','1'); render(); break; }
    case 'notif-off': lsSet('as_notif_hide','1'); render(); break;
    case 'ack-alerts': ackAlerts(); break;

    case 'clock-in': if(pid) clockIn(pid); break;
    case 'clock-out': if(pid) clockOut(pid); break;
    case 'resume-shift': if(sid) resumeShift(sid); break;
    case 'break-start': if(pid) startBreak(pid); break;
    case 'break-end': if(pid) endBreak(pid); break;
    case 'fix-clock': { var s=sessionById(sid); if(s) fixClockout(s); break; }
    case 'me-open': if(task){ ackTask(task); if(task.status!=='in_progress' && task.status!=='blocked') setTaskStatus(task,'in_progress',null,true); else render(); } break; // the link itself opens the work
    case 'task-start': if(task){ ackTask(task); setTaskStatus(task,'in_progress',task.status==='blocked'?{blockedReason:null}:null,!isLead()); } break;
    case 'task-done': if(task){ ackTask(task); setTaskStatus(task,'done'); } break;
    case 'task-unstick': if(task) setTaskStatus(task,'todo',{blockedReason:null}); break;
    case 'task-reopen': if(task) setTaskStatus(task,'todo',{completedAt:null}); break;
    case 'task-block': if(task) blockSheet(task); break;
    case 'save-block': { var r=el.getAttribute('data-reason')||null; closeModal(); if(task){ ackTask(task); setTaskStatus(task,'blocked',{blockedReason:r}); } break; }

    case 'toggle-problems': S.boardFilterProblems=!S.boardFilterProblems; render(); break;
    case 'give': giveSheet(pid); break;
    case 'give-add': giveAdd(pid); break;
    case 'qa-who': S.qaWho=pid||''; render(); break;
    case 'qa-add': quickAddTask(); break;
    case 'pa-add': quickAddPerson(); break;
    case 'edit-task': if(task) taskSheet(task); break;
    case 'reassign': if(task) reassignSheet(task); break;
    case 'do-assign': closeModal(); if(task) assignTask(task, pid||null); break;
    case 'save-task': saveTask(id); break;
    case 'del-task': if(confirmSoft(el)){ var snap=task?Object.assign({},task):null; closeModal(); del('tasks/'+id).then(function(ok){ if(ok) leadToast('Task deleted', snap?{undoLabel:'Undo delete', undo:function(){ var o=Object.assign({},snap); delete o.id; write('tasks/'+id, o); }}:{}); }); } break;

    case 'edit-person': { var pp=personById(id); if(pp) personSheet(pp); break; }
    case 'save-person': savePerson(id); break;
    case 'deactivate': if(confirmSoft(el)) setActive(id,false); break;
    case 'reactivate': setActive(id,true); break;
    case 'hours': hoursSheet(pid); break;
    case 'hs-day': { if(!S.hs) break; var d=+el.getAttribute('data-day'); setHoursDay(d, !S.hs.days[d]); break; }
    case 'hs-mode': toggleHoursMode(); break;
    case 'save-hours': saveHours(); break;
    case 'preset-hours': presetHours([pid]); break;
    case 'preset-all': presetHours(activePeople().filter(function(p){return !shiftsFor(p.id).length;}).map(function(p){return p.id;})); break;
    case 'copy-link': { var kind=el.getAttribute('data-kind'); var pl=id?personById(id):null; copyText(linkFor(kind,id), kind==='lead'?'Lead link':(pl?firstName(pl)+'’s link':'Annotator link'), el); break; }

    case 'open-settings': settingsSheet(); break;
    case 'save-settings': saveSettings(); break;
    case 'erase-all': eraseAll(el); break;
    case 'reopen-setup': lsDel('as_setup_dismissed'); S.tab='setup'; closeModal(); scrollTop(); break;
    case 'finish-setup': lsSet('as_setup_dismissed','1'); S.tab='now'; scrollTop(); render(); break;
    case 'hist-mode': S.histMode=el.getAttribute('data-mode'); render(); break;
    case 'week-prev': S.weekOffset=(S.weekOffset||0)-1; render(); break;
    case 'week-next': S.weekOffset=Math.min(0,(S.weekOffset||0)+1); render(); break;
    case 'week-this': S.weekOffset=0; render(); break;
    case 'hours-expand': S.expand['hrs_'+id]=!S.expand['hrs_'+id]; render(); break;
    case 'export-hours': exportHoursCSV(); break;
    case 'csv-copy': copyText(S._csv?S._csv.text:'', 'Hours', el); break;
    case 'csv-download': { var cc=S._csv||{}; if(downloadText(cc.name||'hours.csv', '\ufeff'+(cc.text||''), 'text/csv;charset=utf-8')) btnDone(el,'Download started ✓'); else btnDone(el,'Blocked — use Copy'); break; }
  }
}
function goLead(){ S.mode='lead'; S.tab=null; S.flash=null; S.pinErr=false; syncUrl(); scrollTop(); render(); }
function scrollTop(){ var sc=$('#scroll'); if(sc) sc.scrollTop=0; }

document.addEventListener('click', function(e){
  var el=e.target.closest&&e.target.closest('[data-act],[data-tab],[data-pick],[data-tf]'); if(!el) return;
  if(el.hasAttribute('data-tab')){ S.tab=el.getAttribute('data-tab'); S.qaErr=''; S.paErr=''; scrollTop(); render(); return; }
  if(el.hasAttribute('data-tf')){ S.taskFilter=el.getAttribute('data-tf'); render(); return; }
  if(el.hasAttribute('data-pick')){ _last={k:'pick',t:Date.now()}; S.meId=el.getAttribute('data-pick'); lsSet('as_me',S.meId); S.flash=null; scrollTop(); render(); return; }
  var act=el.getAttribute('data-act'); if(!act) return;
  if(el.tagName==='INPUT'||el.tagName==='SELECT'||el.tagName==='TEXTAREA') return; // those are handled on change / Enter
  var isLink=!!(el.tagName==='A' && el.getAttribute('href'));
  if(!isLink) e.preventDefault();
  if(doAct(act, el)===false && isLink) e.preventDefault(); // an ignored double-tap must not open a link either
});
/* middle-click / "open in new tab" on the task link also counts as starting the task */
document.addEventListener('auxclick', function(e){ if(e.button!==1) return; var el=e.target.closest&&e.target.closest('a[data-act="me-open"]'); if(el) doAct('me-open', el); });
document.addEventListener('change', function(e){
  var el=e.target; if(!el||!el.getAttribute) return; var act=el.getAttribute('data-act');
  if(act==='hist-person'){ S.histPerson=el.value; render(); return; }
  if(act==='toggle-removed'){ S.expand.showRemoved=!!el.checked; render(); return; }
  var m=/^h_[se]_(\d)$/.exec(el.id||''); if(m && S.hs && !S.hs.days[+m[1]]) setHoursDay(+m[1], true); // setting a time switches that day on
});
document.addEventListener('keydown', function(e){
  if(e.key==='Escape' && S.modal){ closeModal(); return; }
  if(e.key==='Enter' && e.target && e.target.getAttribute && e.target.getAttribute('data-enter') && !e.isComposing){ e.preventDefault(); doAct(e.target.getAttribute('data-enter'), e.target); }
});
document.addEventListener('input', function(e){
  var el=e.target; if(!el) return;
  if(el.id==='f_pin'){ var real=leadPin(); if(real && String(el.value||'').trim().length>=real.length) checkPin(); }
  else if(el.id==='qa_title'||el.id==='qa_url'){ if(S.qaErr){ S.qaErr=''; render(); } }
  else if(el.id==='pa_name'){ if(S.paErr){ S.paErr=''; render(); } }
});

/* ---------- boot ---------- */
function boot(){
  if(SBX){ var b=document.createElement('div'); b.className='sbx'; b.textContent='TEST SANDBOX “'+SBX+'” — separate from the real board'; var app=$('#app'); app.insertBefore(b, app.firstChild); }
  render();
  initDb();
  setInterval(tickLive, 1000);
  setInterval(periodicRerender, 20000);
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', boot); else boot();

/* ---------- icons ---------- */
function icoBoard(){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11"/></svg>';}
function icoCheck(){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>';}
function icoTeam(){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3 20c0-3 3-5 6-5s6 2 6 5"/><path d="M16 5a3 3 0 0 1 0 6M18 20c0-2-1-3.5-2.5-4.5"/></svg>';}
function icoBars(){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 20h18M7 20v-6M12 20V8M17 20v-9"/></svg>';}
function icoSpark(){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v3H9z"/><path d="M8.5 12l2 2 4-4"/></svg>';}

})();
