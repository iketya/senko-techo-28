const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ES_COLUMNS = 'id, company_id AS companyId, title, question, body, updated_at AS updatedAt, version';
const ES_LIMITS = {title: 160, question: 3000, body: 30000};
const ES_READ_LIMIT = 512 * 1024;

function esJson(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {status, headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store, max-age=0',
    Pragma: 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  }});
}

class EsRequestError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function esFailure(status, code, message, extraHeaders) {
  return esJson({error: message, message, code}, status, extraHeaders);
}

function esCheckOrigin(request, origin) {
  const supplied = request.headers.get('Origin');
  if (supplied != null) return supplied === origin;
  // Same-origin browser fetches can omit Origin. Never accept a cross-site or opaque origin.
  return request.headers.get('Sec-Fetch-Site') === 'same-origin';
}

async function esReadJson(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new EsRequestError(415,'unsupported_media_type','JSON形式で送信してください。');
  if (Number(request.headers.get('Content-Length')) > ES_READ_LIMIT)
    throw new EsRequestError(413,'too_large','入力が大きすぎます。');
  if (!request.body) throw new EsRequestError(400,'invalid_request','入力内容を確認してください。');
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let size = 0, text = '';
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > ES_READ_LIMIT) {
        await reader.cancel();
        throw new EsRequestError(413,'too_large','入力が大きすぎます。');
      }
      text += decoder.decode(part.value, {stream:true});
    }
    const value = JSON.parse(text + decoder.decode());
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object');
    return value;
  } catch (error) {
    if (error instanceof EsRequestError) throw error;
    throw new EsRequestError(400,'invalid_request','入力内容を読み取れませんでした。');
  } finally {
    reader.releaseLock();
  }
}

function esFields(input, companies, editing) {
  const keys = ['title','question','body','companyId',...(editing ? ['version'] : [])];
  if (Object.keys(input).some(key => !keys.includes(key)))
    throw new EsRequestError(400,'invalid_field','送信された項目を確認してください。');
  const companyId = input.companyId ?? null;
  if (companyId !== null && !companies.has(companyId))
    throw new EsRequestError(400,'invalid_company','企業一覧から保存先を選んでください。');
  const values = {companyId};
  for (const [key, maximum] of Object.entries(ES_LIMITS)) {
    const raw = key === 'title' ? input.title : (input[key] ?? '');
    if (typeof raw !== 'string') throw new EsRequestError(400,'invalid_field','入力形式を確認してください。');
    const value = key === 'title' ? raw.trim() : raw;
    if (Array.from(value).length > maximum || (key === 'title' && !value))
      throw new EsRequestError(400,'invalid_field','タイトルは必須です。各欄の文字数上限を確認してください。');
    values[key] = value;
  }
  return values;
}

function esVersion(value) {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new EsRequestError(400,'invalid_version','編集時の保存バージョンが必要です。');
  return value;
}

async function esDigest(fields) {
  const input = new TextEncoder().encode(JSON.stringify([fields.companyId,fields.title,fields.question,fields.body]));
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  return Array.from(bytes, byte => byte.toString(16).padStart(2,'0')).join('');
}

async function esCreate(db, ownerId, req, companies) {
  const key = req.headers.get('Idempotency-Key');
  if (!key || !ES_UUID.test(key))
    return esFailure(400,'invalid_key','保存用の識別子を確認してください。');
  const fields = esFields(await esReadJson(req),companies,false);
  const {companyId,title,question,body} = fields;
  const digest = await esDigest(fields);
  const entry = await db.prepare(`
    INSERT INTO es_entries(owner_id, id, create_key, create_digest, company_id, title, question, body, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_id, create_key) DO NOTHING
    RETURNING ${ES_COLUMNS}
  `).bind(ownerId,crypto.randomUUID(),key.toLowerCase(),digest,companyId,title,question,body,new Date().toISOString()).first();
  if (entry) return esJson({entry},201);
  const previous = await db.prepare(`
    SELECT ${ES_COLUMNS}, create_digest, deleted FROM es_entries WHERE owner_id = ? AND create_key = ?
  `).bind(ownerId,key.toLowerCase()).first();
  if (!previous || previous.deleted || previous.create_digest !== digest)
    return esFailure(409,'conflict','この保存操作はすでに処理されています。一覧をご確認ください。');
  const {create_digest, deleted, ...existing} = previous;
  return esJson({entry: existing});
}

