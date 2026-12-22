import {byteLimit, fileType, formatSize, uploadFingerprint} from './es-files.js';

const maxPerType = 30;

function make(tag, text, className) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}
function action(text, click) {
  const button = make('button', text, 'booking-attachment-action');
  button.type = 'button';
  button.addEventListener('click', click);
  return button;
}
async function request(path, options = {}) {
  let response;
  try { response = await fetch(path, {credentials:'same-origin', cache:'no-store', ...options}); }
  catch { throw new Error('通信できませんでした。入力をそのままにして、接続後にもう一度お試しください。'); }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const error = new Error(result?.message || result?.error || 'ESを読み込めませんでした。もう一度お試しください。');
    error.status = response.status;
    throw error;
  }
  return result;
}
export function createBookingAttachments({container, companyId, companies = [], esIds = [], fileIds = [], signal}) {
  let company = companyId || null;
  const names = new Map(companies.map(c => [c.id, c.name]));
  const lists = {es:new Map(), file:new Map()};
  const selections = {es:new Set(esIds), file:new Set(fileIds)};
  const initial = {es:new Set(esIds), file:new Set(fileIds)};
  const pending = [];
  const fileAttempts = new Map();
  const textAttempts = new Map();
  const fileNames = {es:'ES', file:'ファイル'};
  const loadErrors = new Set();
  let loading;
  let collecting;

  const fields = make('fieldset', '', 'booking-attachments');
  const heading = make('legend', 'ES・提出書類');
  const selected = make('ul', '', 'booking-attachment-selected');
  selected.setAttribute('aria-label','予定に添付するES');
  const pickerLine = make('div', '', 'booking-attachment-picker');
  const pickerLabel = make('label', 'ESノートから選ぶ');
  const picker = make('select');
  pickerLabel.append(picker);
  const add = action('追加', () => {
    if (!picker.value) return;
    const [kind,id] = picker.value.split(':');
    if (selections[kind].size >= maxPerType) {
      announce(fileNames[kind] + 'は1つの予定に30件まで添付できます。'); return;
    }
    selections[kind].add(id);
    announce('「' + nameOf(kind, lists[kind].get(id)) + '」を選択しました。');
    render();
    picker.focus();
  });
  picker.addEventListener('change', () => { add.disabled = !picker.value; });
  pickerLine.append(pickerLabel, add);
  const loadState = make('div', '', 'booking-attachment-load');
  loadState.setAttribute('role','status');

  const pasteBox = make('details', '', 'booking-attachment-paste');
  const pasteTitle = make('input');
  pasteTitle.type = 'text'; pasteTitle.maxLength = 160; pasteTitle.placeholder = '例：一次面接に提出したES';
  const textBody = make('textarea');
  textBody.rows = 5; textBody.placeholder = '設問と回答を貼り付け';
  const titleLabel = make('label','ESのタイトル（任意）'), bodyLabel = make('label','ESの本文');
  titleLabel.append(pasteTitle); bodyLabel.append(textBody);
  pasteBox.append(make('summary','ESの文章を貼り付ける'), titleLabel, bodyLabel);

  const uploadLabel = make('label', '端末のファイルを添付');
  const upload = make('input');
  upload.type = 'file'; upload.accept = '.pdf,.docx'; upload.multiple = true;
  uploadLabel.className = 'booking-attachment-upload';
  uploadLabel.append(upload, make('small','PDF・Word（.docx）、1ファイル5MBまで'));
  const queue = make('ul', '', 'booking-attachment-queue');
  const progress = make('p', '', 'booking-attachment-status');
  progress.setAttribute('role','status');
  const help = make('small','新しい文章とファイルは、ESノートに保存してからこの予定に添付します。','booking-attachment-hint');
  fields.append(heading, selected, pickerLine, loadState, pasteBox, uploadLabel, queue, help, progress);
  container.replaceChildren(fields);

  function announce(message) { progress.textContent = message; }
  function nameOf(kind, row) { return (kind === 'es' ? row?.title : row?.filename) || fileNames[kind]; }
  function scopeLabel(row) {
    if (!row.companyId) return '共通';
    return names.get(row.companyId) || (row.companyId === company ? 'この企業' : '別の企業');
  }
  function rank(row) { return company && row.companyId === company ? 0 : !row.companyId ? 1 : 2; }
  function renderPicker() {
    const old = picker.value;
    const choices = Object.entries(lists).flatMap(([kind,rows]) =>
      [...rows.values()].filter(row => !selections[kind].has(row.id)).map(row => ({kind,row})));
    choices.sort((a,b) => rank(a.row) - rank(b.row) || (b.row.updatedAt || b.row.createdAt || '').localeCompare(a.row.updatedAt || a.row.createdAt || ''));
    picker.replaceChildren(new Option(choices.length ? '添付するES・ファイルを選択' : '選べるES・ファイルはありません',''));
    for (const {kind,row} of choices) {
      picker.add(new Option(scopeLabel(row) + ' ｜ ' + nameOf(kind,row), kind + ':' + row.id));
    }
    picker.value = [...picker.options].some(option => option.value === old) ? old : '';
    picker.disabled = !choices.length;
    add.disabled = !picker.value;
  }
  function renderSelected() {
    selected.replaceChildren();
    for (const [kind,ids] of Object.entries(selections)) {
      for (const id of ids) {
        const row = lists[kind].get(id);
        const item = make('li'), title = nameOf(kind,row);
        if (kind === 'es' && row) {
          const content = make('details'), summary = make('summary',title);
          summary.setAttribute('aria-label',title + 'の本文を表示');
          content.append(summary);
          if (row.question) content.append(make('p',row.question,'booking-es-question'));
          content.append(make('p',row.body || '本文は空欄です。','booking-es-body'));
          item.append(content);
        } else if (kind === 'file' && row) {
          const download = make('a', title + '（' + formatSize(row.size) + '）');
          download.href = '/api/es-files/' + encodeURIComponent(id) + '/download'; download.download = row.filename;
          download.setAttribute('aria-label',title + 'をダウンロード'); item.append(download);
        } else {
          item.append(make('span', '添付済みの' + fileNames[kind]));
        }
        const remove = action('外す', () => { ids.delete(id); render(); announce('添付から外しました。'); });
        remove.setAttribute('aria-label',title + 'を予定から外す');
        item.append(remove); selected.append(item);
      }
    }
    selected.hidden = !selected.childElementCount;
  }
  function renderQueue() {
    queue.replaceChildren();
    for (const item of pending) {
      const li = make('li');
      const remove = action('外す',() => { pending.splice(pending.indexOf(item),1); renderQueue(); announce('ファイルの選択を解除しました。'); });
      remove.setAttribute('aria-label',item.name + 'の選択を解除');
      li.append(make('span',item.name + '（' + formatSize(item.size) + '）'),remove);
      queue.append(li);
    }
    queue.hidden = !pending.length;
  }
  function render() { renderPicker(); renderSelected(); renderQueue(); }
  function reload() {
    if (loading) return loading;
    loadState.textContent = 'ESノートを読み込んでいます。';
    const collections = [['es','/api/es','entries'],['file','/api/es-files','files']];
    loading = Promise.all(collections.map(async ([kind,path,key]) => {
      try {
        const result = await request(path, {signal});
        if (!Array.isArray(result[key])) throw new Error('list');
        lists[kind] = new Map(result[key].map(row => [row.id,row]));
        loadErrors.delete(kind);
      } catch { loadErrors.add(kind); }
    })).then(() => {
      loading = null;
      loadState.replaceChildren();
      if (loadErrors.size) {
        loadState.append(make('span',[...loadErrors].map(kind => fileNames[kind]).join('・') + 'の一覧を読み込めませんでした。'),action('再読み込み', reload));
      }
      render();
    });
    return loading;
  }

  upload.addEventListener('change', () => {
    const errors = [];
    for (const file of upload.files) {
      if (!fileType(file) || !file.name.includes('.')) errors.push(file.name + 'はPDFまたはWord（.docx）を選んでください。');
      else if (!file.size || file.size > byteLimit) errors.push(file.name + 'は空、または5MBを超えています。');
      else if (selections.file.size + pending.length >= maxPerType) errors.push('ファイルは1つの予定に30件まで添付できます。');
      else pending.push(file);
    }
    upload.value = ''; renderQueue();
    announce(errors.join(' ') || (pending.length ? pending.length + '件のファイルを選択しました。' : ''));
  });

  async function collectCurrent() {
    if (loading) await loading;
    const hasText = Boolean(textBody.value.trim());
    if (!hasText && pasteTitle.value.trim()) throw new Error('貼り付けるESの本文を入力してください。');
    if (Array.from(textBody.value).length > 30000) throw new Error('ESの本文は30,000文字以内で入力してください。');
    if (selections.es.size + Number(hasText) > maxPerType || selections.file.size + pending.length > maxPerType)
      throw new Error('1つの予定に添付できる文章とファイルはそれぞれ30件までです。');
    if (hasText) {
      const title = pasteTitle.value.trim() || Array.from(textBody.value.trim().split(/\r?\n/)[0]).slice(0,45).join('');
      const payload = JSON.stringify({companyId:company,title,question:'',body:textBody.value});
      if (!textAttempts.has(payload)) textAttempts.set(payload, crypto.randomUUID());
      announce('ESの文章を保存しています。');
      const result = await request('/api/es', {signal,method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':textAttempts.get(payload)},body:payload});
      if (!result.entry?.id) throw new Error('ESの保存結果を確認できませんでした。もう一度お試しください。');
      lists.es.set(result.entry.id,result.entry); selections.es.add(result.entry.id);
      pasteTitle.value = ''; textBody.value = ''; pasteBox.open = false;
      textAttempts.delete(payload);
      render(); announce('文章をESノートに保存しました。');
    }
    while (pending.length) {
      const file = pending[0];
      const fingerprint = await uploadFingerprint(file,company);
      if (!fileAttempts.has(fingerprint)) fileAttempts.set(fingerprint,crypto.randomUUID());
      announce('「' + file.name + '」を保存しています。');
      const result = await request('/api/es-files' + (company ? '?company=' + encodeURIComponent(company) : ''), {
        signal,method:'POST',body:file,headers:{'Content-Type':fileType(file),'X-ES-Filename':encodeURIComponent(file.name),'Idempotency-Key':fileAttempts.get(fingerprint)}
      });
      if (!result.file?.id) throw new Error('ファイルの保存結果を確認できませんでした。もう一度お試しください。');
      lists.file.set(result.file.id,result.file); selections.file.add(result.file.id); pending.shift();
      render(); announce('「' + file.name + '」をESノートに保存しました。');
    }
    return {esIds:[...selections.es], fileIds:[...selections.file]};
  }

  render();
  return {
    ready:reload(),
    setCompany(id) { company = id || null; renderPicker(); },
    setDisabled(disabled) { fields.disabled = disabled; },
    collect() {
      if (!collecting) collecting = collectCurrent().catch(error => { announce(error.message); throw error; }).finally(() => { collecting = null; });
      return collecting;
    },
    isDirty() {
      return !!(pasteTitle.value || textBody.value || pending.length ||
        Object.entries(initial).some(([kind,ids]) => ids.size !== selections[kind].size || [...ids].some(id => !selections[kind].has(id))));
    }
  };
}
