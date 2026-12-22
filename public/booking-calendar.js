const tokyoDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Asia/Tokyo', year:'numeric', month:'2-digit', day:'2-digit'
});
const dayLabel = new Intl.DateTimeFormat('ja-JP', {
  timeZone:'UTC', month:'long', day:'numeric', weekday:'short'
});

function validDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const instant = new Date(date + 'T00:00:00Z');
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0,10) === date;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function createBookingCalendar({companies, jobs, refreshCalendar, showDayDeadlines, goToDate}) {
  const section = document.getElementById('my-calendar-section');
  const label = document.getElementById('booking-day-label');
  const add = document.getElementById('booking-add');
  const list = document.getElementById('booking-list');
  const status = document.getElementById('booking-state');
  const companyNames = new Map(companies.map(company => [company.id, company.name]));
  const today = () => tokyoDay.format(new Date());
  let day = today(), month = day.slice(0,7);
  let state = 'loading', bookings = [], counts = new Map();
  let active = false, userKey = null, controller = null, pending = null;
  let editor = null, editorRequest = 0, createIntent = null, notice = '';

  const deadlines = element('button','この日の募集締切を見る','booking-deadlines');
  deadlines.type = 'button';
  deadlines.addEventListener('click', () => showDayDeadlines(day));
  section.append(deadlines);
  add.addEventListener('click', () => openCreate({date:day}));

  function signInLink() {
    const params = new URLSearchParams({calendar:createIntent?.date || day});
    if (createIntent) {
      params.set('newBooking','1');
      if (createIntent.companyId) params.set('bookingCompany',createIntent.companyId);
      if (createIntent.jobId) params.set('bookingJob',createIntent.jobId);
    }
    const link = element('a',createIntent ? 'ログインして予定を追加' : 'ログイン','booking-login');
    link.href = '/signin-with-chatgpt?return_to=' + encodeURIComponent('/?' + params + '#calendar');
    link.target = '_top';
    return link;
  }

  function draw() {
    label.textContent = dayLabel.format(new Date(day + 'T00:00:00Z')) + 'の予定';
    status.replaceChildren();
    list.replaceChildren();
    if (state === 'guest') {
      status.append(element('span',createIntent ? 'ログイン後、選んだ日付で予定を追加できます。' : '予定とESはログインした本人だけが見られます。'),signInLink());
      return;
    }
    if (state === 'error' || state === 'offline') {
      const msg = state === 'offline' ? '予定とESを開くには通信が必要です。' : '予定を読み込めませんでした。';
      const retry = element('button','再読み込み','booking-retry');
      retry.type = 'button';
      retry.addEventListener('click', () => loadMonth(true));
      status.append(element('span',msg),retry);
      return;
    }
    if (state === 'loading') {
      status.textContent = '予定を確認しています。';
      return;
    }
    const items = bookings.filter(item => item.date === day).sort((a,b) =>
      (a.time || '99').localeCompare(b.time || '99') || a.title.localeCompare(b.title,'ja'));
    if (notice) status.textContent = notice;
    if (!items.length) {
      list.append(element('p','この日の予定はありません。','booking-empty'));
      return;
    }
    for (const item of items) {
      const row = element('button','','booking-row');
      row.type = 'button';
      row.append(element('span',item.time || '時刻未定','booking-time'));
      const copy = element('span','','booking-copy');
      const company = companyNames.get(item.companyId);
      if (company) copy.append(element('small',company,'booking-company'));
      copy.append(element('strong',item.title));
      const attachments = (item.esIds?.length || 0) + (item.fileIds?.length || 0);
      if (attachments) copy.append(element('small','ES ' + attachments + '件','booking-count'));
      const arrow = element('span','›','booking-arrow');
      arrow.setAttribute('aria-hidden','true');
      row.append(copy,arrow);
      row.addEventListener('click',() => openExisting(item.id));
      list.append(row);
    }
  }

  function clearRecords(nextState) {
    const hadCounts = counts.size > 0;
    bookings = [];
    counts = new Map();
    state = nextState;
    draw();
    if (hadCounts) refreshCalendar();
  }

  function forgetEditor() {
    editorRequest++;
    editor?.dispose?.();
    editor = null;
  }

  async function request(url, signal) {
    const response = await fetch(url,{cache:'no-store',credentials:'same-origin',signal});
    if (!response.ok) throw Object.assign(new Error('calendar'),{status:response.status});
    return response.json();
  }

  function loadMonth(checkUser = false) {
    controller?.abort();
    const task = new AbortController();
    controller = task;
    if (navigator.onLine === false) {
      clearRecords('offline');
      pending = Promise.resolve();
      return pending;
    }
    if (state !== 'ready') { state = 'loading'; draw(); }
    pending = (async () => {
      try {
        if (checkUser || !userKey) {
          const {user} = await request('/api/me',task.signal);
          if (task !== controller) return;
          const key = user && (user.email || user.name);
          if (key !== userKey && userKey) {
            forgetEditor();
            clearRecords('loading');
          }
          userKey = key || null;
          if (!userKey) { clearRecords('guest'); return; }
        }
        const result = await request('/api/bookings?month=' + month,task.signal);
        if (task !== controller) return;
        if (!Array.isArray(result.bookings)) throw new Error('format');
        bookings = result.bookings;
        counts = new Map();
        for (const item of bookings) counts.set(item.date,(counts.get(item.date) || 0) + 1);
        state = 'ready';
        draw();
        refreshCalendar();
      } catch (error) {
        if (task !== controller || error.name === 'AbortError') return;
        if (error.status === 401) {
          forgetEditor(); userKey = null; clearRecords('guest');
        } else {
          clearRecords(navigator.onLine === false ? 'offline' : 'error');
        }
      }
    })();
    return pending;
  }

  function setMonth(value) {
    if (value === month || !validDate(value + '-01')) return;
    month = value;
    if (!day.startsWith(month + '-')) day = today().startsWith(month + '-') ? today() : month + '-01';
    createIntent = null; notice = '';
    clearRecords('loading');
    if (active) loadMonth();
  }

  function selectDate(value) {
    if (!validDate(value)) return;
    if (value !== day) { createIntent = null; notice = ''; }
    day = value;
    setMonth(day.slice(0,7));
    draw();
  }

  async function saved(change) {
    createIntent = null;
    const sameMonth = month === change.date.slice(0,7);
    goToDate(change.date);
    notice = change.deleted ? '予定を削除しました。' : '予定を保存しました。';
    if (sameMonth) await loadMonth();
    else draw();
  }

  async function getEditor() {
    const {createBookingEditor} = await import('./booking-editor.js');
    editor ??= createBookingEditor({companies,jobs,onSaved:saved});
    return editor;
  }

  function focusGuest() {
    section.scrollIntoView({block:'center',behavior:'smooth'});
    status.querySelector('a')?.focus({preventScroll:true});
  }

  async function waitForLoad() {
    let observed;
    do {
      observed = pending;
      if (observed) await observed;
    } while (observed !== pending && state === 'loading');
  }

  async function openCreate(options = {}) {
    const date = validDate(options.date) ? options.date : day;
    if (date !== day) goToDate(date);
    createIntent = {date,companyId:options.companyId || null,jobId:options.jobId || null};
    const serial = ++editorRequest;
    if (state === 'error' || state === 'offline') await loadMonth(true);
    if (state === 'loading') await waitForLoad();
    if (serial !== editorRequest) return;
    if (state !== 'ready') { draw(); focusGuest(); return; }
    try {
      const module = await getEditor();
      if (serial !== editorRequest || state !== 'ready') return;
      await module.open({...createIntent});
      createIntent = null;
    } catch {
      notice = '予定の入力画面を開けませんでした。もう一度お試しください。'; draw();
    }
  }

  async function openExisting(id) {
    const serial = ++editorRequest;
    const previousDay = day;
    try {
      const [{booking},module] = await Promise.all([request('/api/bookings/' + encodeURIComponent(id)),getEditor()]);
      if (serial !== editorRequest || previousDay !== day || state !== 'ready') return;
      await module.open({date:booking.date,booking});
    } catch (error) {
      if (serial !== editorRequest) return;
      if (error.status === 401) { forgetEditor(); userKey = null; clearRecords('guest'); }
      else {
        notice = error.status === 404 ? 'この予定は削除されています。' : '予定を開けませんでした。もう一度お試しください。';
        await loadMonth(true);
      }
    }
  }

  function start() {
    if (active) return;
    const url = new URL(location.href);
    const params = url.searchParams;
    const restored = params.get('calendar');
    if (url.hash === '#calendar' && validDate(restored)) {
      goToDate(restored);
      if (params.get('newBooking') === '1') {
        const companyId = params.get('bookingCompany'), jobId = params.get('bookingJob');
        const job = jobs.find(item => item.id === jobId);
        createIntent = {date:restored,companyId:job?.companyId || (companyNames.has(companyId) ? companyId : null),jobId:job?.id || null};
      }
      for (const key of ['calendar','newBooking','bookingCompany','bookingJob']) url.searchParams.delete(key);
      history.replaceState(history.state,'',url.pathname + url.search + url.hash);
    }
    active = true;
    draw();
    const toOpen = createIntent;
    loadMonth(true);
    if (toOpen) waitForLoad().then(() => {
      if (createIntent === toOpen && state === 'ready') openCreate(toOpen);
    });
    window.addEventListener('online',() => loadMonth(true));
    window.addEventListener('offline',() => loadMonth());
    window.addEventListener('focus',() => { if (!document.hidden) loadMonth(true); });
    document.addEventListener('visibilitychange',() => { if (!document.hidden) loadMonth(true); });
    window.addEventListener('pagehide',() => {
      controller?.abort(); controller = null;
      forgetEditor(); userKey = null; createIntent = null; notice = '';
      clearRecords('loading');
    });
    window.addEventListener('pageshow',event => { if (event.persisted) loadMonth(true); });
  }

  return {start,setMonth,selectDate,openCreate,onDayCount:date => counts.get(date) || 0};
}
