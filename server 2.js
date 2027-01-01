// Render用: worker.js をそのまま Node で動かし、精算データは Firebase に保存する
import http from 'node:http'
import {readFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {initializeApp,cert} from 'firebase-admin/app'
import {getDatabase} from 'firebase-admin/database'
import {Group} from './worker.js'
import {createHistoryAPI} from './history-api.js'

initializeApp({
  credential:cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)),
  databaseURL:'https://yaniv2026-default-rtdb.asia-southeast1.firebasedatabase.app'
})
const ref=getDatabase().ref('seisanServer')

let parts=new Map(),dirty=false
const sql={exec(q,i,v){
  if(q.startsWith('SELECT'))return [...parts].sort((a,b)=>a[0]-b[0]).map(x=>({part:x[1]}))
  if(q.startsWith('DELETE')){parts.clear();dirty=true}
  if(q.startsWith('INSERT'))parts.set(i,v)
  return []
}}
const group=new Group({storage:{sql,transactionSync:f=>f()},blockConcurrencyWhile:f=>f()},process.env)

// 1件ずつ処理して、同時保存による上書きを防ぐ
let queue=Promise.resolve()
const api=req=>{
  const run=queue.then(async()=>{
    const saved=(await ref.get()).val()
    parts=new Map(saved?[[0,saved]]:[]);dirty=false
    const res=await group.fetch(req)
    if(dirty)await ref.set(sql.exec('SELECT').map(x=>x.part).join(''))
    return res
  })
  queue=run.catch(()=>{})
  return run
}

// 同じ精算アカウントの登録メンバーだけが、全員共通の終了済み履歴にアクセスできる。
const historyAPI=createHistoryAPI(getDatabase().ref('parentHistory/v1/entries'),async request=>{
  const auth=await api(new Request(new URL('/api',request.url),{method:'POST',headers:request.headers,body:JSON.stringify({op:'historyAuth'})}))
  if(!auth.ok)return null
  const x=await auth.json()
  return x.user||null
})
const root=path.dirname(fileURLToPath(import.meta.url))
// 公開するのはこの一覧のファイルだけ
const pages={'/rules.html':'rules.html','/rules.mp4':'rules.mp4','/rules.jpg':'rules.jpg','/rules.png':'rules.png','/newyear2027.html':'newyear2027.html','/':'index.html','/index.html':'index.html','/oya/':'oya.html','/oya/index.html':'oya.html',
  '/oya/yani-live-child':'child.html','/oya/yani-live-child.html':'child.html','/seisan/':'seisan.html',
  '/seisan/index.html':'seisan.html','/icon.png':'icon.png','/manifest.webmanifest':'manifest.webmanifest'}
const types={'.mp4':'video/mp4','.jpg':'image/jpeg','.html':'text/html; charset=utf-8','.png':'image/png','.webmanifest':'application/manifest+json'}

http.createServer(async(q,r)=>{
  r.setHeader('X-Content-Type-Options','nosniff')
  r.setHeader('Referrer-Policy','no-referrer')
  r.setHeader('Cache-Control','no-cache')
  try{
    const url=new URL('https://'+q.headers.host+q.url)
    if(url.pathname==='/api'||url.pathname==='/history-api'){
      let body=[],size=0
      for await(const c of q){size+=c.length;if(size>5e6){r.writeHead(413);return r.end()}body.push(c)}
      const req=new Request(url,{method:q.method,headers:q.headers,body:['GET','HEAD'].includes(q.method)?undefined:Buffer.concat(body)})
      // worker.js の入口と同じチェック
      const ok=q.method==='POST'&&q.headers.origin===url.origin&&q.headers['content-type']==='application/json'
      if(!ok){r.writeHead(403,{'Content-Type':'application/json'});return r.end('{"error":"アクセスできません"}')}
      const res=await (url.pathname==='/history-api'?historyAPI(req):api(req))
      r.writeHead(res.status,Object.fromEntries(res.headers))
      return r.end(await res.text())
    }
    const p=url.pathname
    if(p==='/oya'||p==='/seisan'){r.writeHead(301,{Location:p+'/'+url.search});return r.end()}
    if(!Object.hasOwn(pages,p))throw 0
    const file=path.join(root,pages[p])
    const data=await readFile(file)
    if(p.startsWith('/seisan/')){
      r.setHeader('X-Frame-Options','DENY')
      r.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
    }
    // iPhoneの動画再生には部分取得（Range）が必要
    const range=p.endsWith('.mp4')&&/^bytes=(\d*)-(\d*)$/.exec(q.headers.range||'')
    if(p.endsWith('.mp4'))r.setHeader('Accept-Ranges','bytes')
    if(range&&(range[1]||range[2])){
      const n=data.length,start=range[1]?Number(range[1]):Math.max(0,n-Number(range[2]))
      const end=range[1]&&range[2]?Math.min(Number(range[2]),n-1):n-1
      if(start>end){r.writeHead(416,{'Content-Range':'bytes */'+n});return r.end()}
      r.writeHead(206,{'Content-Type':'video/mp4','Content-Range':`bytes ${start}-${end}/${n}`,'Content-Length':end-start+1})
      return r.end(data.subarray(start,end+1))
    }
    r.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'})
    r.end(data)
  }catch(e){
    if(q.url.startsWith('/api')||q.url.startsWith('/history-api')){console.error(e);r.writeHead(500,{'Content-Type':'application/json'});r.end('{"error":"保存できませんでした"}')}
    else{r.writeHead(404);r.end('Not found')}
  }
}).listen(process.env.PORT||3000)
