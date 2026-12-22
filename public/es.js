import { createFileView } from '/es-files.js';
const get = id => document.getElementById(id);
const requestedCompany = new URLSearchParams(location.search).get('company');
const lengthOf = text => [...text].length;
const normalized = text => text.normalize('NFKC').trim().toLocaleLowerCase('ja');
const sortedNames = new Intl.Collator('ja');
const dateFormat = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
});
const state = { companies: [], byId: new Map(), byName: new Map(), entries: [], current: null, initial: '', sending: false, attempt: null, conflict: false };
let confirmAction;

function make(tag, text, css) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (css) node.className = css;
  return node;
}
class RequestError extends Error {
  constructor(status, code) { super(String(status)); this.status = status; this.code = code; }
}
async function api(path, init = {}) {
  const response = await fetch(path, {credentials: 'same-origin', cache: 'no-store', ...init});
  const data = await response.json().catch(() => null);
  if (!response.ok || data == null) throw new RequestError(response.status, data?.code);
  return data;
}
function setCompanies(companies) {
  state.companies = companies.slice().sort((a, b) => sortedNames.compare(a.name, b.name));
  state.byId = new Map(companies.map(c => [c.id, c]));
  state.byName = new Map(companies.map(c => [normalized(c.name), c]));
  const filterOptions = state.companies.map(c => new Option(c.name, c.id));
  get('list-scope').append(...filterOptions);
  get('companies').replaceChildren(...state.companies.map(c => new Option(c.name, c.name)));
}
const companyLabel = id => id ? state.byId.get(id)?.name || '登録時の企業' : '共通の下書き';
function renderList() {
  const filter = get('list-scope').value;
  const query = normalized(get('query').value);
  const filtered = state.entries.filter(entry => {
    if (filter === 'common' && entry.companyId || filter !== 'all' && filter !== 'common' && entry.companyId !== filter) return false;
    return !query || [entry.title, entry.question, entry.body, companyLabel(entry.companyId)].some(text => normalized(text || '').includes(query));
  }).sort((a,b) => new Date(b.updatedAt) - new Date(a.updatedAt) || a.id.localeCompare(b.id));
  get('num').textContent = filtered.length + '件';
  if (!filtered.length) {
    const box = make('div', null, 'entry-empty');
    box.append(make('strong', state.entries.length ? '条件に合うESはありません' : '保存したESはまだありません'));
    box.append(make('p', state.entries.length ? '検索語や保存先を変更して探せます。' : '「ESを作成」から、最初の下書きを書けます。'));
    get('entry-list').replaceChildren(box);
    return;
  }
  get('entry-list').replaceChildren(...filtered.map(entry => {
    const card = make('button', null, 'entry-card');
    card.type = 'button';
    const top = make('div', null, 'entry-top');
    const date = new Date(entry.updatedAt);
    const time = make('time', Number.isNaN(date.getTime()) ? '' : dateFormat.format(date));
    if (!Number.isNaN(date.getTime())) time.dateTime = date.toISOString();
    top.append(make('span', companyLabel(entry.companyId)), time);
    card.append(top, make('strong', entry.title));
    if (entry.question || entry.body) card.append(make('span', entry.question || entry.body, 'entry-preview'));
    card.addEventListener('click', () => openEditor(entry));
    return card;
  }));
}
function setEditorMessage(message) {
  get('editor-message').textContent = message;
  get('editor-message').hidden = !message;
}
function rawSnapshot() {
  return JSON.stringify([get('save-scope').value, get('company-name').value, get('title').value, get('question').value, get('body').value]);
}
function dirty() { return get('editor').open && rawSnapshot() !== state.initial; }
function updateCounter() {
  const count = lengthOf(get('body').value);
  get('character-count').textContent = count.toLocaleString('ja-JP') + '文字';
  get('copy').disabled = !count;
  get('body').setCustomValidity(count > 30000 ? '回答・メモは30,000文字以内で入力してください。' : '');
  get('question').setCustomValidity(lengthOf(get('question').value) > 3000 ? '設問は3,000文字以内で入力してください。' : '');
  const title = get('title').value;
  get('title').setCustomValidity(lengthOf(title) > 160 ? 'タイトルは160文字以内で入力してください。' : title && !title.trim() ? 'タイトルを入力してください。' : '');
}
function updateCompanyField() {
  const isCompany = get('save-scope').value === 'company';
  get('company-field').hidden = !isCompany;
  get('company-name').required = isCompany;
  get('company-name').disabled = !isCompany;
  get('company-name').setCustomValidity('');
}
function openEditor(entry = null, company = null) {
  state.current = entry;
  state.attempt = null;
  state.conflict = false;
  const id = entry ? entry.companyId : company;
  get('save-scope').value = id ? 'company' : 'common';
  get('company-name').value = id ? companyLabel(id) : '';
  get('title').value = entry?.title || '';
  get('question').value = entry?.question || '';
  get('body').value = entry?.body || '';
  get('edit-heading').textContent = entry ? 'ESを編集' : 'ESを作成';
  get('delete').hidden = !entry;
  get('copy').textContent = '回答をコピー';
  get('reconcile').hidden = true;
  setEditorMessage('');
  updateCompanyField();
  updateCounter();
  setBusy(false);
  state.initial = rawSnapshot();
  if (!get('editor').open) get('editor').showModal();
  get('title').focus({preventScroll:true});
}
function setBusy(busy) {
  state.sending = busy;
  for (const id of ['editor-fields','delete','cancel','close-editor','see-latest']) get(id).disabled = busy;
  get('save').disabled = busy || state.conflict;
}
function ask(title, text, action, callback) {
  get('confirm-heading').textContent = title;
  get('confirm-text').textContent = text;
  get('confirm-action').textContent = action;
  confirmAction = callback;
  get('confirm').showModal();
  get('keep').focus();
}
function closeEditor() {
  if (state.sending) return;
  if (!dirty()) { get('editor').close(); return; }
  ask('編集内容を破棄しますか？','保存していない変更が失われます。','破棄して閉じる',() => get('editor').close());
}
function collect() {
  const isCompany = get('save-scope').value === 'company';
  const targetName = normalized(get('company-name').value);
  const company = isCompany ? state.byName.get(targetName) : null;
  // An archived company can still own an existing entry.
  const keepCompany = isCompany && state.current?.companyId && targetName === normalized(companyLabel(state.current.companyId));
  if (isCompany && !company && !keepCompany) {
    get('company-name').setCustomValidity('候補に表示される企業名を選んでください。');
  }
  if (!get('entry-form').reportValidity()) return null;
  return {companyId: isCompany ? company?.id || state.current.companyId : null, title:get('title').value.trim(),
    question:get('question').value, body:get('body').value};
}
async function loadEntries() {
  const result = await api('/api/es');
  if (!Array.isArray(result.entries)) throw new Error('entries');
  state.entries = result.entries;
  renderList();
}
function showError(error) {
  if (error.status === 409 || error.status === 404) {
    state.conflict = true;
    get('reconcile').hidden = false;
    setEditorMessage(error.status === 404 ? 'このESは別の端末で削除されました。入力中の内容は画面に残っています。' :
      '別の更新が保存されています。入力中の内容は画面に残っています。必要な文章をコピーしてから最新版を開いてください。');
  } else if (error.status === 401 || error.status === 403) {
    setEditorMessage('ログイン状態を確認できません。入力した文章をコピーすると、再ログイン後に貼り付けられます。');
  } else if (error.status === 400 || error.status === 413 || error.status === 422) {
    setEditorMessage('保存できませんでした。タイトル・企業名・文字数を確認してください。');
  } else {
    setEditorMessage('通信が完了しませんでした。入力内容はこの画面に残っています。再度お試しください。');
  }
}
async function save(event) {
  event.preventDefault();
  if (state.sending || state.conflict) return;
  const payload = collect();
  if (!payload) return;
  const existing = state.current;
  const headers = {'Content-Type':'application/json'};
  if (existing) payload.version = existing.version;
  else {
    const raw = JSON.stringify(payload);
    if (!state.attempt || state.attempt.raw !== raw) state.attempt = {raw, key:crypto.randomUUID()};
    headers['Idempotency-Key'] = state.attempt.key;
  }
  setBusy(true); setEditorMessage('');
  try {
    const result = await api(existing ? '/api/es/' + encodeURIComponent(existing.id) : '/api/es', {
      method:existing ? 'PUT' : 'POST', headers, body:JSON.stringify(payload)
    });
    if (!result.entry?.id) throw new Error('save');
    state.entries = [result.entry, ...state.entries.filter(e => e.id !== result.entry.id)];
    if (get('list-scope').value !== 'all') get('list-scope').value = result.entry.companyId || 'common';
    get('query').value = '';
    renderList();
    state.initial = rawSnapshot();
    get('editor').close();
    get('message').textContent = '「' + result.entry.title + '」を保存しました。';
  } catch (error) { showError(error); }
  finally { setBusy(false); }
}
async function removeEntry() {
  if (state.sending || !state.current) return;
  setBusy(true);
  const entry = state.current;
  try {
    await api('/api/es/' + encodeURIComponent(entry.id) + '?version=' + encodeURIComponent(entry.version), {method:'DELETE'});
    state.entries = state.entries.filter(e => e.id !== entry.id);
    renderList(); state.initial = rawSnapshot(); get('editor').close();
    get('message').textContent = '「' + entry.title + '」を削除しました。';
  } catch (error) { showError(error); }
  finally { setBusy(false); }
}
async function reopenLatest() {
  setBusy(true);
  try {
    await loadEntries();
    const latest = state.entries.find(e => e.id === state.current?.id);
    if (latest) openEditor(latest);
    else {
      // Keep the current text so the user can save a deleted entry as a new draft.
      state.current = null; state.conflict = false; state.attempt = null; state.initial = '';
      get('delete').hidden = true; get('reconcile').hidden = true;
      get('edit-heading').textContent = 'ESを作成';
      setEditorMessage('保存済みのESは削除されています。現在の入力内容で新規保存できます。');
    }
  } catch (error) { showError(error); }
  finally { setBusy(false); }
}
get('create').addEventListener('click', () => {
  const filter = get('list-scope').value;
  openEditor(null,state.byId.has(filter) ? filter : null);
});
const fileView = createFileView({get, make, api, ask, companyLabel, normalized, dateFormat});
function refreshResults() {
  if (get('file-section').hidden) renderList();
  else fileView.render();
}
function showTab(files) {
  get('view-text').setAttribute('aria-pressed', String(!files));
  get('view-files').setAttribute('aria-pressed', String(files));
  get('text-section').hidden = files;
  get('file-section').hidden = !files;
  get('create').hidden = files;
  get('add-file').hidden = !files;
  get('query-label').textContent = files ? 'ファイル名を検索' : '内容を検索';
  get('query').placeholder = files ? 'ファイル名で検索' : 'タイトル・設問・回答で検索';
  get('query').value = '';
  get('message').textContent = '';
  refreshResults();
  if (files) fileView.ensureLoaded();
}
get('view-text').addEventListener('click',() => showTab(false));
get('view-files').addEventListener('click',() => showTab(true));
get('list-scope').addEventListener('change',refreshResults);
get('query').addEventListener('input',refreshResults);
get('cancel').addEventListener('click',closeEditor);
get('close-editor').addEventListener('click',closeEditor);
get('editor').addEventListener('cancel',event => { event.preventDefault(); closeEditor(); });
get('entry-form').addEventListener('submit',save);
get('entry-form').addEventListener('input',updateCounter);
get('save-scope').addEventListener('change',updateCompanyField);
get('company-name').addEventListener('input',() => get('company-name').setCustomValidity(''));
get('keep').addEventListener('click',() => get('confirm').close());
get('confirm-action').addEventListener('click',() => { const action = confirmAction; get('confirm').close(); action?.(); });
get('delete').addEventListener('click',() => ask('このESを削除しますか？','「' + state.current.title + '」をESノートから削除します。','削除する',removeEntry));
get('see-latest').addEventListener('click',() => ask('保存済みの最新版を開きますか？','他の端末で編集された場合は、入力中の内容が保存済みの内容に置き換わります。','最新版を開く',reopenLatest));
get('copy').addEventListener('click',async () => {
  try { await navigator.clipboard.writeText(get('body').value); get('copy').textContent = 'コピーしました'; }
  catch { get('body').focus(); get('body').select(); setEditorMessage('回答を選択しました。端末のコピー操作を使ってください。'); }
});
window.addEventListener('beforeunload',event => { if (dirty()) { event.preventDefault(); event.returnValue = ''; } });
async function start() {
  get('boot').hidden = false; get('boot').textContent = 'ログイン状態を確認しています。';
  try {
    const {user} = await api('/api/me');
    if (!user) {
      if (requestedCompany) get('login').href = '/signin-with-chatgpt?return_to=' + encodeURIComponent('/es?company=' + encodeURIComponent(requestedCompany));
      get('boot').hidden = true; get('guest').hidden = false; return;
    }
    const [directory] = await Promise.all([api('/data.json'), loadEntries()]);
    setCompanies(directory.companies);
    fileView.setCompanies(state.companies);
    if (state.byId.has(requestedCompany)) get('list-scope').value = requestedCompany;
    renderList();
    get('account').textContent = user.name || user.email || 'ログイン中';
    get('boot').hidden = true; get('notes').hidden = false;
  } catch {
    const retry = make('button','もう一度読み込む','es-button');
    retry.type = 'button'; retry.addEventListener('click',start,{once:true});
    get('boot').replaceChildren(make('p','ESノートを読み込めませんでした。'),retry);
  }
}
start();