async function esMiss(db, ownerId, id) {
  const found = await db.prepare('SELECT 1 AS present FROM es_entries WHERE owner_id = ? AND id = ? AND deleted = 0')
    .bind(ownerId,id).first();
  return found
    ? esFailure(409,'conflict','別の画面で更新されました。入力を控え、最新の内容と照合してください。')
    : esFailure(404,'not_found','このESは見つかりませんでした。');
}

async function esUpdate(db, ownerId, id, req, companies) {
  const input = await esReadJson(req);
  const version = esVersion(input.version);
  const {companyId,title,question,body} = esFields(input,companies,true);
  const entry = await db.prepare(`
    UPDATE es_entries SET company_id = ?, title = ?, question = ?, body = ?, updated_at = ?, version = version + 1
    WHERE owner_id = ? AND id = ? AND deleted = 0 AND version = ? RETURNING ${ES_COLUMNS}
  `).bind(companyId,title,question,body,new Date().toISOString(),ownerId,id,version).first();
  return entry ? esJson({entry}) : esMiss(db,ownerId,id);
}

async function esRemove(db, ownerId, id, url) {
  const rawVersion = url.searchParams.get('version');
  let predicate = '';
  const args = [new Date().toISOString(),ownerId,id];
  if (rawVersion != null) {
    if (!/^[1-9][0-9]*$/.test(rawVersion))
      return esFailure(400,'invalid_version','編集時の保存バージョンを確認してください。');
    args.push(esVersion(Number(rawVersion)));
    predicate = ' AND version = ?';
  }
  // Retain only the request key tombstone so a delayed create retry cannot restore a deleted ES.
  const removed = await db.prepare(`
    UPDATE es_entries SET company_id = NULL, title = '', question = '', body = '', create_digest = NULL,
      deleted = 1, version = version + 1, updated_at = ?
    WHERE owner_id = ? AND id = ? AND deleted = 0 ${predicate} RETURNING id
  `).bind(...args).first();
  return removed ? esJson({ok:true}) : esMiss(db,ownerId,id);
}

// user must come from the hosting gateway. No owner identifiers are accepted from the browser.
export async function handleES(request, env, user, companyIds) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/,'');
  const method = request.method.toUpperCase();
  const signedIn = Boolean(user && typeof user.id === 'string' && user.id.length);
  if (path === '/api/me') {
    if (method !== 'GET') return esFailure(405,'method_not_allowed','GETで確認してください。',{Allow:'GET'});
    return esJson({user: signedIn ? {name: user.name || user.email || 'ログイン中', ...(user.email ? {email:user.email} : {})} : null});
  }
  const parts = path.split('/');
  if (parts[1] !== 'api' || parts[2] !== 'es' || parts.length > 4 || (parts[3] && !ES_UUID.test(parts[3])))
    return esFailure(404,'not_found','このESは見つかりませんでした。');
  if (!signedIn) return esFailure(401,'unauthorized','ESの利用にはログインが必要です。');
  const id = parts[3]?.toLowerCase();
  const allowed = id ? ['PUT','DELETE'] : ['GET','POST'];
  if (!allowed.includes(method)) return esFailure(405,'method_not_allowed','この操作には対応していません。',{Allow:allowed.join(', ')});
  if (method !== 'GET' && !esCheckOrigin(request,url.origin))
    return esFailure(403,'forbidden','このサイトから操作してください。');
  try {
    const db = env.DB;
    if (method === 'GET') {
      const {results} = await db.prepare(`
        SELECT ${ES_COLUMNS} FROM es_entries WHERE owner_id = ? AND deleted = 0 ORDER BY updated_at DESC, id
      `).bind(user.id).all();
      return esJson({entries:results});
    }
    if (method === 'POST') return await esCreate(db,user.id,request,companyIds);
    if (method === 'PUT') return await esUpdate(db,user.id,id,request,companyIds);
    return await esRemove(db,user.id,id,url);
  } catch (error) {
    if (error instanceof EsRequestError) return esFailure(error.status,error.code,error.message);
    return esFailure(503,'storage_unavailable','現在保存先に接続できません。入力を残したまま、もう一度お試しください。');
  }
}

// Shared by authenticated record APIs so their request and privacy rules stay identical.
export const privateRequest = {
  json: esJson, failure: esFailure, checkOrigin: esCheckOrigin, readJson: esReadJson,
  version: esVersion, uuid: ES_UUID, Error: EsRequestError
};
