// 終了済み親機履歴専用。精算の認証を再利用し、データは別のFirebaseパスで保管する。
const idOK = id => typeof id === 'string' && /^[1-9][0-9]{0,15}$/.test(id) && Number.isSafeInteger(Number(id))
const iso = s => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s) && Number.isFinite(Date.parse(s))
export function historyVersion(x){
  let v=String(x.endedAt||x.startedAt||'')
  for(const t of [x.updatedAt,x.archivedAt,...(Array.isArray(x.edits)?x.edits.map(e=>e?.at):[])])if(iso(t)&&t>v)v=t
  return v
}
function invalid(){throw new Error('履歴データの形式を確認してください')}
function normalize(row){
  if(!row||!idOK(row.id))invalid()
  if(row.deleted===true)return {id:row.id,deleted:true}
  if(typeof row.data!=='string'||Buffer.byteLength(row.data)>4_000_000)invalid()
  let x;try{x=JSON.parse(row.data)}catch{invalid()}
  if(!x||typeof x!=='object'||!Number.isSafeInteger(x.id)||String(x.id)!==row.id||!iso(x.endedAt)||!['money','drinks','record'].includes(x.mode)||!Array.isArray(x.players)||!x.players.length||!Array.isArray(x.rounds))invalid()
  if(!x.players.every(p=>p&&p.id!=null&&typeof p.name==='string')||!x.rounds.every(r=>r&&Array.isArray(r.deltas)))invalid()
  // 進行中・再開用スナップショットは共有しない
  if(x.savedSnap||x.liveRev!=null)invalid()
  const version=historyVersion(x);if(!iso(version))invalid()
  return {id:row.id,version,deleted:false,data:row.data}
}
const meta=v=>v?.deleted===true?{deleted:true,version:v.version}:{deleted:false,version:v.version}
const json=(x,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'no-store'}})
export function createHistoryAPI(ref,authorize){
  return async request=>{
    if(request.method!=='POST'||request.headers.get('Origin')!==new URL(request.url).origin||request.headers.get('content-type')!=='application/json')return json({error:'アクセスできません'},403)
    try{
      const user=await authorize(request)
      if(!user)return json({out:true},401)
      const q=await request.json()
      if(q.op==='list'){
        const all=(await ref.get()).val()||{}
        const entries={}
        for(const [key,row] of Object.entries(all))if(key.startsWith('g')&&idOK(key.slice(1))&&row&&iso(row.version))entries[key.slice(1)]=meta(row)
        return json({entries,user})
      }
      if(q.op==='read'){
        if(!Array.isArray(q.ids)||q.ids.length>30||!q.ids.every(idOK))invalid()
        const rows=await Promise.all([...new Set(q.ids)].map(async id=>{
          const v=(await ref.child('g'+id).get()).val()
          return v?{id,...v}:null
        }))
        return json({rows:rows.filter(Boolean)})
      }
      if(q.op==='write'){
        if(!Array.isArray(q.rows)||!q.rows.length||q.rows.length>30)invalid()
        const rows=q.rows.map(normalize)
        if(new Set(rows.map(r=>r.id)).size!==rows.length)invalid()
        const entries={}
        for(const row of rows){
          // 端末がオフラインだった場合も、削除済み履歴を再登録させない。
          // 同一IDの更新はFirebaseのトランザクションで競合を防止する。
          const result=await ref.child('g'+row.id).transaction(current=>{
            if(current?.deleted===true)return current
            if(row.deleted)return {deleted:true,version:new Date().toISOString()}
            if(current&&current.version>=row.version)return current
            return {deleted:false,version:row.version,data:row.data}
          },undefined,false)
          const v=result.snapshot.val()
          if(!v)throw new Error('共有履歴の保存に失敗しました')
          entries[row.id]=meta(v)
        }
        return json({entries})
      }
      return json({error:'操作が見つかりません'},400)
    }catch(e){
      return json({error:e?.message==='履歴データの形式を確認してください'?e.message:'共有履歴を同期できませんでした'},e?.message==='履歴データの形式を確認してください'?400:503)
    }
  }
}
