import {handleContact} from './contact.mjs';
import {handleBookings} from './bookings.mjs';
import {handleES} from './es.mjs';
import {handleFiles} from './files.mjs';
import {readData, readUpdateState, updateRequest} from './refresh.mjs';
import {catalog} from './catalog.mjs';
import {updatePublicKey} from './update-public-key.mjs';
import {publicAssets} from './assets.mjs';

const companies = new Set(catalog.companies);
const aliases = {'/':'/index.html','/compare':'/compare.html','/diagnosis':'/diagnosis.html','/es':'/es.html','/privacy':'/privacy.html'};
const offlineAssets = new Set([
  '/index.html','/compare.html','/diagnosis.html','/diagnosis.js','/diagnosis.css','/style.css','/mobile.css','/compare.css','/app.js','/compare.js','/pwa.js','/pwa.css',
  '/booking-calendar.js','/booking-calendar.css','/booking-editor.css','/booking-attachments.css',
  '/icon.svg','/planner.webp','/manifest.webmanifest','/icon-192.png','/icon-512.png','/icon-maskable-512.png','/apple-touch-icon.png'
]);
const enc = new TextEncoder();
let verificationKey;

function platformUser(request) {
  const id = request.headers.get('oai-authenticated-user-id');
  if (!id) return null;
  const email = request.headers.get('oai-authenticated-user-email') || '';
  let name = request.headers.get('oai-authenticated-user-full-name') || '';
  if (name && request.headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8') {
    try { name = decodeURIComponent(name); } catch { name = ''; }
  }
  return {id,email,name:name || email || 'ログイン中のアカウント'};
}
function error(status,message) {
  return Response.json({error:message},{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
function from64(text) { return Uint8Array.from(atob(text), c => c.charCodeAt(0)); }
async function approvedUpdate(request) {
  const now = request.headers.get('X-Senko-Time') || '';
  const sig = request.headers.get('X-Senko-Signature') || '';
  if (!/^\d{10}$/.test(now) || Math.abs(Date.now()/1000 - Number(now))>300 || !/^[A-Za-z0-9+/]{86}==$/.test(sig)) return null;
  if (!request.body || Number(request.headers.get('Content-Length') || 0)>262144) return null;
  const chunks=[], reader=request.body.getReader();
  let size=0;
  while (true) {
    const {done,value} = await reader.read(); if (done) break;
    size += value.length;
    if (size>262144) {await reader.cancel();return null;}
    chunks.push(value);
  }
  const bytes=new Uint8Array(size);
  let i=0; for(const chunk of chunks){bytes.set(chunk,i);i+=chunk.length;}
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const hex=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
  const message=['senko-techo:update:v1',now,'POST','/api/updates',hex].join('\n');
  verificationKey ??= crypto.subtle.importKey('raw',from64(updatePublicKey),{name:'Ed25519'},false,['verify']);
  if (!await crypto.subtle.verify('Ed25519',await verificationKey,from64(sig),enc.encode(message))) return null;
  return new Request(request.url,{method:'POST',headers:{'Content-Type':'application/json'},body:bytes});
}
export default {
  async fetch(request, env) {
    const rawUrl = new URL(request.url);
    const path = rawUrl.pathname.replace(/\/+$/,'') || '/';
    try {
      if (path === '/api/contact') return await handleContact(request,env.DB);
      if (path === '/api/bookings' || path.startsWith('/api/bookings/')) {
        return await handleBookings(request,env,platformUser(request),companies);
      }
      if (path === '/api/es-files' || path.startsWith('/api/es-files/')) {
        return await handleFiles(request,env,platformUser(request),companies);
      }
      if (path === '/api/me' || path === '/api/es' || path.startsWith('/api/es/')) {
        return await handleES(request,env,platformUser(request),companies);
      }
      if (path === '/api/updates') {
        if (request.method === 'GET') return await readUpdateState(env);
        if (request.method !== 'POST') return error(405,'この操作は利用できません。');
        const validated=await approvedUpdate(request);
        return validated ? await updateRequest(validated,env) : error(403,'更新の認証を確認できませんでした。');
      }
      if (!['GET','HEAD'].includes(request.method)) return error(405,'この操作は利用できません。');
      const file = Object.hasOwn(aliases,path) ? aliases[path] : path;
      const asset=Object.hasOwn(publicAssets,file) && publicAssets[file];
      if (!asset) return error(404,'ページが見つかりません。');
      if (request.method==='GET' && (file==='/data.json' || file==='/comparison-data.json')) {
        const snapshot=await readData(file==='/data.json'?'directory':'comparison',env,asset.content);
        if(snapshot.ok){
          snapshot.headers.set('X-Senko-Offline','public-v1');
          snapshot.headers.set('Cache-Control','no-cache');
        }
        return snapshot;
      }
      return new Response(request.method==='HEAD'?null:(asset.binary?from64(asset.content):asset.content),{headers:{
        'Content-Type':asset.mime,'Cache-Control':file.startsWith('/es')?'private, no-store':/\.(svg|webp|png)$/.test(file)?'public, max-age=86400':'no-cache',
        ...(offlineAssets.has(file)?{'X-Senko-Offline':'public-v1'}:{}),
        ...(file==='/sw.js'?{'Service-Worker-Allowed':'/'}:{}),
        'X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'same-origin','X-Content-Type-Options':'nosniff'
      }});
    } catch {
      return error(503,'データに接続できませんでした。時間をおいてもう一度お試しください。');
    }
  }
};
