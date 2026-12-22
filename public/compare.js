const byId = id => document.getElementById(id);
const capacity = 3;
const storageKey = 'senkotecho:compare:v1';
const colors = ['#3967b0', '#3d897f', '#ad7545'];
const yen = new Intl.NumberFormat('ja-JP');
let companies = [], selected = [], records = {}, checked = '';
let companyById = new Map(), replaceAt = -1, pendingAdd;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function link(text, href, external = false) {
  const a = element('a', text);
  a.href = href;
  if (external) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  return a;
}
function button(label, handle, css) {
  const b = element('button', label, css);
  b.type = 'button';
  b.addEventListener('click', handle);
  return b;
}
const norm = value => String(value).normalize('NFKC').toLowerCase().replace(/[・\s－-]/g, '');
function readList(key) {
  try { const value = JSON.parse(localStorage.getItem(key)); return Array.isArray(value) ? value : null; }
  catch { return null; }
}
function valid(list) { return [...new Set(list.filter(id => companyById.has(id)))].slice(0, capacity); }
function comparisonUrl() {
  const url = new URL('compare.html', location.href);
  url.searchParams.set('c', selected.join(','));
  return url;
}
function storeSelection() {
  history.replaceState(null, '', comparisonUrl());
  try { localStorage.setItem(storageKey, JSON.stringify(selected)); } catch {}
}
function update(message = '') {
  storeSelection();
  render();
  byId('status').textContent = message;
}
function setOptions(select, values, first) {
  select.replaceChildren(new Option(first,''),
    ...[...new Set(values)].sort((a,b) => a.localeCompare(b,'ja')).map(v => new Option(v,v)));
}
function refreshIndustries() {
  const sector = byId('pick-sector').value;
  setOptions(byId('pick-industry'),companies.filter(c => !sector || sector === c.sector).map(c => c.industry),'すべての業種');
}
function openPicker(index = -1) {
  replaceAt = index;
  byId('picker-heading').textContent = index >= 0 ? '入れ替える企業を探す' : '比較する企業を選ぶ';
  byId('find').value = '';
  byId('pick-sector').value = '';
  refreshIndustries(); showChoices();
  byId('picker').showModal();
  byId('find').focus();
}
function showChoices() {
  const query = norm(byId('find').value.trim());
  const sector = byId('pick-sector').value, industry = byId('pick-industry').value;
  const matches = companies.filter(c => (!sector || c.sector === sector) && (!industry || c.industry === industry) &&
    (!query || [c.name,...c.aliases].some(n => norm(n).includes(query))));
  byId('pick-count').textContent = matches.length + '社';
  const choices = matches.map(c => {
    const b = button(c.name, () => {
      if (replaceAt >= 0) selected[replaceAt] = c.id;
      else if (selected.length < capacity) selected.push(c.id);
      byId('picker').close();
      update(c.name + 'を比較表に表示しました。');
    });
    b.disabled = selected.includes(c.id);
    b.append(element('small',b.disabled ? '選択中' : c.industry + (c.verifiedMember ? '' : ' · 参考企業')));
    return b;
  });
  byId('choices').replaceChildren(...(choices.length ? choices : [element('p','条件に合う企業はありません。')]));
}
function chooseReplacement(id) {
  byId('replace-info').textContent = companyById.get(id).name + 'を追加するには、比較中の3社から入れ替える企業を選んでください。';
  byId('replace-choices').replaceChildren(...selected.map((old,i) => button(companyById.get(old).name, () => {
    selected[i] = id;
    byId('replace').close();
    update(companyById.get(id).name + 'を比較表に表示しました。');
  })));
  byId('replace').showModal();
}
function slot(id, index) {
  const c = companyById.get(id), card = element('article',null,'choice-card');
  card.style.setProperty('--accent',colors[index]);
  const actions = element('div',null,'choice-actions');
  const change = button('入れ替え',() => openPicker(index));
  change.setAttribute('aria-label', c.name + 'を入れ替え');
  const remove = button('削除',() => {
    selected = selected.filter(item => item !== id);
    update(c.name + 'を比較表から外しました。');
  },'remove');
  remove.setAttribute('aria-label',c.name + 'を比較表から削除');
  actions.append(change,link('企業ページ','index.html#company/'+id),remove);
  card.append(element('small',c.sector + ' ／ ' + c.industry + (c.verifiedMember ? '' : ' · 参考企業')),element('strong',c.name),actions);
  return card;
}
function source(item, fallback = '企業の公表資料') {
  const links = element('div',null,'metric-source');
  if (item.filingUrl) links.append(link('有価証券報告書',item.filingUrl,true));
  links.append(link(item.publisher || fallback,item.url,true));
  links.append(period('確認日 ' + (item.checked || checked).replaceAll('-','/')));
  return links;
}
function unknown() { return element('span','未確認','unknown'); }
function number(value,unit) {
  const box = element('div');
  box.append(element('strong',yen.format(value),'metric-number'),element('span',unit,'metric-unit'));
  return box;
}
function period(value) { return element('span',value,'metric-period'); }
function details(value) { return element('div',value,'metric-condition'); }
function periodDate(value) { return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.replace(/-/g,'/') + ' 期末' : value; }
function payCell(p,degree) {
  if (!p || p[degree] == null) return unknown();
  const fragment = document.createDocumentFragment();
  fragment.append(number(p[degree],p.unit === '年俸' ? '円／年' : '円／月'),period(p.period));
  return fragment;
}
function payTerms(p,notice) {
  if (!p && notice) {
    const box = element('div');
    box.append(details(notice.scope),period(notice.period),source(notice,'企業の採用案内'));
    return box;
  }
  if (!p) return unknown();
  const box = element('div');
  box.append(details(p.scope),period(p.period),source(p,'募集要項・初任給の出典'));
  return box;
}
function annualCell(a) {
  if (!a) return unknown();
  const box = element('div');
  box.append(number(a.yen,'円／年'),period(periodDate(a.period)),details(a.scope),source(a,'平均年間給与の出典'));
  return box;
}
function benefitsCell(b) {
  if (!b) return unknown();
  const box = element('div'), list = element('ul',null,'benefit-list');
  list.append(...b.items.map(t => element('li',t)));
  box.append(list);
  if (b.period) box.append(period(b.period));
  box.append(source(b,'福利厚生の出典'));
  if (b.corporateNumber) box.append(period('法人番号 ' + b.corporateNumber));
  return box;
}
function workCell(w,unit) {
  if (!w) return unknown();
  const box = element('div');
  box.append(number(w.value,unit),period(w.period),details(w.scope),source(w,'勤務実績の出典'));
  if (w.corporateNumber) box.append(period('法人番号 ' + w.corporateNumber));
  return box;
}
const rows = [
  ['学部卒の初任給',r => payCell(r.pay,'bachelor')],
  ['修士卒の初任給',r => payCell(r.pay,'master')],
  ['初任給の適用条件',r => payTerms(r.pay,r.notice)],
  ['平均年間給与',r => annualCell(r.annual)],
  ['福利厚生',r => benefitsCell(r.benefits)],
  ['月平均残業時間',r => workCell(r.work?.overtime,'時間／月')],
  ['有給休暇取得率',r => workCell(r.work?.leave,'％')],
  ['企業公式サイト',(_,c) => link('公式サイトを開く ↗',c.home,true)]
];
function renderMatrix() {
  const panel = byId('matrix');
  if (!selected.length) { panel.replaceChildren(element('p','「企業を追加」から比較する企業を選んでください。','no-compare')); return; }
  const scroll = element('div',null,'matrix-wrap');
  scroll.tabIndex = 0; scroll.setAttribute('role','region'); scroll.setAttribute('aria-label','企業別の条件比較表。画面幅に応じて横スクロールできます。');
  const table = element('table',null,'matrix-table');
  table.style.setProperty('--cols',selected.length);
  const colgroup = element('colgroup');
  colgroup.append(element('col',null,'labels'),...selected.map(() => element('col')));
  table.append(colgroup);
  const header = table.createTHead().insertRow();
  for (const title of ['比較項目', ...selected.map(id => companyById.get(id).name)]) {
    const th = element('th',title); th.scope = 'col'; header.append(th);
  }
  const body = table.createTBody();
  for (const [title,cellContent] of rows) {
    const tr = body.insertRow(), th = element('th',title); th.scope = 'row'; tr.append(th);
    for (const id of selected) tr.insertCell().append(cellContent(records[id] || {},companyById.get(id)));
  }
  scroll.append(table);
  const note = element('p','初任給は対象年度・職種・手当の条件付きです。平均年間給与は記載した法人の従業員の実績です。「未確認」の項目は、確認できた資料からは回答できません。','compare-note');
  const credit = element('p','働き方の指標の一部は、厚生労働省「職場情報総合サイト（しょくばらぼ）」の企業公表データ（2026年11月26日版）を加工して掲載しています。各欄に実績の対象者と期間を記載しています。','compare-note');
  panel.replaceChildren(note,element('p','表を左右にスクロールできます。','scroll-hint'),scroll,credit);
}
function render() {
  const slots = selected.map(slot);
  if (selected.length < capacity) {
    const add = button('企業を追加',() => openPicker(),'add-card');
    const plus = element('span','＋'); plus.setAttribute('aria-hidden','true'); add.prepend(plus); slots.push(add);
  }
  byId('slots').replaceChildren(...slots);
  byId('selection-count').textContent = selected.length + ' / ' + capacity + '社';
  byId('share').disabled = !selected.length;
  renderMatrix();
}
byId('find').addEventListener('input',showChoices);
byId('pick-sector').addEventListener('change',() => { refreshIndustries(); showChoices(); });
byId('pick-industry').addEventListener('change',showChoices);
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click',() => byId(b.dataset.close).close()));
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click',e => { if (e.target === d) {
  const bounds = d.getBoundingClientRect();
  if (e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom) d.close();
}}));
byId('share').addEventListener('click',async () => {
  const url = comparisonUrl().href;
  try { await navigator.clipboard.writeText(url); byId('status').textContent = '比較リンクをコピーしました。'; }
  catch { byId('share-url').value = url; byId('share-dialog').showModal(); byId('share-url').select(); }
});
async function loadJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error('load');
  return response.json();
}
async function start() {
  const [directory,comparison] = await Promise.all([loadJson('data.json'),loadJson('comparison-data.json')]);
  companies = directory.companies.slice().sort((a,b) => a.name.localeCompare(b.name,'ja'));
  companyById = new Map(companies.map(c => [c.id,c]));
  records = comparison.records; checked = comparison.checked;
  byId('checked').textContent = '最新の資料確認　' + (comparison.latestFactChecked || checked).replace(/-/g,'.');
  const saved = new Set(readList('senkotecho:saved:v1') || []);
  byId('saved-count').textContent = directory.jobs.filter(j => saved.has(j.id)).length;
  setOptions(byId('pick-sector'),companies.map(c => c.sector),'すべての業界');
  const params = new URL(location.href).searchParams, stored = readList(storageKey);
  const add = params.get('add');
  const defaults = companies.filter(c => ['日立製作所','三菱電機'].includes(c.name)).map(c => c.id);
  selected = valid(params.has('c') ? params.get('c').split(',') : stored ?? (add ? [] : defaults));
  if (companyById.has(add) && !selected.includes(add)) {
    if (selected.length < capacity) selected.push(add);
    else pendingAdd = add;
  }
  update();
  if (pendingAdd) chooseReplacement(pendingAdd);
}
start().catch(() => {
  const box = element('p','比較データを読み込めませんでした。 ');
  box.append(button('再読み込み',() => location.reload(),'share-btn'));
  byId('slots').replaceChildren(box);
});
