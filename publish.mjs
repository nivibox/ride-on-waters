#!/usr/bin/env node
/** NiviPlay SDK v1, local runner and publisher. Node 24+, no third-party packages. */
import { deflateRawSync,crc32 } from 'node:zlib'
import { createServer } from 'node:http'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join,resolve } from 'node:path'
import { createHash,randomBytes } from 'node:crypto'

function sdkRuntime(){
  // The game lives in its own sandbox. The arcade's CSS cannot reach this document.
  if(typeof document!=='undefined' && window.navigator?.maxTouchPoints>0){
    const style=document.createElement('style')
    style.textContent=`
      :where(canvas,button,[data-niviplay-hold]) {
        -webkit-touch-callout:none;
        -webkit-user-select:none;
        user-select:none;
        -webkit-user-drag:none;
      }
      :where(canvas,[data-niviplay-hold]) { touch-action:none }
    `
    document.head.append(style)

    // iOS can still start the selection loupe during a stationary press.
    // Cancel its default gesture only on pointer-driven play surfaces.
    if(window.CSS?.supports('-webkit-touch-callout','none')){
      const protectHold=event=>{
        const target=event.target
        if(!event.cancelable || !target?.closest || target.isContentEditable ||
           target.closest('input,textarea,select,a[href]'))return
        const surface=target.closest('canvas,button,[data-niviplay-hold]')
        if(!surface)return
        const pointerPlay=surface.onpointerdown && surface.onpointerup && !surface.onclick
        if(pointerPlay || surface.hasAttribute('data-niviplay-hold'))event.preventDefault()
      }
      document.addEventListener('touchstart',protectHold,{capture:true,passive:false})
      document.addEventListener('selectstart',protectHold,true)
      document.addEventListener('contextmenu',protectHold,true)
    }
  }
  const {port1:port,port2} = new MessageChannel()
  const pending=new Map()
  let request=0,initialize,listeners,buffer,joined=false
  const ready=new Promise(resolve=>{initialize=resolve})
  async function rpc(method,data) {
    await ready
    return new Promise((resolve,reject)=>{
      const id=++request
      const timeout=setTimeout(()=>{pending.delete(id);reject(Error('NiviPlay timeout'))},20000)
      pending.set(id,res=>{clearTimeout(timeout);res.error?reject(Error(res.error)):resolve(res.value)})
      try {port.postMessage({id,method,data})} catch(err) {pending.delete(id);clearTimeout(timeout);reject(err)}
    })
  }
  port.onmessage=({data:m})=>{
    if(m.event==='ready') initialize(Object.freeze(m.value))
    else if(m.event && listeners){
      if(m.event==='end') joined=false
      const keys=listeners.get(m.event)
      if(keys?.size) for(const fn of keys) fn(m.value)
      else if(buffer.length<100) buffer.push(m)
    } else if(pending.has(m.id)) {
      const respond=pending.get(m.id)
      pending.delete(m.id)
      respond(m)
    }
  }
  async function join({room,queue}={}){
    const {mode,signedIn,queues}=await ready
    if((room||queue)&&!queues)throw Error('Refresh to use custom rooms')
    if(room!==undefined&&(typeof room!=='string'||!/^[A-Z0-9]{6,8}$/i.test(room)))throw Error('Invalid room code')
    if(queue!==undefined&&(typeof queue!=='string'||!/^[a-z0-9-]{1,24}$/.test(queue)))throw Error('Invalid game queue')
    if(mode!=='multiplayer'||!signedIn) throw Error('Choose multiplayer and sign in first')
    if(joined) throw Error('Room already open')
    joined=true
    listeners=new Map()
    buffer=[]
    let id
    try {id=(await rpc('join',{room:room?.toUpperCase(),queue})).id} catch(e){joined=false;throw e}
    const handlers=listeners
    return Object.freeze({
      id,
      on(event,callback){
        if(handlers!==listeners || typeof callback!=='function') throw Error('Invalid listener')
        const registered=handlers.get(event)||new Set()
        registered.add(callback)
        handlers.set(event,registered)
        const waiting=buffer.filter(m=>m.event===event)
        buffer=buffer.filter(m=>m.event!==event)
        for(const m of waiting) queueMicrotask(()=>callback(m.value))
        return ()=>registered.delete(callback)
      },
      send(data) {
        if(handlers!==listeners || !joined) return
        const raw=JSON.stringify(data)
        if(!raw || new TextEncoder().encode(raw).length>4096) throw Error('Use JSON messages up to 4096 bytes')
        port.postMessage({method:'send',data:raw})
      },
      leave(){if(handlers===listeners && joined) port.postMessage({method:'leave'})}
    })
  }
  window.NiviPlay=Object.freeze({ready,join,save:data=>rpc('save',data),load:()=>rpc('load')})
  window.parent.postMessage('niviplay-ready-v1','*',[port2])
}

