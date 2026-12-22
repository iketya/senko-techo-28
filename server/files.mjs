const FILE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FILE_MAX_BYTES = 5 * 1024 * 1024;
const FILE_MAX_COUNT = 30;
const FILE_STALE_MS = 30 * 60 * 1000;
const FILE_PDF = 'application/pdf';
const FILE_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const FILE_FIELDS = 'id,company_id AS companyId,filename,size,created_at AS createdAt';
const FILE_HEADERS = {'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};

function filesJson(value,status=200,headers={}) {
  return new Response(JSON.stringify(value),{status,headers:{...FILE_HEADERS,'Content-Type':'application/json; charset=utf-8',...headers}});
}

class FilesError extends Error {
  constructor(status,code,message) { super(message); this.status=status; this.code=code; }
}
function filesError(status,code,message) { return filesJson({error:message,message,code},status); }
function filesNotFound() { return filesError(404,'not_found','ファイルが見つかりませんでした。'); }
function filesPublic(row) {
  return {id:row.id,companyId:row.companyId,filename:row.filename,size:row.size,createdAt:row.createdAt};
}
const filesObjectKey = id => 'es-files/' + id;
const filesNow = () => new Date().toISOString();
function filesOrigin(request,origin) {
  const supplied=request.headers.get('Origin');
  return supplied === null ? request.headers.get('Sec-Fetch-Site')==='same-origin' : supplied===origin;
}

function filesUploadInfo(request, url, companyIds) {
  const key=request.headers.get('Idempotency-Key');
  if (!key || !FILE_UUID.test(key)) throw new FilesError(400,'invalid_key','保存用の識別子を確認してください。');
  const companyId=url.searchParams.get('company') || null;
  if (companyId && !companyIds.has(companyId)) throw new FilesError(400,'invalid_company','保存先の企業を選んでください。');
  const type=request.headers.get('Content-Type')?.toLowerCase().trim();
  if (type!==FILE_PDF && type!==FILE_DOCX) throw new FilesError(415,'unsupported_type','PDFまたはDOCXのファイルを選んでください。');
  let name;
  try { name=decodeURIComponent(request.headers.get('X-ES-Filename') || '').normalize('NFC'); }
  catch { throw new FilesError(400,'invalid_filename','ファイル名を読み取れませんでした。'); }
  if (!name.trim() || Array.from(name).length>180 || /[\/\\\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(name) ||
      !name.toLowerCase().endsWith(type===FILE_PDF ? '.pdf' : '.docx'))
    throw new FilesError(400,'invalid_filename','PDFまたはDOCXのファイル名を確認してください（180文字以内）。');
  return {key:key.toLowerCase(),companyId,type,name};
}

async function filesReadBody(request) {
  if (Number(request.headers.get('Content-Length'))>FILE_MAX_BYTES)
    throw new FilesError(413,'too_large','ファイルの上限は5MBです。');
  if (!request.body) throw new FilesError(400,'empty','ファイルが空です。');
  const reader=request.body.getReader();
  const buffer=new Uint8Array(FILE_MAX_BYTES);
  let size=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      if (size+value.byteLength>FILE_MAX_BYTES) {
        await reader.cancel();
        throw new FilesError(413,'too_large','ファイルの上限は5MBです。');
      }
      buffer.set(value,size);
      size+=value.byteLength;
    }
  } finally { reader.releaseLock(); }
  if (!size) throw new FilesError(400,'empty','ファイルが空です。');
  return buffer.subarray(0,size);
}

function filesIsDocx(bytes) {
  if (bytes.length<22) return false;
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u16=i=>view.getUint16(i,true), u32=i=>view.getUint32(i,true);
  if (u32(0)!==0x04034b50) return false;
  // Check the ZIP directory without unpacking user-provided files.
  let end=-1;
  const min=Math.max(0,bytes.length-65557);
  for (let i=bytes.length-22;i>=min;i--) {
    if (u32(i)===0x06054b50 && i+22+u16(i+20)===bytes.length) { end=i;break; }
  }
  if (end<0 || u16(end+4)!==0 || u16(end+6)!==0) return false;
  const count=u16(end+10), start=u32(end+16);
  if (start+u32(end+12)>end) return false;
  let pos=start, types=false, word=false;
  const decoder=new TextDecoder();
  for (let i=0;i<count;i++) {
    if (pos+46>end || u32(pos)!==0x02014b50) return false;
    const nameLength=u16(pos+28);
    const next=pos+46+nameLength+u16(pos+30)+u16(pos+32);
    if (next>end) return false;
    const name=decoder.decode(bytes.subarray(pos+46,pos+46+nameLength));
    if (name==='[Content_Types].xml') types=true;
    if (name==='word/document.xml') word=true;
    if (name.toLowerCase()==='word/vbaproject.bin') return false;
    pos=next;
  }
  return types && word;
}

