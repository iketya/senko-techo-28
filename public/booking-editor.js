import {createBookingAttachments} from './booking-attachments.js';

const japanDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'
});
const normalizeName = value => value.normalize('NFKC').trim().toLocaleLowerCase('ja');

async function writeBooking(path, options) {
  const response = await fetch(path,{credentials:'same-origin',cache:'no-store',...options});
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const error = new Error(result?.message || result?.error || '予定を保存先に反映できませんでした。通信状況を確認してもう一度お試しください。');
    error.status = response.status;
    throw error;
  }
  return result;
}

export function createBookingEditor({companies,jobs,onSaved}) {
  const companyNames = new Map(companies.map(c => [normalizeName(c.name),c]));
  const companyIds = new Map(companies.map(c => [c.id,c]));
  const jobIds = new Map(jobs.map(j => [j.id,j]));
  const sortedCompanies = [...companies].sort((a,b) => a.name.localeCompare(b.name,'ja'));
  let active = null;
  let release = null;

  function open({date,booking = null,companyId = null,jobId = null} = {}) {
    if (active?.open) {
      active.focus();
      return;
    }
    const dialog = document.createElement('dialog');
    active = dialog;
    const controller = new AbortController();
    release = () => {
      controller.abort();
      if (dialog.open) dialog.close();
      dialog.remove();
      active = null;
      release = null;
    };
    dialog.className = 'booking-editor';
    dialog.setAttribute('aria-labelledby','booking-editor-title');
    dialog.innerHTML = `
      <form class="booking-form">
        <header class="be-heading">
          <h2 id="booking-editor-title"></h2>
          <button type="button" class="be-close" aria-label="閉じる">×</button>
        </header>
        <div class="be-body">
          <fieldset class="be-fields" aria-label="予定の内容">
            <label>予定名 <small>必須</small><input name="title" required maxlength="160" placeholder="例：一次面接" autocomplete="off"></label>
            <div class="be-datetime">
              <label>日付 <small>必須</small><input name="date" type="date" required></label>
              <label>開始時刻 <small>日本時間</small><input name="time" type="time" aria-describedby="booking-time-hint"></label>
            </div>
            <span class="be-hint" id="booking-time-hint">時間が未定の予定は空欄で登録できます。</span>
            <label>企業<input name="company" type="text" list="booking-company-options" placeholder="企業名を入力して選択" autocomplete="off"></label>
            <datalist id="booking-company-options"></datalist>
            <label>募集<select name="job"></select></label>
            <div class="be-booking-source">
              <a target="_blank" rel="noopener noreferrer" hidden></a>
              <span>企業への予約は募集元の案内に沿って行い、確定した日時を自分のカレンダーに保存できます。</span>
            </div>
            <label>メモ<textarea name="note" rows="2" maxlength="3000" placeholder="会場・オンライン面接のURLなど"></textarea></label>
          </fieldset>
          <div class="be-attachments"></div>
          <p class="be-hint">予定と添付ESは本人のアカウントで管理します。<a href="/privacy" target="_blank" rel="noopener">利用目的・削除・お問い合わせ（別タブ）</a></p>
          <p class="be-error" role="alert" hidden></p>
        </div>
        <footer class="be-actions">
          <button type="button" class="be-remove">予定を削除</button>
          <button type="button" class="be-cancel">閉じる</button>
          <button type="submit" class="be-primary"></button>
        </footer>
        <section class="be-confirm" aria-labelledby="booking-confirm-title" hidden>
          <h3 id="booking-confirm-title"></h3>
          <p></p>
          <div><button type="button" class="be-back">戻る</button><button type="button" class="be-accept"></button></div>
        </section>
      </form>`;
    const find = selector => dialog.querySelector(selector);
    const form = find('form');
    const field = name => form.elements.namedItem(name);
    const titleInput = field('title'), dateInput = field('date'), timeInput = field('time');
    const companyInput = field('company'), jobSelect = field('job'), noteInput = field('note');
    const originalJobId = booking?.jobId || jobId || '';
    let currentCompanyId = booking?.companyId || companyId || jobIds.get(originalJobId)?.companyId || null;
    let tracking = false;
    let dirty = false;
    let busy = false;
    let confirmMode = null;
    let outdated = false;
    const key = crypto.randomUUID();
    const saveButton = find('.be-primary');
    const removeButton = find('.be-remove');
    const closeButton = find('.be-close');
    const errorBox = find('.be-error');
    const confirmPanel = find('.be-confirm');
    const acceptButton = find('.be-accept');
    const formBody = find('.be-body');
    const actions = find('.be-actions');
    const fields = find('.be-fields');

    find('#booking-editor-title').textContent = booking ? '予定の詳細・編集' : '予定を追加';
    saveButton.textContent = booking ? '変更を保存' : '予定を追加';
    removeButton.hidden = !booking;
    titleInput.value = booking?.title || jobIds.get(originalJobId)?.title || '';
    dateInput.value = booking?.date || date || japanDate.format(new Date());
    timeInput.value = booking?.time || '';
    companyInput.value = companyIds.get(currentCompanyId)?.name || '';
    noteInput.value = booking?.note || '';
    find('datalist').replaceChildren(...sortedCompanies.map(c => new Option(c.name,c.name)));

    const sourceLink = find('.be-booking-source a');
    function updateSourceLink() {
      const selectedJob = jobIds.get(jobSelect.value);
      const validUrl = raw => {
        try {
          const url = new URL(raw);
          return ['https:','http:'].includes(url.protocol) ? url : null;
        } catch { return null; }
      };
      const urls = [selectedJob?.url,selectedJob?.extraUrl].map(validUrl).filter(Boolean);
      const recruit = urls.find(url => !/^(?:www\.)?(x|twitter)\.com$/i.test(url.hostname)) || urls[0];
      const target = recruit || validUrl(companyIds.get(currentCompanyId)?.home);
      sourceLink.hidden = !target;
      if (target) {
        sourceLink.href = target.href;
        sourceLink.textContent = recruit ? '募集・予約ページを開く' : '企業サイトを開く';
      } else sourceLink.removeAttribute('href');
    }
    function setJobs(choice = '') {
      const available = jobs.filter(j => j.companyId === currentCompanyId);
      const prompt = currentCompanyId ? '募集を指定しない' : '企業を選ぶと募集を選べます';
      const options = [new Option(prompt,''),...available.map(j => new Option(j.title,j.id))];
      if (choice && !available.some(j => j.id === choice) && booking?.jobId === choice) {
        options.push(new Option('保存時の募集（現在は掲載終了）',choice));
      }
      jobSelect.replaceChildren(...options);
      jobSelect.value = choice;
      jobSelect.disabled = !currentCompanyId;
      updateSourceLink();
    }
    setJobs(originalJobId);
    const attachments = createBookingAttachments({
      container:find('.be-attachments'),companies,companyId:currentCompanyId,signal:controller.signal,
      esIds:booking?.esIds || [],fileIds:booking?.fileIds || []
    });
    if (attachments.ready) void attachments.ready.catch(() => {});
    const markDirty = () => { if (tracking && !busy) dirty = true; };
    form.addEventListener('input',markDirty);
    form.addEventListener('change',markDirty);
    function syncCompany() {
      const typed = normalizeName(companyInput.value);
      const match = companyNames.get(typed);
      companyInput.setCustomValidity(typed && !match ? '候補から企業を選ぶか、空欄にしてください。' : '');
      const next = match?.id || null;
      if (next !== currentCompanyId) {
        currentCompanyId = next;
        setJobs();
        attachments.setCompany(next);
      }
    }
    companyInput.addEventListener('input',syncCompany);
    companyInput.addEventListener('change',syncCompany);
    jobSelect.addEventListener('change',() => {
      updateSourceLink();
      if (!titleInput.value.trim() && jobSelect.value) titleInput.value = jobIds.get(jobSelect.value)?.title || '';
    });
    titleInput.addEventListener('input',() => titleInput.setCustomValidity(''));
    function setBusy(value) {
      busy = value;
      fields.disabled = value;
      closeButton.disabled = value;
      actions.querySelectorAll('button').forEach(button => { button.disabled = value; });
      saveButton.disabled = value || outdated;
      removeButton.disabled = value || outdated;
      attachments.setDisabled(value);
      if (value) form.setAttribute('aria-busy','true');
      else form.removeAttribute('aria-busy');
    }
    function report(error) {
      errorBox.hidden = false;
      if (error?.status === 401) {
        errorBox.textContent = 'ログインの有効期限が切れました。別のタブでログインしたあと、もう一度お試しください。 ';
        const login = document.createElement('a');
        login.textContent = 'ログインを開く';
        login.href = '/signin-with-chatgpt?return_to=' + encodeURIComponent('/');
        login.target = '_blank';
        login.rel = 'noopener';
        errorBox.append(login);
      } else if (booking && (error?.status === 409 || error?.status === 404) && error?.bookingWrite) {
        outdated = true;
        errorBox.textContent = 'この予定は別の画面で変更または削除されています。必要な入力を控えてから閉じ、カレンダーで最新の予定を開いてください。';
      } else {
        errorBox.textContent = error instanceof TypeError ? '通信できませんでした。入力はこの画面に残っています。接続後にもう一度お試しください。' :
          error?.message || '保存できませんでした。もう一度お試しください。';
      }
      errorBox.scrollIntoView({block:'nearest'});
    }
    function finish(change) {
      if (!dialog.open || controller.signal.aborted) return;
      dirty = false;
      dialog.close();
      onSaved(change);
    }
    async function save(event) {
      event.preventDefault();
      if (busy || confirmMode || outdated) return;
      syncCompany();
      if (!titleInput.value.trim()) titleInput.setCustomValidity('予定名を入力してください。');
      if (!form.reportValidity()) return;
      errorBox.hidden = true;
      setBusy(true);
      let changed;
      try {
        const attachmentIds = await attachments.collect();
        if (controller.signal.aborted) return;
        const body = {
          title:titleInput.value.trim(),date:dateInput.value,time:timeInput.value,companyId:currentCompanyId,
          jobId:jobSelect.value || null,note:noteInput.value,...attachmentIds
        };
        if (booking) body.version = booking.version;
        const path = booking ? '/api/bookings/' + encodeURIComponent(booking.id) : '/api/bookings';
        const headers = {'Content-Type':'application/json'};
        if (!booking) headers['Idempotency-Key'] = key;
        const result = await writeBooking(path,{method:booking ? 'PUT' : 'POST',headers,body:JSON.stringify(body),signal:controller.signal})
          .catch(error => { error.bookingWrite = true; throw error; });
        if (!result.booking?.id) throw new Error('保存結果を確認できませんでした。もう一度お試しください。');
        changed = {date:result.booking.date,id:result.booking.id};
      } catch (error) {
        report(error);
      } finally {
        setBusy(false);
      }
      if (changed) finish(changed);
    }
    function showConfirm(mode) {
      confirmMode = mode;
      formBody.hidden = true;
      actions.hidden = true;
      confirmPanel.hidden = false;
      const removing = mode === 'remove';
      find('#booking-confirm-title').textContent = removing ? 'この予定を削除しますか？' : '編集を終了しますか？';
      confirmPanel.querySelector('p').textContent = removing ? '添付したESは、ESノートから引き続き開けます。' : '保存していない変更は破棄されます。';
      acceptButton.textContent = removing ? '予定を削除する' : '変更を破棄';
      find('.be-back').focus();
    }
    function cancelConfirm() {
      confirmMode = null;
      formBody.hidden = false;
      actions.hidden = false;
      confirmPanel.hidden = true;
      closeButton.focus({preventScroll:true});
    }
    async function acceptConfirm() {
      if (busy || !confirmMode) return;
      if (confirmMode === 'discard') { dialog.close(); return; }
      cancelConfirm();
      errorBox.hidden = true;
      setBusy(true);
      let removed = false;
      try {
        await writeBooking('/api/bookings/' + encodeURIComponent(booking.id) + '?version=' + booking.version,{method:'DELETE',signal:controller.signal});
        removed = true;
      } catch (error) {
        error.bookingWrite = true;
        report(error);
      } finally {
        setBusy(false);
      }
      if (removed) finish({date:booking.date,id:booking.id,deleted:true});
    }
    function requestClose() {
      if (busy) return;
      if (confirmMode) { cancelConfirm(); return; }
      if (dirty || attachments.isDirty?.()) showConfirm('discard');
      else dialog.close();
    }
    form.addEventListener('submit',save);
    closeButton.addEventListener('click',requestClose);
    find('.be-cancel').addEventListener('click',requestClose);
    removeButton.addEventListener('click',() => showConfirm('remove'));
    find('.be-back').addEventListener('click',cancelConfirm);
    acceptButton.addEventListener('click',acceptConfirm);
    dialog.addEventListener('cancel',event => {event.preventDefault();requestClose();});
    dialog.addEventListener('close',() => {
      controller.abort();
      if (active === dialog) { active = null; release = null; }
      dialog.remove();
    },{once:true});
    document.body.append(dialog);
    dialog.showModal();
    closeButton.focus({preventScroll:true});
    tracking = true;
  }
  return {open,dispose() { release?.(); }};
}
