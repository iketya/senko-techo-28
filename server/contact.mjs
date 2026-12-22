import {privateRequest} from './es.mjs';

export async function handleContact(request, db) {
  const {json, readJson, uuid} = privateRequest;
  if (request.method !== 'POST') return json({error:'送信フォームからご利用ください。'},405);
  if (!privateRequest.checkOrigin(request,new URL(request.url).origin)) return json({error:'このサイトのフォームから送信してください。'},403);
  let input;
  try { input = await readJson(request); }
  catch (error) { return json({error:'入力内容を確認してください。'},error.status || 400); }
  const {receipt,topic,message,email} = input;
  if (!uuid.test(receipt) || !['個人情報・削除','掲載情報の訂正・削除','その他'].includes(topic) ||
      typeof message !== 'string' || !message.trim() || message.length > 1600 ||
      typeof email !== 'string' || email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return json({error:'種類、本文、返信先の入力内容を確認してください。'},400);
  }
  // One insert also limits bursts. A retry retrieves only the receipt for the same submission.
  const result = await db.prepare(`INSERT INTO contact_requests (receipt,received_at,topic,message,reply_email)
    SELECT ?,strftime('%Y-%m-%dT%H:%M:%fZ','now'),?,?,?
    WHERE (SELECT count(*) FROM contact_requests WHERE received_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 minute')) < 60
    ON CONFLICT(receipt) DO NOTHING`).bind(receipt,topic,message.trim(),email).run();
  if (!result.meta.changes) {
    const match = await db.prepare('SELECT 1 AS found FROM contact_requests WHERE receipt=? AND topic=? AND message=? AND reply_email=?').bind(receipt,topic,message.trim(),email).first();
    if (!match) return json({error:'少し時間をおいてから、もう一度送信してください。'},429);
  }
  return json({receipt},201);
}
