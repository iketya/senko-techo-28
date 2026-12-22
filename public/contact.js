const form = document.querySelector('#contact-form');
const status = document.querySelector('#contact-status');
let attempt;
form.addEventListener('input', () => { attempt = undefined; });
form.addEventListener('submit', async event => {
  event.preventDefault();
  const fields = form.querySelector('fieldset');
  if (fields.disabled) return;
  const values = Object.fromEntries(new FormData(form));
  attempt ??= crypto.randomUUID();
  fields.disabled = true;
  status.textContent = '送信しています…';
  try {
    const response = await fetch('/api/contact', {method:'POST', credentials:'omit', cache:'no-store',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify({...values,receipt:attempt})});
    const result = await response.json();
    if (!response.ok || result.receipt !== attempt) throw new Error(result.error || '通信できませんでした。');
    status.textContent = '受け付けました。受付番号は ' + result.receipt + ' です。';
    form.reset();
    attempt = undefined;
  } catch (error) {
    status.textContent = (error instanceof TypeError ? '通信できませんでした。' : error.message) + ' 入力内容はこの画面に残っています。';
  } finally { fields.disabled = false; }
});
