const byId = id => document.getElementById(id);
const benefitGroups = [
  ['住宅補助・寮・社宅', /住宅(手当|補助|支援)|家賃|独身寮|社宅|社員寮/],
  ['育児・子育て支援', /育児|子育て|託児|保育/],
  ['財形貯蓄・持株会', /財形|持株|持ち株/],
  ['資格取得支援', /資格取得|資格補助|資格試験補助/]
];
const form = byId('preferences');
const status = byId('status');
let companies = [], records = {}, ranked = [], visible = 0;
function node(tag, text) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  return item;
}
function link(label, url) {
  const item = node('a', label);
  item.href = url;
  return item;
}
for (const [index, [label]] of benefitGroups.entries()) {
  const choice = node('label');
  const input = node('input');
  input.type = 'checkbox'; input.name = 'benefit'; input.value = index;
  choice.append(input, label);
  byId('benefits').append(choice);
}
function evaluate(company, sector, minimum, degree, benefits) {
  const record = records[company.id] || {};
  const reasons = [];
  let score = 0;
  function add(match, reason) {
    if (match) score++;
    reasons.push(reason);
  }
  if (sector) add(company.sector === sector, '業界：' + company.sector);
  if (minimum) {
    const pay = record.pay;
    const amount = pay?.unit === '月給' ? pay[degree] : null;
    add(Number.isFinite(amount) && amount >= minimum,
      Number.isFinite(amount) ? '初任給：月給' + amount.toLocaleString('ja-JP') + '円（' + pay.period + '）' : '初任給：対象学歴の月給は未確認');
  }
  for (const index of benefits) {
    const [label, pattern] = benefitGroups[index];
    const detail = record.benefits?.items?.find(item => pattern.test(item));
    add(Boolean(detail), detail ? '制度：' + detail : label + '：掲載資料では未確認');
  }
  return {company, score, reasons, scope:minimum ? record.pay?.scope : ''};
}
function showMore() {
  for (const {company, score, reasons, scope} of ranked.slice(visible, visible + 9)) {
    const card = node('article');
    card.append(node('small', score + ' / ' + reasons.length + ' 条件に一致'), node('h3', company.name), node('span', company.industry));
    const list = node('ul');
    reasons.forEach(reason => list.append(node('li', reason)));
    card.append(list);
    if (scope) card.append(node('p', scope));
    const links = node('div'); links.className = 'result-links';
    links.append(link('企業ページ','/#company/' + company.id), link('待遇・出典','/compare?c=' + company.id));
    card.append(links); byId('matches').append(card);
  }
  visible += 9;
  byId('more').hidden = visible >= ranked.length;
}
byId('more').addEventListener('click', showMore);
function clearResults() {
  byId('result').hidden = true;
  byId('matches').replaceChildren();
  status.textContent = '希望条件を1つ以上選んでください。';
}
form.addEventListener('input', clearResults);
form.addEventListener('reset', clearResults);
form.addEventListener('submit', event => {
  event.preventDefault();
  const sector = byId('sector-choice').value;
  const minimum = Number(byId('minimum').value);
  const benefits = new FormData(form).getAll('benefit').map(Number);
  clearResults();
  if (!sector && !minimum && !benefits.length) { byId('sector-choice').focus(); return; }
  ranked = companies.map(company => evaluate(company, sector, minimum, byId('degree').value, benefits))
    .filter(row => row.score > 0)
    .sort((a,b) => b.score - a.score || a.company.name.localeCompare(b.company.name, 'ja'));
  visible = 0; status.textContent = '';
  byId('summary').textContent = ranked.length ? ranked.length + '社が1つ以上の条件に一致しました。一致数が多い順、同数は企業名順です。' : '一致を確認できる企業はありません。条件を変更して再診断できます。';
  const compare = byId('compare-best');
  compare.hidden = !ranked.length;
  compare.textContent = ranked.length > 1 ? '上位' + Math.min(ranked.length, 3) + '社を比較する' : '企業比較を見る';
  compare.href = '/compare?c=' + ranked.slice(0,3).map(row => row.company.id).join(',');
  byId('result').hidden = false; showMore(); byId('result-title').focus();
});
async function load() {
  async function read(path) {
    const res = await fetch(path);
    if (!res.ok) throw Error();
    return res.json();
  }
  try {
    const [directory, comparison] = await Promise.all([read('/data.json'),read('/comparison-data.json')]);
    companies = directory.companies; records = comparison.records;
    for (const sector of [...new Set(companies.map(c => c.sector))].sort((a,b) => a.localeCompare(b,'ja'))) {
      byId('sector-choice').add(new Option(sector,sector));
    }
    byId('submit').disabled = false; clearResults();
  } catch { status.textContent = '掲載データを取得できませんでした。ページを再読み込みしてください。'; }
}
load();
