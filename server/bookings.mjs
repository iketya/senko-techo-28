import {privateRequest} from './es.mjs';
import {catalog} from './catalog.mjs';

const {json, failure, checkOrigin, readJson, version, uuid, Error: RequestError} = privateRequest;
const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const datePattern = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const notFound = () => failure(404,'not_found','この予定は見つかりませんでした。');
const changed = () => failure(409,'conflict','別の画面で更新されました。予定を開き直してください。');
const badLinks = () => failure(400,'invalid_attachment','選択したESを添付できません。添付する項目を選び直してください。');

function invalid(message) {
  throw new RequestError(400,'invalid_field',message);
}
function attachmentIds(input) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 30 || input.some(id => typeof id !== 'string' || !uuid.test(id)))
    invalid('添付できるESとファイルはそれぞれ30件までです。項目を選び直してください。');
  const ids = input.map(id => id.toLowerCase());
  if (new Set(ids).size !== ids.length) invalid('同じ項目が複数選ばれています。');
  return ids;
}
function bookingFields(input, companies, editing) {
  const allowed = ['date','time','title','companyId','jobId','note','esIds','fileIds'];
  if (editing) allowed.push('version');
  if (Object.keys(input).some(key => !allowed.includes(key))) invalid('送信された項目を確認してください。');
  const {date, time = '', companyId = null, jobId = null, note = ''} = input;
  if (typeof date !== 'string' || !datePattern.test(date) ||
      new Date(date+'T00:00:00Z').toISOString().slice(0,10) !== date)
    invalid('実在する日付を指定してください。');
  if (typeof time !== 'string' || (time !== '' && !timePattern.test(time))) invalid('時刻を24時間形式で入力してください。');
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title || Array.from(title).length > 160) invalid('予定名を160文字以内で入力してください。');
  if (typeof note !== 'string' || Array.from(note).length > 3000) invalid('メモは3000文字以内で入力してください。');
  if (companyId !== null && !companies.has(companyId)) invalid('企業一覧から選んでください。');
  if (jobId !== null && (!companyId || typeof jobId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(jobId)))
    invalid('選択した企業の募集を指定してください。');
  return {date,time,title,companyId,jobId,note,esIds:attachmentIds(input.esIds),fileIds:attachmentIds(input.fileIds)};
}
async function verifyJob(db, fields) {
  if (fields.jobId === null) return;
  let companyId = Object.hasOwn(catalog.jobs,fields.jobId) ? catalog.jobs[fields.jobId] : null;
  if (companyId === null) {
    const row = await db.prepare('SELECT company_id FROM refresh_jobs WHERE job_id=?').bind(fields.jobId).first();
    companyId = row?.company_id;
  }
  if (companyId !== fields.companyId) invalid('選択した企業の募集を指定してください。');
}

const selectBooking = `
  SELECT b.id, b.version, b.event_date AS date, b.event_time AS time, b.title,
    b.company_id AS companyId, b.job_id AS jobId, b.note,
    (SELECT json_group_array(e.id) FROM json_each(b.es_ids) AS link
      JOIN es_entries AS e ON e.owner_id=b.owner_id AND e.id=link.value AND e.deleted=0) AS esIds,
    (SELECT json_group_array(f.id) FROM json_each(b.file_ids) AS link
      JOIN es_files AS f ON f.owner_id=b.owner_id AND f.id=link.value AND f.state='ready') AS fileIds
  FROM calendar_bookings AS b WHERE b.owner_id=? AND b.event_date IS NOT NULL`;

// The relationship checks run in the same statement as the write, including on retries.
const validLinks = `
  NOT EXISTS (SELECT 1 FROM json_each(?) AS link WHERE NOT EXISTS
    (SELECT 1 FROM es_entries WHERE owner_id=? AND id=link.value AND deleted=0))
  AND NOT EXISTS (SELECT 1 FROM json_each(?) AS link WHERE NOT EXISTS
    (SELECT 1 FROM es_files WHERE owner_id=? AND id=link.value AND state='ready'))`;