async function filesFinishRemove(env, row) {
  await env.BUCKET.delete(filesObjectKey(row.id));
  await env.DB.prepare(`
    UPDATE es_files SET state='removed', digest=NULL, company_id=NULL, filename=NULL, media_type=NULL, size=0, touched_at=?
    WHERE owner_id=? AND id=? AND state='removing'
  `).bind(filesNow(),row.owner_id,row.id).run();
}

// Use the same recovery on a later authenticated request or an unattended maintenance run.
export async function sweepExpiredFiles(env, ownerId=null) {
  const where=ownerId===null ? '' : ' AND owner_id=?';
  const limit=ownerId===null ? 60 : FILE_MAX_COUNT;
  const stale=new Date(Date.now()-FILE_STALE_MS).toISOString();
  const filter=[stale,...(ownerId===null ? [] : [ownerId]),limit];
  const {results}=await env.DB.prepare(`
    SELECT id, owner_id FROM es_files WHERE (state='removing' OR (state='pending' AND touched_at<?))${where}
    ORDER BY touched_at ASC LIMIT ?
  `).bind(...filter).all();
  for (const row of results) {
    const locked=await env.DB.prepare(`
      UPDATE es_files SET state='removing', touched_at=? WHERE owner_id=? AND id=?
      AND (state='removing' OR (state='pending' AND touched_at<?)) RETURNING id
    `).bind(filesNow(),row.owner_id,row.id,stale).first();
    if (locked) await filesFinishRemove(env,row);
  }
}

async function filesUpload(req, env, user, companyIds, url) {
  const info=filesUploadInfo(req,url,companyIds);
  const bytes=await filesReadBody(req);
  if (info.type===FILE_PDF ? !/^%PDF-[12]\.\d/.test(new TextDecoder().decode(bytes.subarray(0,8))) : !filesIsDocx(bytes))
    return filesError(415,'invalid_file','ファイルの内容と拡張子が一致しません。');
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const digest=Array.from(hash,x=>x.toString(16).padStart(2,'0')).join('');
  // Reserve quota in the INSERT itself: concurrent uploads cannot reserve the last slot twice.
  const time=filesNow();
  let row=await env.DB.prepare(`
    INSERT INTO es_files(id,owner_id,create_key,digest,company_id,filename,media_type,size,state,created_at,touched_at)
    SELECT ?,?,?,?,?,?,?,?,'pending',?,? WHERE
      (SELECT COUNT(*) FROM es_files WHERE owner_id=? AND state IN ('pending','ready','removing')) < ?
    ON CONFLICT(owner_id,create_key) DO NOTHING
    RETURNING ${FILE_FIELDS}, digest, media_type, state
  `).bind(crypto.randomUUID(),user.id,info.key,digest,info.companyId,info.name,info.type,bytes.byteLength,time,time,user.id,FILE_MAX_COUNT).first();
  if (!row) {
    row=await env.DB.prepare(`SELECT ${FILE_FIELDS},digest,media_type,state FROM es_files WHERE owner_id=? AND create_key=?`)
      .bind(user.id,info.key).first();
    if (!row) return filesError(409,'quota','保存できるファイルは30件までです。');
    if (row.state==='removed' || row.state==='removing' || row.digest!==digest || row.filename!==info.name ||
        row.companyId!==info.companyId || row.media_type!==info.type)
      return filesError(409,'conflict','同じ保存操作の内容が異なるか、このファイルはすでに削除されています。');
    if (row.state==='ready') return filesJson({file:filesPublic(row)});
    await env.DB.prepare("UPDATE es_files SET touched_at=? WHERE owner_id=? AND id=? AND state='pending'").bind(time,user.id,row.id).run();
  }
  // All writers for the same key upload identical bytes, even when retrying after interruption.
  await env.BUCKET.put(filesObjectKey(row.id),bytes,{httpMetadata:{contentType:info.type}});
  const ready=await env.DB.prepare(`UPDATE es_files SET state='ready',touched_at=? WHERE owner_id=? AND id=? AND state='pending' RETURNING ${FILE_FIELDS}`)
    .bind(filesNow(),user.id,row.id).first();
  if (ready) return filesJson({file:filesPublic(ready)},201);
  const check=await env.DB.prepare(`SELECT ${FILE_FIELDS},state FROM es_files WHERE owner_id=? AND id=?`).bind(user.id,row.id).first();
  if (check?.state==='ready') return filesJson({file:filesPublic(check)});
  await env.BUCKET.delete(filesObjectKey(row.id));
  return filesError(409,'conflict','このファイルの保存操作は終了しています。');
}