function bridgeRuntime(){
  window.NiviPlayHost=(iframe,game,{mode,signedIn})=>{
    const origin=new URL(game.playUrl).origin
    let port,socket,closed=false,limited=0,last=Date.now()
    const send=response=>{if(!closed) port.postMessage(response)}
    const path=origin+'/api/progress/'+encodeURIComponent(game.slug)
    const key='np-save:'+game.slug
    const dataSize=data=>new TextEncoder().encode(data).byteLength
    async function operation({data:m}){
      if(!m || typeof m!=='object') return
      const {id,method,data}=m
      try {
        if(method==='send') {
          if(typeof data==='string' && dataSize(data)<=4096 && socket?.readyState===1) socket.send(data)
          return
        }
        if(method==='leave'){if(socket?.readyState===1) socket.send('leave');else socket?.close();return}
        if(!Number.isSafeInteger(id)) return
        if(method==='join'){
          if(mode!=='multiplayer' || !signedIn || socket) throw Error('Room unavailable')
          const url=new URL('/socket',origin)
          url.protocol=url.protocol==='https:'?'wss:':'ws:'
          url.searchParams.set('slug',game.slug)
          url.searchParams.set('version',game.version)
          if(data?.room!==undefined){
            if(typeof data.room!=='string'||!/^[A-Z0-9]{6,8}$/.test(data.room))throw Error('Invalid room code')
            url.searchParams.set('room',data.room)
          }
          if(data?.queue!==undefined){
            if(typeof data.queue!=='string'||!/^[a-z0-9-]{1,24}$/.test(data.queue))throw Error('Invalid game queue')
            url.searchParams.set('queue',data.queue)
          }
          socket=new WebSocket(url)
          let joined=false,ended=false
          socket.onmessage=e=>{
            const packet=JSON.parse(e.data)
            if(packet.event==='joined'){joined=true;send({id,value:packet.value})}
            else {if(packet.event==='end') ended=true;send(packet)}
          }
          socket.onclose=()=>{
            socket=null
            if(!joined) send({id,error:'Connection unavailable'})
            else if(!ended) send({event:'end'})
          }
          return
        }
        if(method!=='save' && method!=='load') return
        if(Date.now()-last>60000){limited=0;last=Date.now()}
        if(++limited>120) throw Error('Too many save operations')
        const writing=method==='save'
        const payload=writing?JSON.stringify({data}):undefined
        if(writing && (data===undefined || dataSize(payload)>65536)) throw Error('Use at most 64 KiB of JSON')
        let value
        if(signedIn) {
          const res=await fetch(path,{credentials:'include',signal:AbortSignal.timeout(15000),
            ...(writing?{method:'PUT',headers:{'Content-Type':'application/json'},body:payload}:{})})
          if(!res.ok) throw Error('Cloud save unavailable')
          value=writing?true:(await res.json()).data
        } else {
          if(writing){localStorage.setItem(key,payload);value=true}
          else value=JSON.parse(localStorage.getItem(key))?.data??null
        }
        send({id,value})
      } catch(e){send({id,error:e.message})}
    }
    function connect(e) {
      if(closed || port || e.source!==iframe.contentWindow || e.origin!=='null' ||
         e.data!=='niviplay-ready-v1' || e.ports.length!==1) return
      port=e.ports[0]
      port.onmessage=operation
      send({event:'ready',value:{mode,queues:true,signedIn}})
    }
    window.addEventListener('message',connect)
    return ()=>{closed=true;window.removeEventListener('message',connect);port?.close();socket?.close()}
  }
}

