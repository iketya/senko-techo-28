import {catalog} from './catalog.mjs';

const companies = new Set(catalog.companies);
const jobTypes = new Set(['本選考', 'インターン', 'イベント', 'マイページ']);
const statuses = new Set(['受付中', '受付予定', '受付終了', 'マイページ登録', '要確認']);
const metrics = new Set(['pay', 'annual', 'benefits', 'work.overtime', 'work.leave', 'notice']);
const maxOperations = 60;
const maxBytes = 256 * 1024;

class InputError extends Error {
  constructor(message, status = 422) { super(message); this.status = status; }
}
function requireValue(ok, message) { if (!ok) throw new InputError(message); }
function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function string(value, max, label) {
  requireValue(typeof value === 'string' && value.trim().length && value.length <= max, label + ' が不正です。');
  return value.trim();
}
function url(value) {
  const text = string(value, 1600, '出典URL');
  let u;
  try { u = new URL(text); } catch { throw new InputError('出典URLを確認してください。'); }
  requireValue(['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && u.hostname.includes('.'), '出典は公開資料のHTTP(S) URLを指定してください。');
  return text;
}
function validDate(text) {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const stamp = Date.parse(text + 'T12:00:00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === text;
}
function companyId(id) {
  requireValue(companies.has(id), '掲載企業のIDを指定してください。');
  return id;
}
function companyList(value, label) {
  requireValue(Array.isArray(value) && value.length <= companies.size, label + 'は企業IDの配列です。');
  const ids = value.map(companyId);
  requireValue(new Set(ids).size === ids.length, label + 'に重複があります。');
  return ids;
}
function copyText(to, from, keys) {
  for (const k of keys) if (from[k] != null) to[k] = string(from[k], 1100, k);
}
function checkJob(change) {
  requireValue(isObject(change), '募集の形式が不正です。');
  const {action, id} = change, owner = companyId(change.companyId);
  requireValue(typeof id === 'string' && /^j[a-zA-Z0-9][a-zA-Z0-9_-]{1,83}$/.test(id), '募集IDが不正です。');
  requireValue(!catalog.jobs[id] || catalog.jobs[id] === owner, '募集と法人の組み合わせが一致しません。');
  requireValue(['upsert', 'confirm', 'close'].includes(action), '募集操作を確認してください。');
  const update = {id, companyId:owner, action, url:url(change.url), evidence:string(change.evidence,480,'募集の確認根拠')};
  if (action !== 'upsert') {
    requireValue(change.job == null, 'confirmとcloseでは募集本文を変更できません。');
    return update;
  }
  const j = change.job;
  requireValue(isObject(j), 'upsertには募集全文が必要です。');
  requireValue(jobTypes.has(j.type) && statuses.has(j.status), '募集種別または受付状況が不正です。');
  const data = {id, companyId:owner, type:j.type, status:j.status, title:string(j.title,220,'募集名'), detail:string(j.detail,2500,'募集内容'), source:string(j.source,120,'掲載元'), url:j.url == null ? update.url : url(j.url)};
  for (const key of ['deadline','starts','published']) {
    requireValue(j[key] == null || validDate(j[key]), key + 'はYYYY-MM-DDで指定してください。');
    data[key] = j[key] ?? null;
  }
  requireValue(j.time == null || (data.deadline && typeof j.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(j.time)), '締切時刻は締切日とともにHH:mmで指定してください。');
  data.time = j.time ?? null;
  if (j.timeNote != null) data.timeNote = string(j.timeNote,150,'締切注記');
  if (j.extraUrl != null) data.extraUrl = url(j.extraUrl);
  if (j.otherUrls != null) {
    requireValue(Array.isArray(j.otherUrls) && j.otherUrls.length <= 8,'追加出典が多すぎます。');
    data.otherUrls = j.otherUrls.map(url);
  }
  update.job = data;
  return update;
}
function checkComparison(change, checked) {
  requireValue(isObject(change) && metrics.has(change.field) && isObject(change.value), '比較項目の形式が不正です。');
  const {field, value:v} = change, owner = companyId(change.companyId);
  const data = {url:url(v.url), checked, evidence:string(change.evidence,480,'比較項目の確認根拠')};
  copyText(data, v, ['publisher','scope','period','corporateNumber']);
  if (field !== 'benefits') requireValue(data.scope && data.period, '対象法人・職種等の条件と適用年度／実績期間を付けてください。');
  if (field === 'pay') {
    requireValue(['年俸','月給'].includes(v.unit),'初任給の単位が不正です。');
    data.unit = v.unit;
    for (const k of ['bachelor','master']) {
      requireValue(v[k] === null || (Number.isSafeInteger(v[k]) && v[k] > 0 && v[k] <= 50000000), '初任給は円単位の整数、または学歴別の値が不明な場合はnullを指定してください。');
      data[k] = v[k];
    }
  } else if (field === 'annual') {
    requireValue(Number.isSafeInteger(v.yen) && v.yen > 0 && v.yen <= 100000000,'年収は円単位で指定してください。');
    data.yen = v.yen;
    if (v.filingUrl != null) data.filingUrl = url(v.filingUrl);
    if (v.filed != null) { requireValue(validDate(v.filed),'提出日を確認してください。'); data.filed = v.filed; }
  } else if (field === 'benefits') {
    requireValue(Array.isArray(v.items) && v.items.length >= 1 && v.items.length <= 30,'確認できた福利厚生を指定してください。');
    data.items = v.items.map(item => string(item,220,'制度名'));
  } else if (field.startsWith('work.')) {
    requireValue(typeof v.value === 'number' && Number.isFinite(v.value) && v.value >= 0 && v.value <= (field==='work.leave' ? 300 : 744),'勤務実績の数値を確認してください。');
    data.value = v.value;
  }
  return {companyId:owner, field, value:data};
}
function validate(input) {
  requireValue(isObject(input), 'JSONオブジェクトを指定してください。');
  const {runId, checkedAt, cursor} = input;
  requireValue(typeof runId === 'string' && /^[a-zA-Z0-9:_-]{3,100}$/.test(runId), '更新識別子が不正です。');
  const todayJST = new Date(Date.now() + 9*3600000).toISOString().slice(0,10);
  requireValue(validDate(checkedAt) && checkedAt >= catalog.checked && checkedAt <= todayJST, '確認日を確認してください（日本時間）。');
  requireValue(Number.isInteger(cursor) && cursor >= 0 && cursor < companies.size, '次の確認開始位置が不正です。');
  const reviewed = companyList(input.reviewed, '確認企業'), unavailable = companyList(input.unavailable, '確認できなかった企業');
  requireValue(reviewed.length + unavailable.length > 0, '少なくとも1社の確認結果が必要です。');
  requireValue(Array.isArray(input.jobs) && Array.isArray(input.comparisons) && input.jobs.length + input.comparisons.length <= maxOperations,'1回の変更は60項目までです。');
  const jobs = input.jobs.map(checkJob), comparisons = input.comparisons.map(c => checkComparison(c,checkedAt));
  requireValue([...jobs,...comparisons].every(x => reviewed.includes(x.companyId)), '変更した項目は確認企業に含めてください。');
  requireValue(new Set(jobs.map(j => j.id)).size === jobs.length,'同じ募集の操作を1つにまとめてください。');
  requireValue(new Set(comparisons.map(c => c.companyId+':'+c.field)).size === comparisons.length,'同じ比較項目の操作を1つにまとめてください。');
  return {runId, checkedAt, cursor, reviewed, unavailable, jobs, comparisons};
}
function json(value, status=200) {
  return new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
async function limitedJson(request) {
  if (Number(request.headers.get('content-length') || 0) > maxBytes) throw new InputError('更新リクエストの容量を超過しました。',413);
  const reader = request.body?.getReader();
  if (!reader) throw new InputError('更新本文がありません。',400);
  const chunks=[]; let size=0;
  for (;;) {
    const {value,done} = await reader.read(); if(done) break;
    size+=value.byteLength;
    if(size>maxBytes){await reader.cancel(); throw new InputError('更新リクエストの容量を超過しました。',413);}
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let pos=0;
  for (const c of chunks) {bytes.set(c,pos);pos+=c.length;}
  try{return JSON.parse(new TextDecoder().decode(bytes));}catch{throw new InputError('JSON本文を確認してください。',400);}
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (isObject(value)) return Object.fromEntries(Object.keys(value).sort().map(k => [k,canonical(value[k])]));
  return value;
}
async function fingerprint(data) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(canonical(data))));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
const authorizeBatch = 'EXISTS (SELECT 1 FROM refresh_runs WHERE run_id=? AND claim=?)';
const insertJob = 'INSERT INTO refresh_jobs(job_id,company_id,job_json,forced_status,source_url,evidence,checked) SELECT ?,?,?,?,?,?,? WHERE '+authorizeBatch+
  ' ON CONFLICT(job_id) DO UPDATE SET company_id=CASE WHEN excluded.company_id=refresh_jobs.company_id THEN refresh_jobs.company_id ELSE NULL END,job_json=COALESCE(excluded.job_json,refresh_jobs.job_json),forced_status=CASE WHEN excluded.job_json IS NOT NULL THEN NULL ELSE COALESCE(excluded.forced_status, refresh_jobs.forced_status) END,source_url=excluded.source_url,evidence=excluded.evidence,checked=excluded.checked WHERE excluded.checked >= refresh_jobs.checked OR excluded.company_id<>refresh_jobs.company_id';
const insertComparison = 'INSERT INTO refresh_comparison(company_id,field,value_json,checked) SELECT ?,?,?,? WHERE '+authorizeBatch+
  ' ON CONFLICT(company_id,field) DO UPDATE SET value_json=excluded.value_json,checked=excluded.checked WHERE excluded.checked >= refresh_comparison.checked';

function runInfo(row) {
  if (!row) return null;
  return {runId:row.run_id,checkedAt:row.checked,receivedAt:row.received,cursor:row.cursor,reviewed:JSON.parse(row.reviewed),unavailable:JSON.parse(row.unavailable),jobCount:row.job_count,comparisonCount:row.comparison_count};
}
// Caller must authorize the scheduler or site owner before invoking this function.
export async function updateRequest(request, env) {
  if (request.method !== 'POST') return json({error:'POSTを指定してください。'},405);
  try{
    const p = validate(await limitedJson(request));
    const digest = await fingerprint(p), db = env.DB;
    const receipt = id => db.prepare('SELECT * FROM refresh_runs WHERE run_id=?').bind(id).first();
    function reply(row, duplicate) {
      if (row.digest !== digest) return json({error:'この更新IDは別の内容です。'},409);
      return json({ok:true,duplicate,run:runInfo(row)});
    }
    const previous = await receipt(p.runId);
    if (previous) return reply(previous,true);
    const verify = p.jobs.filter(j => !catalog.jobs[j.id]);
    if (verify.length) {
      const rows = (await db.prepare('SELECT job_id,company_id FROM refresh_jobs WHERE job_id IN ('+verify.map(()=>'?').join(',')+')').bind(...verify.map(j=>j.id)).all()).results;
      const known = new Map(rows.map(r=>[r.job_id,r.company_id]));
      for (const j of verify) {
        requireValue(!known.has(j.id) || known.get(j.id)===j.companyId,'登録済みの募集IDが別法人で使われています。');
        requireValue(j.action==='upsert' || known.has(j.id),'未登録の募集を確認・終了にはできません。');
      }
    }
    const claim = crypto.randomUUID(), now = new Date().toISOString();
    const ops = [db.prepare('INSERT INTO refresh_runs(run_id,digest,claim,checked,received,cursor,reviewed,unavailable,job_count,comparison_count) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(run_id) DO NOTHING')
      .bind(p.runId,digest,claim,p.checkedAt,now,p.cursor,JSON.stringify(p.reviewed),JSON.stringify(p.unavailable),p.jobs.length,p.comparisons.length)];
    for(const j of p.jobs) ops.push(db.prepare(insertJob).bind(j.id,j.companyId,j.job?JSON.stringify(j.job):null,j.action==='close'?'受付終了':null,j.url,j.evidence,p.checkedAt,p.runId,claim));
    for(const m of p.comparisons) ops.push(db.prepare(insertComparison).bind(m.companyId,m.field,JSON.stringify(m.value),p.checkedAt,p.runId,claim));
    await db.batch(ops);
    const accepted = await receipt(p.runId);
    return reply(accepted,accepted.claim!==claim);
  }catch(e){
    if(e instanceof InputError) return json({error:e.message},e.status);
    if(String(e?.message).includes('NOT NULL constraint failed: refresh_jobs.company_id')) return json({error:'登録済みの募集IDが別法人で使われています。'},409);
    throw e;
  }
}
export async function readData(kind,env,baselineString) {
  const data = JSON.parse(baselineString);
  let latest = data.checked;
  if(kind==='directory') {
    const all = (await env.DB.prepare('SELECT * FROM refresh_jobs').all()).results;
    const jobs = new Map(data.jobs.map(j=>[j.id,j]));
    for(const row of all){
      const j=row.job_json ? JSON.parse(row.job_json) : jobs.get(row.job_id);
      if(!j) continue;
      j.checked=row.checked;
      if(row.forced_status) j.status=row.forced_status;
      j.verifiedSourceUrl=row.source_url;
      j.verificationNote=row.evidence;
      if(row.source_url!==j.url && row.source_url!==j.extraUrl && !j.otherUrls?.includes(row.source_url)) j.otherUrls=[...(j.otherUrls||[]),row.source_url];
      jobs.set(row.job_id,j);
      if(row.checked>latest) latest=row.checked;
    }
    data.jobs=[...jobs.values()];
  }else if(kind==='comparison'){
    const all=(await env.DB.prepare('SELECT company_id,field,value_json,checked FROM refresh_comparison').all()).results;
    for(const row of all){
      const record=data.records[row.company_id] ||= {}, value=JSON.parse(row.value_json);
      if(row.field.startsWith('work.')){record.work ||= {};record.work[row.field.slice(5)]=value;}else record[row.field]=value;
      if(row.checked>latest) latest=row.checked;
    }
  }else return json({error:'掲載データの種類を確認してください。'},404);
  data.latestFactChecked=latest;
  return json(data);
}
export async function readUpdateState(env) {
  const rows=await env.DB.batch([
    env.DB.prepare('SELECT run_id,checked,received,cursor,reviewed,unavailable,job_count,comparison_count FROM refresh_runs ORDER BY checked DESC,seq DESC LIMIT 1'),
    env.DB.prepare('SELECT MAX(checked) AS checked FROM (SELECT MAX(checked) AS checked FROM refresh_jobs UNION ALL SELECT MAX(checked) AS checked FROM refresh_comparison)')
  ]);
  return json({latestRun:runInfo(rows[0].results[0]),latestFactChecked:rows[1].results[0]?.checked || null,baselineChecked:catalog.checked,companyCount:companies.size});
}
