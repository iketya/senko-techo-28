const types = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
};
export const byteLimit = 5 * 1024 * 1024;

export function fileType(file) {
  const extension = file.name.split('.').pop().toLowerCase();
  return Object.hasOwn(types, extension) ? types[extension] : null;
}
export function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return new Intl.NumberFormat('ja-JP', {maximumFractionDigits: 1}).format(bytes / (1024 * 1024)) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)).toLocaleString('ja-JP') + ' KB';
}
export async function uploadFingerprint(file, target) {
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return JSON.stringify([target,file.name,Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,'0')).join('')]);
}
export function createFileView({get, make, api, ask, companyLabel, normalized, dateFormat}) {
  let files = [], loaded = false, loading = false, sending = false, fixedDestination = false;
  const attempts = new Map();
  function fileError(message) {
    get('file-error').textContent = message;
    get('file-error').hidden = !message;
  }
  function render() {
    const filter = get('list-scope').value, query = normalized(get('query').value);
    const matching = files.filter(file => {
      const scopeMatches = filter === 'all' || (filter === 'common' ? !file.companyId : file.companyId === filter);
      return scopeMatches && normalized(file.filename).includes(query);
    }).sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt) || a.filename.localeCompare(b.filename,'ja'));
    get('file-num').textContent = loaded ? matching.length + '件' : '';
    if (!matching.length) {
      if (!loaded) { get('file-list').replaceChildren(); return; }
      const box = make('div',null,'entry-empty');
      box.append(make('strong', files.length ? '条件に合うファイルはありません' : '保存したファイルはまだありません'),
        make('p',files.length ? 'ファイル名や保存先を変更して探せます。' : '「ファイルを追加」から、PDFやWord（.docx）のESを保存できます。'));
      get('file-list').replaceChildren(box);
      return;
    }
    get('file-list').replaceChildren(...matching.map(file => {
      const card = make('article',null,'entry-card file-card');
      const top = make('div',null,'entry-top'), info = make('div');
      const date = new Date(file.createdAt), time = make('time');
      if (!Number.isNaN(date.getTime())) { time.dateTime = date.toISOString(); time.textContent = dateFormat.format(date); }
      info.append(make('small',formatSize(file.size)), time);
      top.append(make('span',file.companyId ? companyLabel(file.companyId) : '共通'),info);
      const actions = make('div',null,'file-actions'), download = make('a','ダウンロード','es-link');
      download.href = '/api/es-files/' + encodeURIComponent(file.id) + '/download';
      download.download = file.filename;
      download.setAttribute('aria-label',file.filename + 'をダウンロード');
      const remove = make('button','削除','es-link');
      remove.type = 'button'; remove.setAttribute('aria-label',file.filename + 'を削除');
      remove.addEventListener('click',() => ask('ファイルを削除しますか？','「' + file.filename + '」をESノートから削除します。','削除する',() => deleteFile(file)));
      actions.append(download,remove);
      card.append(top,make('strong',file.filename),actions);
      return card;
    }));
  }
  async function ensureLoaded() {
    if (loaded || loading) return;
    loading = true;
    get('file-state').textContent = 'ファイルを読み込んでいます。';
    get('add-file').disabled = true;
    try {
      const response = await api('/api/es-files');
      if (!Array.isArray(response.files)) throw new Error('list');
      files = response.files;
      loaded = true;
      get('file-state').replaceChildren();
      render();
    } catch {
      const retry = make('button','再読み込み','es-button');
      retry.type = 'button';
      retry.addEventListener('click',ensureLoaded);
      get('file-state').replaceChildren(make('span','ファイル一覧を取得できませんでした。'),retry);
    } finally { loading = false; get('add-file').disabled = false; }
  }
  function setCompanies(companies) {
    get('file-destination').replaceChildren(new Option('共通（企業指定なし）',''),
      ...companies.map(c => new Option(c.name,c.id)));
  }
  function setBusy(busy) {
    sending = busy;
    get('file-fields').disabled = busy;
    get('file-destination').disabled = fixedDestination;
    for (const id of ['upload','close-file','cancel-file']) get(id).disabled = busy;
    get('file-progress').textContent = busy ? 'アップロードしています。' : '';
  }
  function openUpload() {
    const filter = get('list-scope').value;
    const destination = get('file-destination');
    fixedDestination = filter !== 'all';
    destination.value = filter === 'common' || filter === 'all' ? '' : filter;
    get('file-input').value = '';
    fileError(''); setBusy(false);
    get('file-editor').showModal();
    (fixedDestination ? get('file-input') : destination).focus();
  }
  function errorText(error) {
    switch (error.status) {
      case 400: case 415: return '保存できませんでした。ファイル名とPDF・Word（.docx）形式を確認してください。';
      case 401: case 403: return 'ログイン状態を確認できません。もう一度ログインしてください。';
      case 409: case 429: return '保存件数の上限や、同じファイルの処理状況を確認してから再度お試しください。';
      case 413: return 'ファイルサイズが上限の5MBを超えています。';
      default: return '通信が完了しませんでした。ファイルと保存先を確認して再度お試しください。';
    }
  }
  async function upload(event) {
    event.preventDefault();
    if (sending) return;
    const file = get('file-input').files[0];
    if (!file) { fileError('ファイルを選んでください。'); return; }
    const type = fileType(file);
    if (!type || !file.name.includes('.')) { fileError('PDF（.pdf）またはWord（.docx）のファイルを選んでください。'); return; }
    if (!file.size || file.size > byteLimit) { fileError('空のファイルは保存できません。5MB以内のファイルを選んでください。'); return; }
    const target = get('file-destination').value;
    setBusy(true); fileError('');
    try {
      const fingerprint = await uploadFingerprint(file,target);
      if (!attempts.has(fingerprint)) attempts.set(fingerprint,crypto.randomUUID());
      const response = await api('/api/es-files?company=' + encodeURIComponent(target), {method:'POST', body:file, headers:{
        'Content-Type':type, 'X-ES-Filename':encodeURIComponent(file.name),'Idempotency-Key':attempts.get(fingerprint)
      }});
      if (!response.file?.id) throw new Error('upload');
      attempts.delete(fingerprint);
      files = [response.file,...files.filter(item => item.id !== response.file.id)];
      get('query').value = '';
      get('file-editor').close();
      get('message').textContent = '「' + file.name + '」を' + (target ? companyLabel(target) : '共通') + 'に保存しました。';
      if (loaded) render();
      else await ensureLoaded();
    } catch (error) { fileError(errorText(error)); }
    finally { setBusy(false); }
  }
  const deleting = new Set();
  async function deleteFile(file) {
    if (deleting.has(file.id)) return;
    deleting.add(file.id);
    try {
      await api('/api/es-files/' + encodeURIComponent(file.id), {method:'DELETE'});
    } catch (error) {
      if (error.status !== 404) { get('message').textContent = 'ファイルを削除できませんでした。再度お試しください。'; return; }
    } finally { deleting.delete(file.id); }
    files = files.filter(item => item.id !== file.id);
    render(); get('message').textContent = '「' + file.filename + '」を一覧から削除しました。';
  }
  get('add-file').addEventListener('click',openUpload);
  get('file-form').addEventListener('submit',upload);
  get('file-input').addEventListener('change',() => fileError(''));
  get('file-editor').addEventListener('cancel',event => { if (sending) event.preventDefault(); });
  for (const id of ['close-file','cancel-file']) get(id).addEventListener('click',() => { if (!sending) get('file-editor').close(); });
  return {render,ensureLoaded,setCompanies};
}