function unpack(row) {
  return {...row, esIds:JSON.parse(row.esIds),fileIds:JSON.parse(row.fileIds)};
}
async function getOne(db, owner, id) {
  const row = await db.prepare(selectBooking+' AND b.id=?').bind(owner,id).first();
  return row ? json({booking:unpack(row)}) : notFound();
}
async function getMonth(db, owner, month) {
  if (typeof month !== 'string' || !monthPattern.test(month)) invalid('表示する月を年月形式で指定してください。');
  const query = selectBooking+' AND b.event_date BETWEEN ? AND ? ORDER BY b.event_date,b.event_time,b.id';
  const {results} = await db.prepare(query).bind(owner,month+'-01',month+'-31').all();
  return json({bookings:results.map(unpack)});
}
function storageFields(fields) {
  return [fields.date,fields.time,fields.title,fields.companyId,fields.jobId,fields.note,JSON.stringify(fields.esIds),JSON.stringify(fields.fileIds)];
}
function linkChecks(fields, owner) {
  return [JSON.stringify(fields.esIds),owner,JSON.stringify(fields.fileIds),owner];
}
async function createBooking(req, db, owner, companies) {
  const key = req.headers.get('Idempotency-Key');
  if (!key || !uuid.test(key)) return failure(400,'invalid_key','保存用の識別子を確認してください。');
  const id = key.toLowerCase();
  const fields = bookingFields(await readJson(req),companies,false);
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(fields))));
  const digest = Array.from(bytes,byte => byte.toString(16).padStart(2,'0')).join('');
  await verifyJob(db,fields);
  const row = await db.prepare(`
    INSERT INTO calendar_bookings(owner_id,id,create_digest,event_date,event_time,title,company_id,job_id,note,es_ids,file_ids)
    SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE `+validLinks+`
    ON CONFLICT(owner_id,id) DO NOTHING RETURNING version
  `).bind(owner,id,digest,...storageFields(fields),...linkChecks(fields,owner)).first();
  if (row) return json({booking:{id,version:row.version,...fields}},201);
  const existing = await db.prepare('SELECT create_digest FROM calendar_bookings WHERE owner_id=? AND id=?').bind(owner,id).first();
  if (!existing) return badLinks();
  if (existing.create_digest !== digest)
    return failure(409,'conflict','この保存操作は処理済みです。カレンダーを確認してください。');
  return getOne(db,owner,id);
}

async function failedMutation(db, owner, id, expected) {
  const row = await db.prepare('SELECT version FROM calendar_bookings WHERE owner_id=? AND id=? AND event_date IS NOT NULL')
    .bind(owner,id).first();
  if (!row) return notFound();
  return row.version !== expected ? changed() : badLinks();
}
async function updateBooking(req, db, owner, id, companies) {
  const input = await readJson(req), expected = version(input.version);
  const fields = bookingFields(input,companies,true);
  await verifyJob(db,fields);
  const row = await db.prepare(`
    UPDATE calendar_bookings SET event_date=?,event_time=?,title=?,company_id=?,job_id=?,note=?,es_ids=?,file_ids=?,version=version+1
    WHERE owner_id=? AND id=? AND event_date IS NOT NULL AND version=? AND `+validLinks+' RETURNING version')
    .bind(...storageFields(fields),owner,id,expected,...linkChecks(fields,owner)).first();
  return row ? json({booking:{id,version:row.version,...fields}}) : failedMutation(db,owner,id,expected);
}
async function deleteBooking(db, owner, id, rawVersion) {
  if (!rawVersion || !/^[1-9]\d*$/.test(rawVersion)) invalid('削除する予定の保存バージョンを確認してください。');
  const expected = version(Number(rawVersion));
  // Retain the scoped create key only so a delayed retry cannot bring the event back.
  const row = await db.prepare(`
    UPDATE calendar_bookings SET event_date=NULL,event_time='',title='',company_id=NULL,job_id=NULL,note='',
      es_ids='[]',file_ids='[]',create_digest=NULL,version=version+1
    WHERE owner_id=? AND id=? AND event_date IS NOT NULL AND version=? RETURNING id
  `).bind(owner,id,expected).first();
  return row ? json({ok:true}) : failedMutation(db,owner,id,expected);
}

export async function handleBookings(request, env, user, companyIds) {
  if (!user || typeof user.id !== 'string' || !user.id) return failure(401,'unauthorized','予定を利用するにはログインしてください。');
  const url = new URL(request.url);
  const parts = url.pathname.replace(/\/$/,'').split('/');
  if (parts[1] !== 'api' || parts[2] !== 'bookings' || parts.length > 4 || (parts.length === 4 && !uuid.test(parts[3]))) return notFound();
  const id = parts[3]?.toLowerCase(), method = request.method;
  const allowed = id ? ['GET','PUT','DELETE'] : ['GET','POST'];
  if (!allowed.includes(method)) return failure(405,'method_not_allowed','この操作には対応していません。',{Allow:allowed.join(', ')});
  if (method !== 'GET' && !checkOrigin(request,url.origin)) return failure(403,'forbidden','このサイトから操作してください。');
  const db = env.DB, owner = user.id;
  try {
    if (method === 'GET') return await (id ? getOne(db,owner,id) : getMonth(db,owner,url.searchParams.get('month')));
    if (method === 'POST') return await createBooking(request,db,owner,companyIds);
    if (method === 'PUT') return await updateBooking(request,db,owner,id,companyIds);
    return await deleteBooking(db,owner,id,url.searchParams.get('version'));
  } catch (error) {
    if (error instanceof RequestError) return failure(error.status,error.code,error.message);
    return failure(503,'storage_unavailable','現在カレンダーに接続できません。時間をおいてお試しください。');
  }
}
