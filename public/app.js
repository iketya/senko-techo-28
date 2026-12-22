import {createBookingCalendar} from './booking-calendar.js';
const $ = id => document.getElementById(id);
const paths = {
 bookmark:'M6 4h12v17l-6-4-6 4z', search:'m20 20-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0', calendar:'M4 7h16v14H4z M4 10h16 M8 3v5 M16 3v5', list:'M8 5h12 M8 12h12 M8 19h12 M4 5h.1 M4 12h.1 M4 19h.1', clock:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M12 6v6l4 2', right:'m9 6 6 6-6 6', left:'m15 6-6 6 6 6', close:'m6 6 12 12 M18 6 6 18', external:'M14 3h7v7 M21 3 11 13 M10 5H4v15h15v-6', info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M12 11v6 M12 7h.01', sort:'M4 6h14 M4 11h10 M4 16h6 M18 12v8m-3-3 3 3 3-3', refresh:'M20 9a8 8 0 0 0-14-3L3 9 M3 4v5h5 M4 15a8 8 0 0 0 14 3l3-3m0 5v-5h-5', building:'M4 21h16 M6 20V4h12v16 M9 8h1m4 0h1m-6 4h1m4 0h1m-6 4h1m4 0h1', file:'M6 3h9l4 4v14H6z M14 3v5h5 M9 12h7m-7 4h7', check:'m4 12 5 5L20 6'
};
function icon(key){return '<svg aria-hidden="true" class="ui-icon" viewBox="0 0 24 24"><path d="'+paths[key]+'"/></svg>'}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function opt(v,label=v){return '<option value="'+esc(v)+'">'+esc(label)+'</option>'}
function norm(s){return String(s||'').normalize('NFKC').toLocaleLowerCase('ja').replace(/[\s・ー‐-]/g,'')}
const jp = (a,b)=>a.localeCompare(b,'ja');
const zoneDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'});
const today=()=>zoneDate.format(new Date());
function dateKey(y,m,d){return y+'-'+String(m+1).padStart(2,'0')+'-'+String(d).padStart(2,'0')}
function dateLabel(d,year=false){if(!d)return '';const [y,m,day]=d.split('-').map(Number);return (year?y+'/':'')+m+'/'+day+'（'+'日月火水木金土'[new Date(Date.UTC(y,m-1,day)).getUTCDay()]+'）'}
const types=['すべて','本選考','インターン','イベント','マイページ'];
const typeLabels={'インターン':'インターン','マイページ':'登録案内'};
const tagClass={'インターン':'tag-intern','イベント':'tag-event','マイページ':'tag-portal'};
const companyById=new Map(), jobById=new Map(), jobsByCompany=new Map();
let data, saved=new Set(), query='', sector='', industry='', company='', type='すべて', dateFilter='', showClosed=false, sort='deadline', limit=16, companyMode='全企業';
let view='jobs', timer, includeRelated=false;
let bookingCalendar, calendarDay=today();
const initial=today().split('-').map(Number);let month=new Date(Date.UTC(initial[0],initial[1]-1,1));
function status(j){
 if(j.status==='受付終了')return '受付終了';
 const now=Date.now(),t=today();
 if(j.deadline&&(j.deadline<t||(j.time&&now>=Date.parse(j.deadline+'T'+j.time+':00+09:00'))))return '受付終了';
 if(j.starts&&t<j.starts)return '受付予定';
 if(j.status==='受付予定'&&j.starts&&t>=j.starts)return '受付状況を確認';
 if(!j.deadline&&j.status==='受付中'&&t>(j.checked||data.checked))return '受付状況を確認';
 return j.status;
}
function deadlineText(j,long=false){return j.deadline?dateLabel(j.deadline,long)+(j.time?' '+j.time:j.timeNote?' '+j.timeNote:''):'公式ページで確認'}
function saveIcon(id){return '<button class="save '+(saved.has(id)?'on':'')+'" data-save="'+id+'" aria-label="'+(saved.has(id)?'保存を解除':'募集を保存')+'" aria-pressed="'+saved.has(id)+'">'+icon('bookmark')+'</button>'}
function badge(j){return '<span class="type-tag '+(tagClass[j.type]||'')+'">'+esc(typeLabels[j.type]||j.type)+'</span>'}
function sourceMark(j){return [j.url,j.extraUrl,...(j.otherUrls||[])].some(isX)?'<span class="x-mark">𝕏 公式X</span>':''}
function statusTag(j){const s=status(j);return '<span class="status '+(s==='受付中'?'open':s==='受付予定'?'soon':'')+'">'+esc(s)+'</span>'}
const monoMap={'楽天グループ':['R','#a8173a','#fbe8ed'],'NTTドコモ':['d','#ad1e3b','#fbe9ec'],'サイバーエージェント':['CA','#27744b','#e6f4e8'],'キリンホールディングス':['KIRIN','#a02c39','#f8e9ec'],'任天堂':['N','#b2293b','#fbeaed'],'日立製作所':['H','#9a232c','#f8ebeb'],'LINEヤフー':['LY','#18804c','#e6f6e8'],'デンソー':['D','#b52d34','#fce9e8'],'マツダ':['M','#34435d','#e9edf3'],'PwCコンサルティング':['PwC','#ad5919','#fff0d9'],'アクセンチュア':['>','#7b32ba','#f3eaff'],'ソニーグループ':['S','#293448','#e8ecf3'],'講談社':['講','#455086','#eaf0fc'],'サントリーホールディングス':['S','#157b9b','#e5f4fa']};
const hues=[['#3c5893','#e9effa'],['#387666','#e8f2ef'],['#976635','#f8efe2'],['#765993','#f1ecf5'],['#475b76','#eaf0f6'],['#8c4b50','#faeeee']];
function monogram(c){let e=monoMap[c.name];if(!e){const seed=Array.from(c.name).reduce((a,v)=>a+v.codePointAt(0),0);const label=c.name.match(/^[A-Za-z]{2,3}/)?.[0]||Array.from(c.name)[0];e=[label,...hues[seed%hues.length]]}return '<span aria-hidden="true" class="monogram '+(e[0].length>2?'wide':'')+'" style="--tone:'+e[1]+';--tint:'+e[2]+'">'+esc(e[0])+'</span>'}
function jobCard(j){const c=companyById.get(j.companyId),urgent=j.deadline&&status(j)!=='受付終了'&&(Date.parse(j.deadline)-Date.parse(today()))/86400000<=7;
return '<article class="card"><div class="card-info"><div class="card-head">'+monogram(c)+'<div><button class="company-name" data-company-page="'+c.id+'">'+esc(c.name)+'</button><div class="category">'+esc(c.industry)+'</div></div></div>'+saveIcon(j.id)+'<div class="tag-line">'+badge(j)+statusTag(j)+sourceMark(j)+'</div><button class="card-link" data-job="'+j.id+'">'+esc(j.title)+'</button></div><div class="card-foot"><span>'+icon('calendar')+'<span>締切</span><b class="due '+(urgent?'urgent':'')+'">'+esc(deadlineText(j))+'</b></span><button data-job="'+j.id+'" aria-label="'+esc(c.name+' '+j.title+' の詳細')+'">詳細'+icon('right')+'</button></div></article>'}
function enterpriseCard(c){
 const count=jobsByCompany.get(c.id)?.length||0;
 return '<article class="directory-card"><button class="company-card" data-company-page="'+c.id+'">'+monogram(c)+'<span class="company-desc"><b>'+esc(c.name)+'</b><small>'+esc(c.industry)+(c.verifiedMember?'':' · 参考企業')+' · '+(count?'募集情報 '+count+'件':'募集情報は未確認')+'</small></span><span class="ico">'+icon('right')+'</span></button><a class="company-web" href="'+esc(c.home)+'" target="_blank" rel="noopener noreferrer">企業公式サイト'+icon('external')+'</a></article>'
}
function companyFits(c){return (includeRelated||c.verifiedMember||view==='saved')&&(!company||c.id===company)&&(!sector||c.sector===sector)&&(!industry||c.industry===industry)}
function searchFits(c,j){const hay=norm([c.name,...(c.aliases||[]),c.sector,c.industry,j?.title,j?.detail,j?.source].join(' '));return query.trim().split(/\s+/).filter(Boolean).every(x=>hay.includes(norm(x)))}
function subset(j){const c=companyById.get(j.companyId);return companyFits(c)&&searchFits(c,j)&&(view!=='saved'||saved.has(j.id))&&(type==='すべて'||j.type===type)}
function byDue(a,b){return (a.deadline||'9999').localeCompare(b.deadline||'9999')||(a.time||'24:00').localeCompare(b.time||'24:00')||jp(companyById.get(a.companyId).name,companyById.get(b.companyId).name)}
function jobSort(a,b){if(sort==='name')return jp(companyById.get(a.companyId).name,companyById.get(b.companyId).name)||byDue(a,b);if(sort==='new')return (b.published||'').localeCompare(a.published||'')||byDue(a,b);return Number(status(a)==='受付終了')-Number(status(b)==='受付終了')||byDue(a,b)}
function setOptions(){const companies=data.companies.filter(c=>includeRelated||c.verifiedMember||view==='saved'), options=(x)=>[...new Set(x)].sort(jp);
 $('sector').innerHTML=opt('','すべての業界')+options(companies.map(c=>c.sector)).map(x=>opt(x)).join('');$('sector').value=sector;
 const industries=options(companies.filter(c=>!sector||c.sector===sector).map(c=>c.industry));
 if(industry&&!industries.includes(industry))industry='';
 $('industry').innerHTML=opt('','すべての業種')+industries.map(x=>opt(x)).join('');$('industry').value=industry;
 const available=data.companies.filter(c=>(!sector||c.sector===sector)&&(!industry||c.industry===industry)).sort((a,b)=>jp(a.name,b.name));
 if(company&&!available.some(c=>c.id===company))company='';
 $('company').innerHTML=opt('','すべての企業')+[true,false].map(flag=>{const group=available.filter(c=>c.verifiedMember===flag);return group.length?'<optgroup label="'+(flag?'400社の大学公表資料に掲載':'参考企業')+'">'+group.map(c=>opt(c.id,c.name)).join('')+'</optgroup>':''}).join('');$('company').value=company;
}
function tabsUI(){const isCo=view==='companies';
 $('tabs').innerHTML=(isCo?['全企業','募集情報あり']:types).map(x=>'<button class="'+((isCo?companyMode:type)===x?'on':'')+'" aria-pressed="'+((isCo?companyMode:type)===x)+'" data-tab="'+esc(x)+'">'+esc(typeLabels[x]||x)+'</button>').join('');
 $('include-related').checked=includeRelated||view==='saved';$('include-related').disabled=view==='saved';$('closed-wrap').hidden=isCo;$('include-closed').checked=showClosed;
 $('sort').parentElement.style.marginLeft=isCo?'auto':'';
 $('sort').innerHTML=isCo?opt('name','企業名順')+opt('count','募集件数順'):opt('deadline','締切が近い順')+opt('new','公式発表が新しい順')+opt('name','企業名順');$('sort').value=sort;
}
function render(){if(!data)return;const isCo=view==='companies';
 document.querySelectorAll('[data-nav]').forEach(el=>{const active=el.dataset.nav===view;el.classList.toggle('on',active);if(active)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current')});
 $('saved-count').textContent=saved.size;$('view-title').textContent=isCo?'企業一覧':view==='saved'?'保存リスト':'募集一覧';$('view-icon').innerHTML=icon(isCo?'building':view==='saved'?'bookmark':'list');tabsUI();
 const picked=companyById.get(company);
 $('company-focus').innerHTML=picked?'<div class="focus-company">'+monogram(picked)+'<div><b>'+esc(picked.name)+'</b><small>'+esc(picked.sector)+' ／ '+esc(picked.industry)+'</small></div><span><button data-company-page="'+picked.id+'">企業ページ'+icon('right')+'</button><a href="'+esc(picked.home)+'" target="_blank" rel="noopener noreferrer">公式サイト'+icon('external')+'</a></span></div>':'';
 const items=isCo?data.companies.filter(c=>companyFits(c)&&searchFits(c)&&(companyMode==='全企業'||jobsByCompany.has(c.id))).sort((a,b)=>(sort==='count'?((jobsByCompany.get(b.id)?.length||0)-(jobsByCompany.get(a.id)?.length||0)):0)||jp(a.name,b.name)):data.jobs.filter(j=>subset(j)&&(!dateFilter||j.deadline===dateFilter)&&(showClosed||status(j)!=='受付終了')).sort(jobSort);
 $('results').textContent=items.length+(isCo?'社':'件');
 $('active-filters').innerHTML=[['date',!isCo&&dateFilter?dateLabel(dateFilter,true)+'締切':''],['sector',sector],['industry',industry],['company',company?companyById.get(company).name:''],['query',query]].filter(x=>x[1]).map(([key,value])=>'<button class="filter-tag" data-clear="'+key+'" aria-label="'+esc(value)+' の絞り込みを解除">'+esc(value)+' ×</button>').join('');
 $('content').classList.toggle('company-list',isCo);$('content').innerHTML=items.length?items.slice(0,limit).map(isCo?enterpriseCard:jobCard).join(''):'<div class="empty"><b>'+(view==='saved'&&!saved.size?'保存した募集はまだありません':'条件に合う'+(isCo?'企業':'募集')+'はありません')+'</b><p>'+(view==='saved'&&!saved.size?'募集のしおりを押すと、この端末に保存できます。':isCo?'業界や業種を変更して探せます。':'検索条件を変更するか、企業一覧から公式サイトを確認できます。')+'</p></div>';
 if(!items.length&&query.trim()&&!includeRelated&&view!=='saved'){
  const backup=data.companies.some(c=>!c.verifiedMember&&(!sector||c.sector===sector)&&(!industry||c.industry===industry)&&(searchFits(c)||(jobsByCompany.get(c.id)||[]).some(j=>searchFits(c,j))));
  if(backup)$('content').querySelector('.empty').insertAdjacentHTML('beforeend','<button class="more" data-related="yes">参考企業も含めて検索</button>');
 }
 $('pagination').innerHTML=items.length>limit?'<button class="more" id="more">さらに表示（残り'+(items.length-limit)+(isCo?'社':'件')+'）</button>':'';
 const calItems=isCo?data.jobs.filter(j=>{const c=companyById.get(j.companyId);return companyFits(c)&&searchFits(c)}):data.jobs.filter(subset);calendarUI(calItems);
}
function calendarUI(jobs){const y=month.getUTCFullYear(),m=month.getUTCMonth(),prefix=dateKey(y,m,1).slice(0,7),dates=new Set(jobs.filter(j=>j.deadline?.startsWith(prefix)).map(j=>j.deadline));
 $('cal-month').textContent=y+'年 '+(m+1)+'月';
 let html=[...'日月火水木金土'].map((v,i)=>'<span class="weekday '+(i===0?'sun':i===6?'sat':'')+'">'+v+'</span>').join('')+'<span></span>'.repeat(new Date(Date.UTC(y,m,1)).getUTCDay());
 const selected=view==='calendar'?calendarDay:dateFilter;
 for(let d=1;d<=new Date(Date.UTC(y,m+1,0)).getUTCDate();d++){
  const key=dateKey(y,m,d), count=bookingCalendar?.onDayCount(key)||0;
  const classes=['day',dates.has(key)?'with':'',count?'has-booking':'',key===today()?'today':'',key===selected?'sel':''].filter(Boolean).join(' ');
  const label=dateLabel(key,true)+(dates.has(key)?' 締切あり':' 締切なし')+(count?' 自分の予定'+count+'件':'');
  html+='<button class="'+classes+'" data-day="'+key+'" aria-label="'+esc(label)+'" aria-pressed="'+(key===selected)+'">'+d+'</button>';
 }
 $('cal-grid').innerHTML=html;
 const due=jobs.filter(j=>j.deadline&&(selected?j.deadline===selected:status(j)!=='受付終了'&&j.deadline>=today())).sort(byDue);
 const nearest=selected?due:due.slice(0,4);
 $('upcoming-title').textContent=selected?dateLabel(selected)+'の締切':'直近の締切';
 $('upcoming').innerHTML=nearest.length?nearest.map(j=>{const c=companyById.get(j.companyId),parts=j.deadline.split('-');return '<button class="next-item" data-job="'+j.id+'"><span class="date-block"><small>'+Number(parts[1])+'月</small><strong>'+Number(parts[2])+'</strong></span><span><b>'+esc(c.name)+'</b><em>'+esc(j.title)+'</em></span></button>'}).join(''):'<p class="category">該当する締切はありません。</p>';
}
function outbound(url,label,primary=false){if(!url||!/^https?:\/\//i.test(url))return '';return '<a class="out '+(primary?'primary':'')+'" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+esc(label)+icon('external')+'</a>'}
function linkName(u,i){const h=new URL(u).hostname;if(h==='onecareer.jp'||h==='www.onecareer.jp')return '企業掲載の募集案内（ワンキャリア）';if(h==='gaishishukatsu.com')return '企業掲載の採用案内（外資就活ドットコム）';if(/(mynavi|rikunabi)\./.test(h))return '企業掲載の募集案内（採用媒体）';if(/\.pdf($|\?)/i.test(u))return '企業公式の募集要項（PDF）';return i?'企業公式の関連ページ':'公式の募集・登録ページ'}
function isX(url){return /^https?:\/\/(www\.)?(x|twitter)\.com\//i.test(url||'')}
function openDialog(html){const d=$('dialog');$('dialog-body').innerHTML=html;if(!d.open)d.showModal();d.scrollTop=0;$('dialog-close').focus({preventScroll:true})}
function companyHeader(c){return '<div class="card-head">'+monogram(c)+'<div><b>'+esc(c.name)+'</b><div class="category">'+esc(c.sector)+' ／ '+esc(c.industry)+(c.verifiedMember?'':' · 参考企業')+'</div></div></div>'}
function openJob(id){const j=jobById.get(id);if(!j)return;const c=companyById.get(j.companyId);history.replaceState(null,'','#job/'+id);
 const urls=[...new Set([j.url,j.extraUrl,...(j.otherUrls||[])].filter(Boolean))];const official=urls.filter(u=>!isX(u)),social=urls.filter(isX);
 openDialog(companyHeader(c)+'<div class="tag-line">'+badge(j)+statusTag(j)+'</div><h2 id="dialog-title">'+esc(j.title)+'</h2><p>'+esc(j.detail)+'</p><dl class="meta"><dt>対象</dt><dd>2028年卒向け</dd>'+(j.starts?'<dt>受付開始</dt><dd>'+esc(dateLabel(j.starts,true))+'</dd>':'')+'<dt>締切</dt><dd>'+esc(deadlineText(j,true))+(j.deadline&&!j.time&&!j.timeNote?'（時刻未確認）':'')+'</dd>'+(j.published?'<dt>公式発表日</dt><dd>'+esc(j.published.replaceAll('-','/'))+'</dd>':'')+'<dt>情報確認日</dt><dd>'+(j.checked||data.checked).replaceAll('-','/')+'</dd></dl><div class="link-list">'+official.map((u,i)=>outbound(u,linkName(u,i),i===0)).join('')+social.map(u=>outbound(u,'公式Xの投稿',!official.length)).join('')+outbound(c.home,'企業の公式サイト')+'<button class="jump" data-plan-job="'+esc(j.id)+'">この募集を自分の予定に追加'+icon('calendar')+'</button><a class="out" href="/es?company='+encodeURIComponent(c.id)+'">この企業のESを開く'+icon('right')+'</a><button class="jump" data-company-page="'+c.id+'">企業ページと他の募集を見る'+icon('right')+'</button></div>');}
function openCompany(id){const c=companyById.get(id);if(!c)return;history.replaceState(null,'','#company/'+id);const jobs=(jobsByCompany.get(c.id)||[]).slice().sort(jobSort);
 const membership=c.sources||[];openDialog('<div class="card-head">'+monogram(c)+'<div class="category">'+esc(c.sector)+' ／ '+esc(c.industry)+(c.verifiedMember?'':' · 参考企業')+'</div></div><h2 id="dialog-title">'+esc(c.name)+'</h2><div class="link-list">'+outbound(c.home,'企業の公式サイト',true)+'<a class="out" href="compare.html?add='+encodeURIComponent(c.id)+'">この企業を比較する'+icon('right')+'</a><a class="out" href="/es?company='+encodeURIComponent(c.id)+'">この企業のESを開く'+icon('right')+'</a></div><h3>28卒向けの募集（'+jobs.length+'件）</h3>'+(jobs.length?'<div class="link-list">'+jobs.map(j=>'<button class="jump" data-job="'+j.id+'"><span>'+esc(j.title)+'<br><small>'+esc(status(j))+' · '+esc(deadlineText(j))+'</small></span>'+icon('right')+'</button>').join('')+'</div>':'<p>28卒の個別募集は未確認です。採用情報は企業公式サイトで確認できます。</p>')+(c.relatedCompanyId?'<p>'+esc(c.recruitNote)+'</p><button class="jump" data-company-page="'+c.relatedCompanyId+'">'+esc(companyById.get(c.relatedCompanyId).name)+'の募集を見る'+icon('right')+'</button>':'')+'<h3>企業の掲載根拠</h3><p>'+esc(c.scopeText)+'</p><div class="link-list">'+membership.slice(0,3).map(s=>outbound(s.url,s.publisher+'　'+s.title+(s.period?'（'+s.period+'）':''))).join('')+'</div>');}
function guide(){openDialog('<h2 id="dialog-title">掲載対象・出典について</h2><p>「有名企業400社」は、大学通信が実就職率の集計に選んだ企業群です。大学通信や各大学の公表資料で社名を確認し、照合できた資料と対象年度を各社のページに記載しています。業界・業種は、このサイトで企業を探すための分類です。</p><p>企業一覧は'+data.companies.length+'社。'+data.scopeNote+' 募集には企業の採用ページや採用担当の公式Xを使い、企業が採用媒体に掲載した募集は媒体名を表示します。各募集に出典と確認日を記載しています。</p><p>確認日以降は募集内容が変わる場合があります。締切は日本時間で表示し、正確な時刻を確認できた場合に併記します。</p><div class="link-list">'+outbound('https://univ-online.com/article/career/40626/','大学通信「2026年有名企業400社実就職率ランキング」（2026/11/24）')+outbound('https://fit.ac.jp/syusyoku/fit/p4.html','福岡工業大学「有名企業400社」への就職実績')+outbound('https://www.soka.ac.jp/career/result/','創価大学「著名企業400社の内定実績」')+'</div>')}
function toast(s){$('toast').textContent=s;$('toast').classList.add('show');clearTimeout(timer);timer=setTimeout(()=>$('toast').classList.remove('show'),1600)}
function switchView(next){view=next;
 const calendarMode=view==='calendar';document.body.classList.toggle('calendar-mode',calendarMode);$('calendar').hidden=!calendarMode;
 query='';sector='';industry='';company='';type='すべて';companyMode='全企業';dateFilter='';showClosed=next==='saved';sort=next==='companies'?'name':'deadline';limit=16;$('query').value='';setOptions();render()}
function restoreDetail(){const [kind,id]=location.hash.slice(1).split('/');if(kind==='company'&&companyById.has(id))openCompany(id);else if(kind==='job'&&jobById.has(id))openJob(id)}
function currentRoute(){if(location.hash.startsWith('#company/'))return 'companies';return ['companies','saved','calendar'].includes(location.hash.slice(1))?location.hash.slice(1):'jobs'}
function chooseCalendarDay(value) {
 calendarDay=value;
 const [y,m]=value.split('-').map(Number);
 month=new Date(Date.UTC(y,m-1,1));
 bookingCalendar?.selectDate(value);
}
function showCalendarDate(value){
 history.replaceState(null,'','#calendar');
 chooseCalendarDay(value); switchView('calendar');
 $('my-calendar-section').scrollIntoView({block:'nearest'});
}
function showDeadlines(value){
 history.replaceState(null,'','#jobs');switchView('jobs');dateFilter=value;showClosed=value<=today();
 render();$('main-panel').scrollIntoView({block:'start'});
}
function moveMonth(step){
 month=new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()+step,1));
 const prefix=dateKey(month.getUTCFullYear(),month.getUTCMonth(),1).slice(0,7);
 calendarDay=today().startsWith(prefix)?today():prefix+'-01';
 bookingCalendar.setMonth(prefix);bookingCalendar.selectDate(calendarDay);render();
}
async function init(){document.querySelectorAll('[data-i]').forEach(e=>e.innerHTML=icon(e.dataset.i));const response=await fetch('data.json');if(!response.ok)throw Error('data');data=await response.json();
 for(const c of data.companies)companyById.set(c.id,c);for(const j of data.jobs){jobById.set(j.id,j);if(!jobsByCompany.has(j.companyId))jobsByCompany.set(j.companyId,[]);jobsByCompany.get(j.companyId).push(j)}
 try{const stored=JSON.parse(localStorage.getItem('senkotecho:saved:v1')||'[]');if(Array.isArray(stored))saved=new Set(stored.filter(x=>jobById.has(x)))}catch{}
 bookingCalendar=createBookingCalendar({companies:data.companies,jobs:data.jobs,refreshCalendar:render,showDayDeadlines:showDeadlines,goToDate:showCalendarDate});
 $('checked').textContent='最新の募集確認　'+(data.latestFactChecked||data.checked).replaceAll('-','.');switchView(currentRoute());restoreDetail();
 bookingCalendar.start();
 $('query').addEventListener('input',e=>{query=e.target.value;limit=16;render()});
 for(const name of ['sector','industry','company'])$(name).addEventListener('change',e=>{if(name==='sector'){sector=e.target.value;industry='';company=''}else if(name==='industry'){industry=e.target.value;company=''}else{company=e.target.value;if(company&&!companyById.get(company).verifiedMember)includeRelated=true}setOptions();limit=16;render()});
 $('sort').onchange=e=>{sort=e.target.value;limit=16;render()};$('include-related').onchange=e=>{includeRelated=e.target.checked;limit=16;setOptions();render()};$('include-closed').onchange=e=>{showClosed=e.target.checked;limit=16;render()};
 $('prev-month').onclick=()=>moveMonth(-1);$('next-month').onclick=()=>moveMonth(1);
 $('update-info').onclick=async () => {
  const title='<h2 id="dialog-title">更新状況</h2>';
  openDialog(title+'<p id="update-result">確認結果を読み込んでいます。</p><p data-offline-readiness></p>');
  document.dispatchEvent(new Event('senko-show-offline-readiness'));
  const target=$('update-result');
  try {
   const response=await fetch('/api/updates',{cache:'no-store'});
   if(!response.ok)throw Error('status');
   const {latestRun}=await response.json();
   const lead='毎朝7時（日本時間）に、締切の近い募集と、順番に選んだ約32社の公式情報を確認します。';
   if(!latestRun){target.textContent=lead+' 初回の記録を待っています。';return;}
   const time=new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',dateStyle:'medium',timeStyle:'short'}).format(new Date(latestRun.receivedAt));
   target.textContent=lead+' 直近の反映は'+time+'。確認できた企業は'+latestRun.reviewed.length+'社、確認できなかった企業は'+latestRun.unavailable.length+'社です。募集'+latestRun.jobCount+'件、企業比較'+latestRun.comparisonCount+'項目を反映しました。各情報の出典と確認日は詳細画面で確認できます。';
  } catch {target.textContent='直近の更新記録を読み込めませんでした。';}
 };
 $('share-home').onclick=async () => {
  const url = new URL('./',location.href).href;
  try { await navigator.clipboard.writeText(url); toast('共有リンクをコピーしました'); }
  catch {
   openDialog('<h2 id="dialog-title">サイトの共有リンク</h2><label for="site-url">このリンクをコピーして共有できます。</label><input id="site-url" class="share-address" type="url" readonly value="'+esc(url)+'">');
   document.querySelector('.share-address').select();
  }
 };
 $('guide').onclick=guide;$('foot-guide').onclick=guide;$('dialog-close').onclick=()=>$('dialog').close();$('dialog').addEventListener('click',e=>{if(e.target===$('dialog')){const r=$('dialog').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('dialog').close()}});
 document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
 if(b.dataset.save){const id=b.dataset.save;if(saved.has(id))saved.delete(id);else saved.add(id);let msg=saved.has(id)?'保存リストに追加しました':'保存を解除しました';try{localStorage.setItem('senkotecho:saved:v1',JSON.stringify([...saved]))}catch{msg='この画面で保存しました'}render();toast(msg)}
 else if(b.dataset.related){includeRelated=true;setOptions();limit=16;render()}else if(b.dataset.companyPage)openCompany(b.dataset.companyPage);else if(b.dataset.job)openJob(b.dataset.job);
 else if(b.dataset.tab){if(view==='companies')companyMode=b.dataset.tab;else type=b.dataset.tab;limit=16;render()}
 else if(b.dataset.day){
  const val=b.dataset.day;chooseCalendarDay(val);
  if(view!=='calendar'){
   if(view==='companies'){view='jobs';history.replaceState(null,'','#jobs');sort='deadline'}
   dateFilter=dateFilter===val?'':val;if(dateFilter&&dateFilter<=today())showClosed=true;limit=16;
  }
  render();
 }
 else if(b.dataset.planJob){
  const job=jobById.get(b.dataset.planJob);if(!job)return;
  $('dialog').close();
  const date=dateFilter||calendarDay||today();
  showCalendarDate(date);
  bookingCalendar.openCreate({date,companyId:job.companyId,jobId:job.id});
 }
 else if(b.dataset.clear){const f=b.dataset.clear;if(f==='date')dateFilter='';if(f==='sector'){sector='';industry='';company=''}if(f==='industry'){industry='';company=''}if(f==='company')company='';if(f==='query'){query='';$('query').value=''}setOptions();limit=16;render()}else if(b.id==='more'){limit+=24;render()}});
 $('dialog').addEventListener('close',()=>{if(/^#(job|company)\//.test(location.hash))history.replaceState(null,'','#'+view)});window.addEventListener('hashchange',()=>{if($('dialog').open)$('dialog').close();switchView(currentRoute());restoreDetail();if(view==='calendar')$('calendar').scrollIntoView({block:'start'});else if(['#jobs','#companies','#saved'].includes(location.hash))window.scrollTo(0,0)});
 window.addEventListener('storage',e=>{if(e.key==='senkotecho:saved:v1'){try{const a=JSON.parse(e.newValue||'[]');saved=new Set(a.filter(x=>jobById.has(x)));render()}catch{}}});document.addEventListener('visibilitychange',()=>{if(!document.hidden)render()});setInterval(()=>{if(!document.hidden)render()},60000);
}
init().catch(()=>{$('content').innerHTML='<div class="empty"><b>募集情報を読み込めませんでした。</b><p>ページを再読み込みしてください。</p></div>'});