export const browserScripts={
  'sdk.js':'('+sdkRuntime.toString()+')()',
  'bridge.js':'('+bridgeRuntime.toString()+')()'
}

const assert=(condition,message)=>{if(!condition) throw Error(message)}
const MB=1024*1024
const mime={
  html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',json:'application/json',
  wasm:'application/wasm',png:'image/png',jpeg:'image/jpeg',jpg:'image/jpeg',webp:'image/webp',
  avif:'image/avif',gif:'image/gif',svg:'image/svg+xml',mp3:'audio/mpeg',ogg:'audio/ogg',
  wav:'audio/wav',m4a:'audio/mp4',mp4:'video/mp4',webm:'video/webm',woff2:'font/woff2',woff:'font/woff',
  ttf:'font/ttf',glb:'model/gltf-binary',gltf:'model/gltf+json',bin:'application/octet-stream',
  ico:'image/x-icon',pck:'application/octet-stream',pak:'application/octet-stream',ucas:'application/octet-stream',utoc:'application/octet-stream',
  data:'application/octet-stream',atlas:'text/plain',txt:'text/plain',ktx2:'image/ktx2'
}
export const type=name=>mime[name.split('.').at(-1).toLowerCase()]
export async function collect(dir,engine=false) {
  const files=new Map()
  let total=0
  async function visit(path) {
    const entries=await readdir(join(dir,path),{withFileTypes:true})
    for(const item of entries.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)) {
      if(item.name.startsWith('.')) continue
      if(engine && /\.(br|gz)$/i.test(item.name)) {
        assert((await stat(join(dir,path,item.name.slice(0,-3))).catch(()=>null))?.isFile(),'Export an uncompressed Web build. Missing plain copy of '+item.name)
        continue
      }
      const name=path+item.name
      assert(/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(item.name) && name.length<=240 && !item.isSymbolicLink(),'Use portable paths without spaces or symlinks: '+name)
      if(item.isDirectory()) {
        assert(item.name!=='node_modules','Upload the built game folder only')
        await visit(name+'/')
      } else {
        assert(item.isFile() && Object.hasOwn(mime,name.split('.').at(-1).toLowerCase()),'Unsupported file: '+name)
        const {size}=await stat(join(dir,name))
        total+=size
        if(engine) assert(files.size<998 && total<=512*MB && size<=256*MB,'Web build limit: 998 files, 256 MiB each, 512 MiB total')
        else assert(files.size<1000 && total<=96*MB && size<=32*MB,'Limit: 1000 files, 32 MiB each, 96 MiB expanded')
        files.set(name,await readFile(join(dir,name)))
      }
    }
  }
  await visit('')
  if(engine) return files
  return validateGame(files)
}
export function validateGame(files) {
  assert(files.get('index.html')?.toString().includes('/sdk.js'),'index.html must include /sdk.js')
  assert(files.get('manifest.json')?.length<=8192,'Require manifest.json up to 8 KiB')
  const m=JSON.parse(files.get('manifest.json').toString())
  assert(m.sdk===1 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(m.slug||'') && m.slug.length<=64 && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(m.version),'Check sdk, slug or version')
  for(const [field,max] of Object.entries({title:80,description:600,category:30}))
    assert(typeof m[field]==='string' && m[field].trim() && m[field].length<=max && !/[<>\x00-\x1f]/.test(m[field]),'Check '+field)
  for(const [field,values] of Object.entries({modes:['single','multiplayer'],devices:['mobile','web']}))
    assert(Array.isArray(m[field]) && m[field].length && new Set(m[field]).size===m[field].length && m[field].every(v=>values.includes(v)),'Check '+field)
  assert(m.modes.includes('multiplayer') ? Number.isInteger(m.maxPlayers) && m.maxPlayers>=2 && m.maxPlayers<=8 : m.maxPlayers===1,'Check maxPlayers')
  assert(files.get(m.cover)?.length && files.get(m.cover).length<=2*MB && /\.(jpg|jpeg|webp|png)$/.test(m.cover),'Supply a cover image up to 2 MiB')
  return {files,manifest:m}
}

