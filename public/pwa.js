(() => {
  'use strict';
  const installButtons = Array.from(document.querySelectorAll('[data-pwa-install]'));
  const mobile = window.matchMedia('(max-width: 760px), (any-pointer: coarse)');
  const standalone = window.matchMedia('(display-mode: standalone)');
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  const embedded = /\bwv\b|FBAN|FBAV|Instagram|GSA\/|Line\/|ChatGPT|OpenAI/i.test(ua) ||
    (ios && !/Safari\/|CriOS\/|FxiOS\/|EdgiOS\//i.test(ua));
  const isEs = /^\/es(?:\.html)?\/?$/.test(location.pathname);
  const isCompare = /^\/compare(?:\.html)?\/?$/.test(location.pathname);
  const cachedPaths = new Map();
  let installEvent = null;
  let installed = false;
  let guide = null;
  let offlineNotice = null;
  let cacheState = 'preparing';
  const cacheLabels = {
    preparing:'公開情報をオフラインで読む準備をしています。',
    ready:'この端末では、募集一覧と企業比較をオフラインでも読めます。',
    unavailable:'このブラウザでは、オフライン用の公開情報をまだ保存できていません。'
  };
  function updateCacheState(state) {
    cacheState = state;
    for (const el of document.querySelectorAll('[data-offline-readiness]')) el.textContent = cacheLabels[state];
    document.documentElement.dataset.publicOffline = state;
  }
  document.addEventListener('senko-show-offline-readiness', () => updateCacheState(cacheState));

  function isInstalled() {
    return installed || standalone.matches || navigator.standalone === true;
  }
  function updateButtons() {
    for (const button of installButtons) button.hidden = isInstalled() || !mobile.matches;
  }
  function make(tag, text, css) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (css) node.className = css;
    return node;
  }
  function listenToMedia(media, handler) {
    if (media.addEventListener) media.addEventListener('change', handler);
    else if (media.addListener) media.addListener(handler);
  }
  function openGuide() {
    if (guide && guide.open) return;
    guide = make('dialog', '', 'pwa-guide');
    guide.setAttribute('aria-labelledby', 'pwa-guide-title');
    const title = make('h2', 'ホーム画面に追加');
    title.id = 'pwa-guide-title';
    const steps = make('ol');
    const addStep = text => steps.append(make('li', text));
    if (ios) {
      if (embedded || !/Safari\//i.test(ua) || /CriOS|FxiOS|EdgiOS/i.test(ua)) addStep('このページをSafariで開きます。');
      addStep('Safariの「共有」から「ホーム画面に追加」を選びます。');
      addStep('「Webアプリとして開く」が表示されたらオンにして、「追加」をタップします。');
    } else if (android) {
      if (embedded || !/Chrome\//i.test(ua) || /Firefox|SamsungBrowser|EdgA/i.test(ua)) addStep('このページをChromeで開きます。');
      addStep('Chromeの右上にある「︙」をタップします。');
      addStep('「ホーム画面に追加」またはインストールの項目を選び、「インストール」をタップします。');
    } else {
      addStep('AndroidはChromeの「︙」からホーム画面への追加またはインストールを選びます。');
      addStep('iPhoneはSafariの「共有」から「ホーム画面に追加」を選びます。');
    }
    const note = make('p', embedded ? 'アプリ内で開いている場合は、下のリンクをコピーしてブラウザに貼り付けられます。' :
      'メニューに追加の項目がない場合は、AndroidはChrome、iPhoneはSafariでこのページを開いてください。');
    const actions = make('div', '', 'pwa-guide-actions');
    const copy = make('button','リンクをコピー','pwa-copy');
    copy.type = 'button';
    const close = make('button','閉じる','pwa-dismiss');
    close.type = 'button';
    close.autofocus = true;
    const copyResult = make('p', '', 'pwa-copy-result');
    copyResult.setAttribute('role','status');
    copyResult.hidden = true;
    copy.addEventListener('click', async () => {
      const url = new URL('/',location.origin).href;
      copyResult.hidden = false;
      try {
        await navigator.clipboard.writeText(url);
        copyResult.textContent = 'サイトのリンクをコピーしました。';
      } catch {
        const input = make('input');
        input.type = 'url'; input.readOnly = true; input.value = url;
        input.setAttribute('aria-label','選考手帖のURL');
        copyResult.replaceChildren(document.createTextNode('このURLをコピーしてください。'),input);
        input.focus(); input.select();
      }
    });
    close.addEventListener('click', () => guide.close());
    const dialog = guide;
    dialog.addEventListener('close', () => { dialog.remove(); if (guide === dialog) guide = null; },{once:true});
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    });
    actions.append(copy,close);
    const readiness = make('p',cacheLabels[cacheState],'pwa-readiness');
    readiness.dataset.offlineReadiness = '';
    readiness.setAttribute('role','status');
    dialog.append(title,steps,note,actions,copyResult,readiness);
    document.body.append(dialog);
    dialog.showModal();
  }
  async function install() {
    if (isInstalled()) return;
    const event = installEvent;
    if (!event) { openGuide(); return; }
    installEvent = null;
    try {
      await event.prompt();
      const choice = await event.userChoice;
      if (choice && choice.outcome === 'accepted') {
        installed = true;
        updateButtons();
      }
    } catch {
      openGuide();
    }
  }

  function showNetworkState() {
    const offline = navigator.onLine === false;
    const stale = !isEs && cachedPaths.size > 0;
    if (!offline && !stale) {
      if (offlineNotice) offlineNotice.hidden = true;
      return;
    }
    if (!offlineNotice) {
      offlineNotice = make('div','', 'pwa-network');
      offlineNotice.setAttribute('role','status');
      const header = document.querySelector('header');
      if (header) header.after(offlineNotice);
      else document.body.prepend(offlineNotice);
    }
    const text = isEs ? 'オフラインです。ESの読み込み・保存には接続が必要です。' :
      stale ? '保存済みの公開データを表示しています。' : 'オフラインです。';
    const cachedDates = Array.from(cachedPaths.values()).filter(Boolean).sort();
    const latest = cachedDates.at(-1);
    const stamp = latest ? ' 取得日時 ' + new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(latest)) : '';
    offlineNotice.replaceChildren(make('span',text+stamp));
    if (stale && !offline) {
      const retry = make('button','再読み込み');
      retry.type = 'button';
      retry.addEventListener('click', () => location.reload());
      offlineNotice.append(retry);
    }
    offlineNotice.hidden = false;
  }
  window.addEventListener('beforeinstallprompt', event => {
    if (!mobile.matches || isInstalled()) return;
    event.preventDefault();
    installEvent = event;
    updateButtons();
  });
  window.addEventListener('appinstalled', () => {
    installed = true; installEvent = null;
    if (guide && guide.open) guide.close();
    updateButtons();
  });
  listenToMedia(mobile, updateButtons);
  listenToMedia(standalone, updateButtons);
  for (const button of installButtons) button.addEventListener('click',install);
  updateButtons();
  showNetworkState();
  window.addEventListener('online',showNetworkState);
  window.addEventListener('offline',showNetworkState);
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.addEventListener('message', event => {
      const data = event.data;
      if (!data || data.type !== 'senko-offline-data' || isEs ||
        !(data.path === '/data.json' || (isCompare && data.path === '/comparison-data.json'))) return;
      if (data.offline === true) {
        const time = data.cachedAt && new Date(data.cachedAt);
        cachedPaths.set(data.path, time && Number.isFinite(time.getTime()) ? time.toISOString() : '');
      } else if (data.offline === false) cachedPaths.delete(data.path);
      showNetworkState();
    });
    updateCacheState('preparing');
    const service = navigator.serviceWorker;
    service.ready.then(() => updateCacheState('ready')).catch(() => updateCacheState('unavailable'));
    service.register('/sw.js',{scope:'/',updateViaCache:'none'}).then(registration => {
      function watch() {
        const installing = registration.installing;
        if (installing) installing.addEventListener('statechange',() => {
          if (installing.state === 'redundant' && !registration.active) updateCacheState('unavailable');
        });
      }
      watch();
      registration.addEventListener('updatefound',watch);
    }).catch(() => updateCacheState('unavailable'));
  } else updateCacheState('unavailable');
})();
