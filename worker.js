import {start,add,change,legal,check} from './engine.js'
const key=()=>crypto.randomUUID()+crypto.randomUUID(), enc=new TextEncoder()
const hex=b=>Array.from(new Uint8Array(b),i=>i.toString(16).padStart(2,'0')).join('')
const hash=async t=>hex(await crypto.subtle.digest('SHA-256',enc.encode(t)))
async function derive(p,s){
 const k=await crypto.subtle.importKey('raw',enc.encode(p),'PBKDF2',false,['deriveBits'])
 return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(s),iterations:100000,hash:'SHA-256'},k,256))
}
function reply(data,cookie,status=200){
 let headers={'Cache-Control':'no-store'}
 if(cookie!==undefined)headers['Set-Cookie']='__Host-seisan='+cookie+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+(cookie?2592000:0)
 return Response.json(data,{headers,status})
}
export default {fetch(r,e){
 if(r.method!=='POST'||r.headers.get('Origin')!==new URL(r.url).origin||r.headers.get('Content-Type')!=='application/json')return reply({error:'アクセスできません'},undefined,403)
 return e.GROUP.get(e.GROUP.idFromName('home')).fetch(r)
}}
export class Group{
 constructor(ctx,env){
 this.ctx=ctx;this.env=env;this.sql=ctx.storage.sql
 this.sql.exec('CREATE TABLE IF NOT EXISTS data (i INTEGER PRIMARY KEY, part TEXT)')
 }
 async fetch(r){
 try{
 const q=await r.json(),token=await hash(r.headers.get('Cookie')?.match(/(?:^|; )__Host-seisan=([a-f0-9-]+)/)?.[1]||'')
 return await this.ctx.blockConcurrencyWhile(async()=>{
 try{
 let store=JSON.parse([...this.sql.exec('SELECT part FROM data ORDER BY i')].map(x=>x.part).join('')||'{"accounts":{},"sessions":{},"invites":{},"fails":{}}')
 let {accounts,sessions,invites,fails}=store,s=store.s,now=Date.now(),cookie,user=sessions[token]?.until>now?sessions[token].user:null
 const save=()=>{
 const str=JSON.stringify(store)
 this.ctx.storage.transactionSync(()=>{this.sql.exec('DELETE FROM data');for(let i=0;i<str.length;i+=60000){let end=i+60000;if(/[\uD800-\uDBFF]/.test(str[end-1]))end--;this.sql.exec('INSERT INTO data VALUES(?,?)',i,str.slice(i,end));i=end-60000}})
 }
 for(let list of [sessions,invites,fails])for(let k in list)if(list[k].until<now)delete list[k]
 if(q.op==='logout'){delete sessions[token];save();return reply({out:true},'')}
 if(['login','signup'].includes(q.op)){
 let n=q.name;legal(n)
 let f=fails[n]||{count:0,until:now+300000};check(f.count<8,'5分後に再試行してください')
 check(typeof q.password==='string'&&q.password.length>=4&&q.password.length<=128,'パスワードは4〜128文字です')
 if(q.op==='signup'){
 if(!s){store.s=s=start(n)}
 else{let h=await hash(q.code);check(invites[h]?.name===n&&!accounts[n],'招待が無効です');delete invites[h];if(!s.members.includes(n))add(s,n);s.rev++}
 let salt=key();accounts[n]={salt,pass:await derive(q.password,salt)}
 }else{
 let a=accounts[n];if(!a||await derive(q.password,a.salt)!==a.pass){if(a){f.count++;fails[n]=f;save()}return reply({error:'名前またはパスワードが違います'})}
 }
 delete fails[n];cookie=key();user=n;sessions[await hash(cookie)]={user,until:now+2592000000};save()
 }else if(!user)return reply({out:true,setup:!s})
 else if(q.op==='historyAuth'){return accounts[user]&&s?.members.includes(user)?reply({user}):reply({out:true},undefined,401)}
 else if(q.op==='state'){if(q.rev===s.rev&&q.user===user)return reply({same:true})}
 else{
 check(q.rev===s.rev&&q.user===user,'更新があります　開き直してください')
 if(q.op==='invite'){
 check(user===s.owner,'管理者のみ招待できます');legal(q.name);check(!accounts[q.name],'登録済みです')
 for(let k in invites)if(invites[k].name===q.name)delete invites[k]
 let code=key();invites[await hash(code)]={name:q.name,until:now+86400000};save();return reply({code})
 }
 change(s,user,q);save()
 }
 return reply({s,user,active:Object.keys(accounts)},cookie)
 }catch(e){return reply({error:e.message},undefined,400)}
 })
 }catch{return reply({error:'保存できませんでした'},undefined,500)}
 }
}