export function zip(files){
  const blocks=[],central=[]
  let offset=0
  for(const [name,data] of files){
    const path=Buffer.from(name)
    const compressed=deflateRawSync(data)
    const header=Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20,4)
    header.writeUInt16LE(8,8)
    header.writeUInt16LE(33,12)
    header.writeUInt32LE(crc32(data),14)
    header.writeUInt32LE(compressed.length,18)
    header.writeUInt32LE(data.length,22)
    header.writeUInt16LE(path.length,26)
    blocks.push(header,path,compressed)
    const record=Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50)
    record.writeUInt16LE(20,4)
    header.copy(record,6,4)
    record.writeUInt32LE(offset,42)
    central.push(record,path)
    offset+=header.length+path.length+compressed.length
  }
  const end=Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(files.size,8)
  end.writeUInt16LE(files.size,10)
  end.writeUInt32LE(central.reduce((s,b)=>s+b.length,0),12)
  end.writeUInt32LE(offset,16)
  const result=Buffer.concat([...blocks,...central,end])
  assert(result.length<=32*MB,'ZIP exceeds 32 MiB')
  return result
}

function previewHost() {
  const m=JSON.parse(document.getElementById('project').textContent)
  document.title='Preview · '+m.title
  document.querySelector('strong').textContent=m.title
  const query=new URLSearchParams(location.search)
  const mode=m.modes.includes(query.get('mode'))?query.get('mode'):m.modes[0]
  const mobile=query.get('size')==='mobile'
  for(const option of m.modes){
    const a=document.createElement('a')
    a.href='?mode='+option+(mobile?'&size=mobile':'')
    a.textContent=option==='single'?'Solo':'Multiplayer'
    if(option===mode) a.className='selected'
    document.querySelector('nav').append(a)
  }
  const flip=document.querySelector('#size')
  flip.href='?mode='+mode+(mobile?'':'&size=mobile')
  flip.textContent=mobile?'Desktop size':'Phone size'
  const frames=[],players=[]
  const count=mode==='multiplayer'?m.maxPlayers:1
  let seq=0,started=false,ended=false,matchKey=null
  function broadcast(data) {players.forEach(p=>p.postMessage(data))}
  window.addEventListener('message',e=>{
    const slot=frames.findIndex(f=>f.contentWindow===e.source)
    if(slot===-1 || e.origin!=='null' || e.data!=='niviplay-ready-v1' || !e.ports[0]) return
    const port=e.ports[0]
    const key='local:'+m.slug+':'+slot
    port.onmessage=({data:{id,method,data}})=>{
      try{
        if(method==='save'){
          const body=JSON.stringify({data})
          if(new TextEncoder().encode(body).length>65536) throw Error('Save exceeds 64 KiB')
          localStorage.setItem(key,body)
          port.postMessage({id,value:true})
        } else if(method==='load') {
          port.postMessage({id,value:JSON.parse(localStorage.getItem(key))?.data??null})
        } else if(method==='join' && mode==='multiplayer'){
          if(ended) throw Error('Reload to rematch')
          const key=JSON.stringify([data?.queue||'',data?.room||''])
          if(matchKey!==null&&matchKey!==key)throw Error('Select the same room and mode in each frame')
          matchKey=key
          players[slot]=port
          port.postMessage({id,value:{id:slot}})
          if(players.filter(Boolean).length===count && !started) {
            started=true
            broadcast({event:'start',value:{seed:Math.floor(Math.random()*2147483648),players:count}})
          }
        } else if(method==='send' && started && !ended){
          broadcast({event:'message',value:{from:slot,data:JSON.parse(data),seq:++seq}})
        } else if(method==='leave' && !ended){
          ended=true
          broadcast({event:'end'})
        }
      }catch(err){port.postMessage({id,error:err.message})}
    }
    port.postMessage({event:'ready',value:{mode,queues:true,signedIn:mode==='multiplayer'}})
  })
  for(let i=0;i<count;i++){
    const f=document.createElement('iframe')
    f.title='Player '+(i+1)
    f.setAttribute('sandbox','allow-scripts allow-pointer-lock')
    f.allow='fullscreen; gamepad; autoplay'
    if(mobile) f.className='mobile'
    frames.push(f)
    f.src='./files/index.html'
    document.querySelector('main').append(f)
  }
}
export function preview({files,manifest},port=4317) {
  const base='/'+randomBytes(9).toString('hex')+'/'
  const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<style>*{box-sizing:border-box}body{background:#0b0c16;color:white;font:15px system-ui;margin:0}header,nav,main{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px}header{justify-content:space-between;background:#14152c;padding:8px 3vw}strong{font-size:20px}a{padding:9px 14px;border:1px solid #54516e;border-radius:16px;color:#d7d3ff;text-decoration:none}.selected{background:#acfe7b;color:#201e34}main{justify-content:center}iframe{border:none;flex:1 1 40%;height:calc(100dvh - 112px);min-width:min(100%,320px);border-radius:15px}.mobile{flex:0 1 390px;height:844px}</style>'+
    '<header><strong></strong><nav></nav><a id="size"></a>Local preview • offline saves</header><main></main>'+
    '<script type="application/json" id="project">'+JSON.stringify(manifest).replaceAll('<','\\u003c')+'</script>'+
    '<script>('+previewHost.toString()+')()</script></html>'
  const server=createServer((req,res)=>{
    const origin='http://127.0.0.1:'+server.address().port
    const name=req.url.split('?')[0]
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    if(req.headers.host!==origin.slice(7) || req.method!=='GET') return res.writeHead(403).end()
    if(name===base) return res.writeHead(200,{'content-type':'text/html; charset=utf-8','content-security-policy':"frame-ancestors 'none'"}).end(html)
    res.setHeader('Access-Control-Allow-Origin','*')
    if(name==='/sdk.js') return res.writeHead(200,{'content-type':'text/javascript'}).end(browserScripts['sdk.js'])
    const path=base+'files/'
    if(!name.startsWith(path) || !files.has(name.slice(path.length))) return res.writeHead(404).end()
    const src=origin+path
    const file=name.slice(path.length)
    res.setHeader('Content-Security-Policy',[
      'sandbox allow-scripts allow-pointer-lock',"default-src 'none'",
      "script-src 'unsafe-inline' 'wasm-unsafe-eval' "+src+' '+origin+'/sdk.js',
      "style-src 'unsafe-inline' "+src,'img-src data: blob: '+src,
      'font-src data: '+src,'media-src blob: '+src,'connect-src '+src,"worker-src blob: "+src,
      "base-uri 'none'","form-action 'none'",'frame-ancestors '+origin
    ].join('; '))
    res.writeHead(200,{'content-type':type(file)}).end(files.get(file))
  })
  server.listen(port,'127.0.0.1',()=>console.log('Play locally: http://127.0.0.1:'+server.address().port+base))
  return server
}

async function publish(bytes,manifest,sandbox){
  const authority='https://api.niviplay.com'
  const api=sandbox?'https://sandbox-api.niviplay.com':authority
  const {NIVIPLAY_TOKEN:token,NIVIPLAY_EMAIL:email,NIVIPLAY_PASSWORD:password}=process.env
  const headers={'content-type':'application/zip'}
  if(token) headers.authorization='Bearer '+token
  else{
    assert(email && password,'Set NIVIPLAY_TOKEN (1-hour upload token) or NIVIPLAY_EMAIL and NIVIPLAY_PASSWORD in your private environment.')
    const login=await fetch(authority+'/api/creator/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password}),redirect:'error'})
    assert(login.ok,'Unable to sign in. Check NiviPlay developer credentials.')
    assert((await login.json()).creator?.mustChangePassword===false,'Set your own password at https://developer.niviplay.com first. Then use a new upload token.')
    const pair=login.headers.get('set-cookie')?.split(';')[0]
    assert(pair && pair.includes('np_creator='),'No creator session')
    headers.cookie=pair
  }
  if(sandbox) {
    const grant=await fetch(authority+'/api/creator/sandbox-token',{method:'POST',
      headers:{...headers,'content-type':'application/json'},body:'{}',redirect:'error'})
    assert(grant.ok,'Unable to authorize a sandbox upload. Get a new token from the Developer Portal.')
    const {token}=await grant.json()
    delete headers.cookie
    headers.authorization='Bearer '+token
  }
  const result=await fetch(api+'/api/creator/publish',{method:'POST',headers,body:bytes,redirect:'error',signal:AbortSignal.timeout(180000)})
  const info=await result.json().catch(()=>({}))
  assert(result.ok,info.error||'Publish failed, HTTP '+result.status)
  assert(info.published,'Uploaded but still hidden. Open the Developer Portal to make this game visible.')
  const live=await fetch(api+'/api/games/'+manifest.slug)
  assert(live.ok && (await live.json()).version===manifest.version,'Upload returned but listing verification failed.')
  const document=await fetch(info.playUrl,{redirect:'error'})
  assert(document.ok,'Game page did not load after upload.')
  console.log('Verified '+manifest.slug+' v'+manifest.version+' at '+(sandbox?'https://sandbox.niviplay.com':'https://niviplay.com')+'/?game='+manifest.slug)
}

// The MCP client keeps its OAuth grant. This runner only receives a single-use
// upload ID, bound to the exact digest of the tested archive by the server.
export async function stageUpload(bytes,id){
  assert(/^[\w-]{43}$/.test(id),'Use the upload ID from prepare_game_upload')
  const response=await fetch('https://api.niviplay.com/mcp/upload',{
    method:'POST',headers:{'content-type':'application/zip','x-niviplay-upload':id},
    body:bytes,redirect:'error',signal:AbortSignal.timeout(120000)
  })
  const result=await response.json().catch(()=>({}))
  assert(response.ok && result.staged && result.sha256===createHash('sha256').update(bytes).digest('hex'),
    result.error||'The server did not confirm staging. Check the connected app and upload ID.')
  return result
}

async function main(){
  const [command,folder,...options]=process.argv.slice(2)
  assert(['preview','check','publish','stage'].includes(command) && folder,'Usage: node publish.mjs check|preview|publish|stage <built-game-dir> [--confirm-production | --sandbox | upload-id]')
  const game=await collect(resolve(folder))
  const bytes=zip(game.files)
  console.log(game.manifest.slug+' v'+game.manifest.version+' • '+game.files.size+' files • '+bytes.length+' bytes zipped')
  console.log('SHA-256 '+createHash('sha256').update(bytes).digest('hex'))
  if(command==='stage'){
    assert(options.length===1,'Use node publish.mjs stage ./game <upload-id>')
    const result=await stageUpload(bytes,options[0])
    console.log('Staged privately until '+result.expiresAt+'. Only the connected app can publish this upload.')
  }
  if(command==='preview') preview(game,Number(process.env.PREVIEW_PORT??4317))
  if(command==='publish') {
    assert(options.length===1 && ['--confirm-production','--sandbox'].includes(options[0]),'Choose --sandbox or, after the creator explicitly approves, --confirm-production')
    await publish(bytes,game.manifest,options[0]==='--sandbox')
  }
}
if(import.meta.main) main().catch(err=>{console.error(err.message);process.exitCode=1})
