// Render用: worker.js をそのまま Node で動かし、精算データは Firebase に保存する
import http from 'node:http'
import {readFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {initializeApp,cert} from 'firebase-admin/app'
import {getDatabase} from 'firebase-admin/database'
import {Group} from './worker.js'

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

const root=path.dirname(fileURLToPath(import.meta.url))
// 公開するのはこの一覧のファイルだけ
const pages={'/':'index.html','/index.html':'index.html','/oya/':'oya.html','/oya/index.html':'oya.html',
  '/oya/yani-live-child':'child.html','/oya/yani-live-child.html':'child.html','/seisan/':'seisan.html',
  '/seisan/index.html':'seisan.html','/icon.png':'icon.png','/manifest.webmanifest':'manifest.webmanifest'}
const types={'.html':'text/html; charset=utf-8','.png':'image/png','.webmanifest':'application/manifest+json'}

http.createServer(async(q,r)=>{
  r.setHeader('X-Content-Type-Options','nosniff')
  r.setHeader('Referrer-Policy','no-referrer')
  r.setHeader('Cache-Control','no-cache')
  try{
    const url=new URL('https://'+q.headers.host+q.url)
    if(url.pathname==='/api'){
      let body=[],size=0
      for await(const c of q){size+=c.length;if(size>5e6){r.writeHead(413);return r.end()}body.push(c)}
      const req=new Request(url,{method:q.method,headers:q.headers,body:['GET','HEAD'].includes(q.method)?undefined:Buffer.concat(body)})
      // worker.js の入口と同じチェック
      const ok=q.method==='POST'&&q.headers.origin===url.origin&&q.headers['content-type']==='application/json'
      if(!ok){r.writeHead(403,{'Content-Type':'application/json'});return r.end('{"error":"アクセスできません"}')}
      const res=await api(req)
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
    r.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'})
    r.end(data)
  }catch(e){
    if(q.url.startsWith('/api')){console.error(e);r.writeHead(500,{'Content-Type':'application/json'});r.end('{"error":"保存できませんでした"}')}
    else{r.writeHead(404);r.end('Not found')}
  }
}).listen(process.env.PORT||3000)