async function filesDownload(env, ownerId, id) {
  const row=await env.DB.prepare("SELECT filename,media_type,size FROM es_files WHERE owner_id=? AND id=? AND state='ready'").bind(ownerId,id).first();
  if (!row) return filesNotFound();
  const object=await env.BUCKET.get(filesObjectKey(id));
  if (!object) return filesError(503,'storage_unavailable','現在ダウンロードできません。もう一度お試しください。');
  const encoded=encodeURIComponent(row.filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
  const extension=row.media_type===FILE_PDF ? 'pdf':'docx';
  return new Response(object.body,{headers:{...FILE_HEADERS,'Content-Type':row.media_type,'Content-Length':String(row.size),
    'Content-Disposition':`attachment; filename="ES-${id}.${extension}"; filename*=UTF-8''${encoded}`,
    'Content-Security-Policy':"sandbox; default-src 'none'"}});
}

async function filesDelete(env,ownerId,id) {
  const row=await env.DB.prepare(`
    UPDATE es_files SET state='removing',touched_at=? WHERE owner_id=? AND id=? AND state IN ('ready','removing')
    RETURNING owner_id,id
  `).bind(filesNow(),ownerId,id).first();
  if (!row) {
    const done=await env.DB.prepare("SELECT id FROM es_files WHERE owner_id=? AND id=? AND state='removed'").bind(ownerId,id).first();
    return done ? filesJson({ok:true}) : filesNotFound();
  }
  await filesFinishRemove(env,row);
  return filesJson({ok:true});
}

export async function handleFiles(request,env,user,companyIds) {
  const url=new URL(request.url), path=url.pathname.replace(/\/$/,'');
  const parts=path.split('/');
  if (parts[1]!=='api' || parts[2]!=='es-files' || parts.length>5 ||
      (parts.length>=4 && !FILE_UUID.test(parts[3])) || (parts.length===5 && parts[4]!=='download')) return filesNotFound();
  if (typeof user?.id!=='string' || !user.id) return filesError(401,'unauthorized','ファイルの利用にはログインが必要です。');
  const allow = parts.length===3 ? ['GET','POST'] : parts.length===4 ? ['DELETE'] : ['GET'];
  if (!allow.includes(request.method)) return filesJson({error:'この操作には対応していません。',code:'method_not_allowed'},405,{Allow:allow.join(', ')});
  if (request.method!=='GET' && !filesOrigin(request,url.origin)) return filesError(403,'forbidden','このサイトから操作してください。');
  try {
    const id=parts[3]?.toLowerCase();
    if (request.method==='POST') {
      await sweepExpiredFiles(env,user.id);
      return await filesUpload(request,env,user,companyIds,url);
    }
    if (request.method==='DELETE') return await filesDelete(env,user.id,id);
    if (id) return await filesDownload(env,user.id,id);
    const {results}=await env.DB.prepare(`SELECT ${FILE_FIELDS} FROM es_files WHERE owner_id=? AND state='ready' ORDER BY created_at DESC,id`).bind(user.id).all();
    return filesJson({files:results});
  } catch(error) {
    if (error instanceof FilesError) return filesError(error.status,error.code,error.message);
    return filesError(503,'storage_unavailable','現在ファイルを処理できません。同じ操作をもう一度お試しください。');
  }
}
