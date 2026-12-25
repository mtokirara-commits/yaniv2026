const LIM=9999999,IDRE=/^[\w.:-]{1,80}$/
let M=[]
function today(){return new Date(Date.now()+32400000).toISOString().slice(0,10)}
const $=id=>document.getElementById(id),clone=x=>JSON.parse(JSON.stringify(x)),z=()=>Object.fromEntries(M.map(m=>[m,0])),uid=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2),esc=x=>String(x).replace(/[&<>"'`]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','`':'&#96;'}[c]));
const fmt=n=>Math.abs(n).toLocaleString('ja-JP'),sg=n=>n>0?'+'+fmt(n):n<0?'−'+fmt(n):'0',md=d=>d.slice(5).replace('-','/'),tl=g=>md(g.date)+' '+esc(g.title);
function validDate(d){if(typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d))return false;const p=d.split('-').map(Number),x=new Date(p[0],p[1]-1,p[2]);return p[0]>=1900&&x.getFullYear()===p[0]&&x.getMonth()===p[1]-1&&x.getDate()===p[2]}
const emptyDB=()=>({version:6,games:[],payments:[],offsets:[],repayments:[],audit:[]}),ord=(a,b)=>a.date.localeCompare(b.date)||a.createdAt-b.createdAt||a.id.localeCompare(b.id);
function check(c,m){if(!c)throw Error(m)}
// ===== 厳密な検証 =====
function validate(d){check(d&&d.version===6&&['games','payments','offsets','repayments','audit'].every(k=>Array.isArray(d[k])),'データ形式が正しくありません');
const ids=new Set(),gm=new Map(),pm=new Map(),mem=m=>M.includes(m),idok=i=>typeof i==='string'&&IDRE.test(i)&&!ids.has(i),ts=n=>Number.isSafeInteger(n)&&n>0,money=n=>Number.isSafeInteger(n)&&n>0&&n<=1e12,okd=d=>validDate(d)&&d<=today();
for(const g of d.games){check(idok(g.id)&&okd(g.date)&&ts(g.createdAt)&&typeof g.title==='string'&&g.title.trim()&&g.title.length<=18&&(g.deleted===undefined||g.deleted===true)&&(g.count===undefined||(Number.isSafeInteger(g.count)&&g.count>=0&&g.count<=999))&&g.balances&&Object.keys(g.balances).length===M.length&&M.every(m=>Number.isSafeInteger(g.balances[m])&&Math.abs(g.balances[m])<=LIM)&&M.reduce((s,m)=>s+g.balances[m],0)===0,'収支データ（金額・日付・合計）が不正です');ids.add(g.id);gm.set(g.id,g)}
const side=(a,m,s,p)=>{const seen=new Set();check(Array.isArray(a)&&a.length>0&&a.every(x=>{const g=gm.get(x.game);if(!g||seen.has(x.game)||!money(x.amount))return false;seen.add(x.game);return p.cancelled||(Math.sign(g.balances[m])===s&&x.amount<=Math.abs(g.balances[m])&&g.date<=p.date)})&&a.reduce((t,x)=>t+x.amount,0)===p.amount,'精算対象（符号・日付・金額）が不正です')};
for(const p of d.payments){check(idok(p.id)&&okd(p.date)&&ts(p.createdAt)&&mem(p.debtor)&&mem(p.creditor)&&mem(p.payer)&&p.debtor!==p.creditor&&p.payer!==p.creditor&&['direct','advance','assume'].includes(p.mode)&&(p.mode==='direct')===(p.payer===p.debtor)&&money(p.amount)&&typeof p.cancelled==='boolean','精算データが不正です');ids.add(p.id);pm.set(p.id,p);side(p.debit,p.debtor,-1,p);side(p.credit,p.creditor,1,p)}
for(const o of d.offsets){check(idok(o.id)&&okd(o.date)&&ts(o.createdAt)&&mem(o.member)&&typeof o.cancelled==='boolean'&&Array.isArray(o.items)&&o.items.length>0&&o.items.every(a=>{const n=gm.get(a.neg),p=gm.get(a.pos);return n&&p&&n!==p&&money(a.amount)&&(o.cancelled||(n.balances[o.member]<0&&p.balances[o.member]>0&&a.amount<=Math.min(-n.balances[o.member],p.balances[o.member])&&o.date>=n.date&&o.date>=p.date))}),'相殺データ（符号・日付・金額）が不正です');ids.add(o.id)}
const tg=(a,from,to,r)=>Array.isArray(a)&&a.length>0&&a.reduce((t,x)=>t+x.amount,0)===r.amount&&a.every(x=>{const q=pm.get(x.payment);return q&&money(x.amount)&&(r.cancelled||(q.mode==='advance'&&q.debtor===from&&q.payer===to&&(r.legacy||q.date<=r.date)))});
for(const r of d.repayments){check(idok(r.id)&&okd(r.date)&&ts(r.createdAt)&&mem(r.from)&&mem(r.to)&&r.from!==r.to&&money(r.amount)&&typeof r.cancelled==='boolean'&&(r.offset===undefined||r.offset===true)&&(r.legacy===undefined||r.legacy===true)&&tg(r.targets,r.from,r.to,r)&&(!r.offset||tg(r.targets2,r.to,r.from,r)),'返済データ（対象の立替・日付・金額）が不正です');ids.add(r.id)}
check(d.audit.every(a=>a&&Number.isFinite(a.at)&&typeof a.label==='string'&&a.label.length<=300&&(a.before==null||typeof a.before==='object')&&(a.after==null||typeof a.after==='object')),'操作履歴が不正です');return d}
// ===== 台帳計算：収支(balances)は不変、精算・相殺・返済は別記録 =====
function pairs(v){const d=M.filter(m=>v[m]<0).map(m=>({m,n:-v[m]})).sort((a,b)=>b.n-a.n),c=M.filter(m=>v[m]>0).map(m=>({m,n:v[m]})).sort((a,b)=>b.n-a.n),t=[];let i=0,j=0;while(i<d.length&&j<c.length){const n=Math.min(d[i].n,c[j].n);t.push({from:d[i].m,to:c[j].m,amount:n});d[i].n-=n;c[j].n-=n;if(!d[i].n)i++;if(!c[j].n)j++}return t}
function ledger(d){const games=d.games.filter(g=>!g.deleted).sort(ord),map=new Map(games.map(g=>[g.id,{g,r:{...g.balances},cash:z(),off:z()}])),get=id=>{const x=map.get(id);check(x,'精算対象の履歴が見つかりません（削除済み）');return x};
for(const p of d.payments)if(!p.cancelled){for(const a of p.debit){const x=get(a.game);x.r[p.debtor]+=a.amount;x.cash[p.debtor]+=a.amount}for(const a of p.credit){const x=get(a.game);x.r[p.creditor]-=a.amount;x.cash[p.creditor]+=a.amount}}
for(const o of d.offsets)if(!o.cancelled)for(const a of o.items){const n=get(a.neg),p=get(a.pos);n.r[o.member]+=a.amount;p.r[o.member]-=a.amount;n.off[o.member]+=a.amount;p.off[o.member]+=a.amount}
const net=z(),neg=z(),pos=z(),all=[...map.values()];
for(const x of all){for(const m of M){const b=x.g.balances[m],r=x.r[m];check(r===0||(r*b>0&&Math.abs(r)<=Math.abs(b)),'精算額が収支額を超えています');net[m]+=r;if(r<0)neg[m]-=r;else pos[m]+=r}x.done=M.every(m=>!x.r[m]);x.part=!x.done&&M.some(m=>x.r[m]!==x.g.balances[m])}
check(M.reduce((s,m)=>s+net[m],0)===0,'残高が不正です');
const adv=new Map();for(const p of d.payments)if(!p.cancelled&&p.mode==='advance')adv.set(p.id,{id:p.id,date:p.date,createdAt:p.createdAt,debtor:p.debtor,payer:p.payer,rem:p.amount});
for(const r of d.repayments)if(!r.cancelled)for(const t of [...r.targets,...(r.offset?r.targets2:[])]){const a=adv.get(t.payment);check(a,'返済済みの立替は取消できません（返済を先に取り消してください）');a.rem-=t.amount;check(a.rem>=0,'返済額が立替額を超えています')}
const advs=[...adv.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.createdAt-b.createdAt),pk={},first={};for(const a of advs)if(a.rem>0){const k=a.debtor+'>'+a.payer;pk[k]=(pk[k]||0)+a.rem;first[k]=first[k]||a.date}
const loans=Object.keys(pk).map(k=>{const [from,to]=k.split('>');return {from,to,amount:pk[k],min:first[k]}}),loanOffers=[];
for(let i=0;i<M.length;i++)for(let j=i+1;j<M.length;j++){const k1=M[i]+'>'+M[j],k2=M[j]+'>'+M[i];if(pk[k1]&&pk[k2])loanOffers.push({a:M[i],b:M[j],amount:Math.min(pk[k1],pk[k2]),min:[first[k1],first[k2]].sort().pop()})}
const offers=[];for(const m of M){const ns=all.filter(x=>x.r[m]<0).map(x=>({id:x.g.id,n:-x.r[m]})),ps=all.filter(x=>x.r[m]>0).map(x=>({id:x.g.id,n:x.r[m]})),items=[];let i=0,j=0;while(i<ns.length&&j<ps.length){const n=Math.min(ns[i].n,ps[j].n);items.push({neg:ns[i].id,pos:ps[j].id,amount:n});ns[i].n-=n;ps[j].n-=n;if(!ns[i].n)i++;if(!ps[j].n)j++}if(items.length)offers.push({member:m,items,amount:items.reduce((s,a)=>s+a.amount,0),min:items.reduce((s,a)=>[s,map.get(a.neg).g.date,map.get(a.pos).g.date].sort().pop(),'1900-01-01')})}
return {map,net,neg,pos,loans,advs,loanOffers,offers,transfers:pairs(net)}}
// 精算できる上限＝ホームの未精算額（純残高）。履歴単位の場合はその履歴の残額。
function capOf(l,d,c,only){if(only){const r=l.map.get(only).r;return Math.max(0,Math.min(-r[d],r[c]))}return Math.max(0,Math.min(-l.net[d],l.net[c]))}
function allocate(l,m,sign,amount,only,date){let left=amount;const items=[];for(const x of l.map.values()){if(only&&x.g.id!==only)continue;if(x.g.date>date)continue;const v=x.r[m]*sign;if(v<=0)continue;const n=Math.min(left,v);items.push({game:x.g.id,amount:n});left-=n;if(!left)break}check(left===0,'この精算日より前に発生した収支だけでは金額が足りません　精算日を対象収支の日付以降にしてください');return items}
function allocLoan(l,from,to,amount,date){let left=amount;const t=[];for(const a of l.advs){if(a.debtor!==from||a.payer!==to||a.rem<=0||a.date>date)continue;const n=Math.min(left,a.rem);t.push({payment:a.id,amount:n});left-=n;if(!left)break}check(left===0,'返済日より前の立替だけでは金額が足りません　返済日を立替日以降にしてください');return t}
function makePayment(d,o){check(validDate(o.date)&&o.date<=today()&&Number.isSafeInteger(o.amount)&&o.amount>0,'精算日または金額を確認してください');check(o.debtor!==o.creditor&&o.payer!==o.creditor,'支払う人と受け取る人が同じです');
const mode=o.payer===o.debtor?'direct':o.mode;check(['direct','advance','assume'].includes(mode),'区分（立替／引受）を選んでください');const l=ledger(d),cap=capOf(l,o.debtor,o.creditor,o.only);check(o.amount<=cap,'未精算額（'+fmt(cap)+'円）を超えています');
return {id:o.id,date:o.date,createdAt:Date.now(),mode,debtor:o.debtor,creditor:o.creditor,payer:o.payer,amount:o.amount,debit:allocate(l,o.debtor,-1,o.amount,o.only,o.date),credit:allocate(l,o.creditor,1,o.amount,o.only,o.date),cancelled:false}}
const refs=(d,id)=>({p:d.payments.filter(p=>!p.cancelled&&[...p.debit,...p.credit].some(a=>a.game===id)),o:d.offsets.filter(o=>!o.cancelled&&o.items.some(a=>a.neg===id||a.pos===id))}),used=(d,id)=>{const r=refs(d,id);return r.p.length+r.o.length>0};
function names(s){M=s.members}
function legal(n){check(typeof n==='string'&&/^[\p{L}\p{N}ー々・_-]{1,12}$/u.test(n)&&!(n in {}),'名前を確認してください')}
function start(owner){legal(owner);return {owner,members:[owner],db:emptyDB(),waiting:[],rev:1}}
function add(s,n){legal(n);check(!s.members.includes(n),'登録済みの名前です');s.members.push(n);for(let g of s.db.games)g.balances[n]=0;names(s)}
function reserved(s){let d=clone(s.db);for(let w of s.waiting)d[w.col].push(w.record);return d}
function change(s,u,q){
 names(s);let {db:d,waiting:w,owner}=s,admin=u===owner,now=Date.now(),date=today(),id=uid(),a=q.amount,ok=()=>check(admin,'管理者のみ操作できます'),note='',r=reserved(s),l=ledger(r),g=d.games.find(x=>x.id===q.id),amt=()=>check(Number.isSafeInteger(a)&&a>0,'金額を確認してください')
 check(M.includes(u),'ログインしてください')
 switch(q.op){
 case 'game':{
 let p=q.people;check(Array.isArray(p)&&p.length>=2&&new Set(p).size===p.length&&p.every(n=>M.includes(n)),'参加者を選択してください')
 let b=z();for(let n of p)b[n]=q.balances[n];check(Object.values(b).some(Boolean),'金額を入力してください')
 let rec={title:q.title,date:q.date,count:q.count,balances:b,people:p}
 if(q.id){check(g&&!g.deleted&&(admin||g.author===u)&&!used(r,g.id),'変更できない履歴です');Object.assign(g,rec);note='編集'}
 else{d.games.push({...rec,id,createdAt:now,author:u});note='収支登録'}
 note+=' '+q.date+' '+q.title;break}
 case 'delete':case 'restore':
 check(g&&(admin||g.author===u)&&!used(r,g.id),'変更できない履歴です')
 if(q.op==='delete'){g.deleted=true;note='削除'}else{delete g.deleted;note='復元'}note+=' '+g.date+' '+g.title;break
 case 'send':{
 amt();let {from,to,mode,only}=q;check(!only||typeof only==='string','対象が不正です')
 check(M.includes(from)&&M.includes(to)&&to!==u&&(!only||l.map.has(only)),'支払先を確認してください')
 let rec,col='payments'
 if(mode==='loan'||mode==='cross'){
 check(u===from,'本人のみ操作できます');col='repayments'
 rec={id,date,createdAt:now,from,to,amount:a,cancelled:false,targets:allocLoan(l,from,to,a,date)}
 if(mode==='cross'){rec.offset=true;rec.targets2=allocLoan(l,to,from,a,date)}
 }else{
 check(from===u?mode==='direct':['advance','assume'].includes(mode),'本人のみ操作できます')
 rec=makePayment(r,{date,id,debtor:from,creditor:to,payer:u,mode,amount:a,only})
 }
 w.push({id,by:u,to,col,record:rec});note=(mode==='cross'?'相殺申請':'支払申請')+' → '+to+' '+fmt(a)+'円';break}
 case 'accept':case 'reject':case 'withdraw':{
 let i=w.findIndex(x=>x.id===q.id),v=w[i];check(v&&(q.op==='withdraw'?v.by:v.to)===u,'操作できません')
 if(q.op==='accept'){v.record.receivedAt=now;d[v.col].push(v.record);note=v.record.offset?'相殺承認':'受取'}
 else note=q.op==='withdraw'?'申請取消':'差し戻し'
 note+=' '+v.by+' → '+v.to+' '+fmt(v.record.amount)+'円';w.splice(i,1);break}
 case 'offset':{let o=l.offers.find(x=>x.member===u);check(o,'相殺できません');d.offsets.push({id,date,createdAt:now,member:u,items:o.items,cancelled:false});note='相殺 '+fmt(o.amount)+'円';break}
 case 'undo':{
 let t=['payments','repayments','offsets'].includes(q.col)&&d[q.col].find(x=>x.id===q.id)
 check(t&&!t.cancelled&&u===(t.creditor||t.to||t.member),'受取人または相殺した本人のみ取消できます');t.cancelled=true;note='取消 '+(t.amount?fmt(t.amount)+'円':t.member);break}
 case 'reset':ok();check(!w.length&&q.confirm==='全削除','受取待ちまたは確認入力を確認してください');s.db=emptyDB();note='全データ削除';break
 case 'import':{
 ok();check(!w.length&&!d.games.length,'空の台帳にのみ読み込めます')
 let src=q.src,old=src.db||src
 check(!src.waiting?.length,'受取待ちのないバックアップを選んでください')
 let ns=src.members||Object.keys(old.games[0]?.balances||{})
 for(let n of ns)if(!M.includes(n))add(s,n)
 for(let t of old.games){t.people??=Object.keys(t.balances);check(t.people.every(n=>M.includes(n)),'参加者が不正です');t.balances={...z(),...t.balances}}
 if(old.version===4)old=migrate4(old)
 if(old.version===5)old=migrate5(old,q.modes)
 s.db=old;note='データ読込';break}
 default:throw Error('操作できません')
 }
 s.db.audit.push({at:now,label:u+'　'+note});ledger(validate(s.db));ledger(validate(reserved(s)));s.rev++
}
export {start,names,add,change,legal,check}

function migrate5(o,modes={}){check(o&&o.version===5&&Array.isArray(o.games)&&Array.isArray(o.payments),'旧データ形式が不正です');
return validate({version:6,games:o.games,offsets:o.offsets||[],repayments:[],payments:o.payments.map(p=>{const mode=p.payer===p.debtor?'direct':modes[p.id]||(p.cancelled?'assume':'');check(mode,'立替・引受の区分が未選択です');return {...p,mode}}),audit:[...(o.audit||[]),{at:Date.now(),label:'旧データから移行（立替・引受は選択に従う）'}]})}
function migrate4(o){check(o&&o.version===4&&Array.isArray(o.games)&&Array.isArray(o.payments),'旧データ形式が不正です');const L={edit:'履歴を編集',delete:'履歴を削除',cancelPayment:'精算を取消',migration:'旧データ移行'};
return migrate5({version:5,games:o.games,offsets:[],payments:o.payments.map(p=>({id:p.id,date:p.date,createdAt:p.createdAt,debtor:p.from,creditor:p.to,payer:p.from,amount:p.amount,debit:p.debit,credit:p.credit,cancelled:!!p.cancelled})),audit:(o.audit||[]).map(a=>({at:a.at,label:L[a.type]||'操作'}))})}
