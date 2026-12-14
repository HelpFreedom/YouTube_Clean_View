// Install exactly the unpacked folder in a fresh, offline Chrome profile.
// All https responses below are test fixtures intercepted over a private pipe.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chrome, waitFor } from './browser.mjs';

await chrome(async ({ tab, id, events, send, attach }) => {
  const exceptions = [];
  events.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
    exceptions.push(exceptionDetails.exception?.description || exceptionDetails.text);
    console.error(exceptions.at(-1));
  });
  const makeImage = color => tab.evaluate(`(()=>{
    const c=document.createElement("canvas"); c.width=320;c.height=180;
    const g=c.getContext("2d");g.fillStyle="${color}";g.fillRect(0,0,320,180);
    return c.toDataURL("image/jpeg").split(",")[1]})()`);
  const image = process.argv[2] ? readFileSync(process.argv[2]).toString('base64') : await makeImage('#7a9bba');
  const second = await makeImage('#37663f');
  const url = 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg';
  const page = `<!doctype html><html><style>ytd-rich-item-renderer,a {position:relative;display:block;width:320px;height:200px} img {width:320px;height:180px}</style>
    <body><ytd-rich-item-renderer id="card"><a href="/watch?v=abcdefghijk" id="thumbnail">
    <img id="thumb" src="${url}"><video></video></a>
    <ytd-expandable-metadata-renderer><img id="chapter" src="${url}?chapter"></ytd-expandable-metadata-renderer>
    </ytd-rich-item-renderer>
    <img id="avatar" src="https://not-ytimg.invalid/vi/abcdefghijk/hqdefault.jpg">
    <div id="movie_player"><video></video></div></body></html>`;
  let requests = 0;
  const host = 'https://www.youtube.com/';
  events.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const html = request.url === host;
    const isThumb = request.url.startsWith(url);
    if (isThumb) requests++;
    if (!html && !isThumb && !request.url.startsWith('https://not-ytimg.invalid/')) {
      await tab.call('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
      return;
    }
    await tab.call('Fetch.fulfillRequest', {
      requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: html ? 'text/html' : 'image/jpeg' },
        { name: 'Access-Control-Allow-Origin', value: '*' }],
      body: html ? Buffer.from(page).toString('base64') : request.url === url ? image :
        request.url.endsWith('?broken') ? 'AQID' : second
    });
  });
  await tab.call('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
  await tab.call('Page.navigate', { url: host });
  const check = expression => tab.evaluate(expression);
  await waitFor(() => check('document.getElementById("thumb") !== null'));
  const first = await check('getComputedStyle(thumb).opacity');
  assert.equal(first, '0', 'initial guard');
  await waitFor(() => check('thumb.hasAttribute("data-ycv-ready")'));
  assert.equal(await check('card.innerText.includes("Не удалось")'), false);
  assert.equal(await check('getComputedStyle(avatar).opacity'), '1');
  assert.equal(await check('getComputedStyle(document.querySelector("#movie_player video")).visibility'), 'visible');

  const popupId = (await send('Target.createTarget', { url: 'chrome-extension://' + id + '/popup.html', background:true })).targetId;
  const popup = await attach(popupId);
  await waitFor(() => popup.evaluate('!!document.querySelector("#controls:not(:disabled)")'));
  const slider = n => popup.evaluate(`sensitivity.value=${n};sensitivity.dispatchEvent(new Event("input",{bubbles:true}));true`);
  const setMode = mode => popup.evaluate(`document.querySelector('[value="${mode}"]').click()`);
  const before = requests;
  if (process.argv[2]) {
    assert.equal(await check('thumb.dataset.ycvFilter'), 'blur');
    assert.equal(await check('getComputedStyle(chapter).visibility'), 'hidden');
    assert.equal(await check('getComputedStyle(document.querySelector("#card video")).visibility'), 'hidden');
    await setMode('hide');
    await waitFor(() => check('getComputedStyle(card).display==="none"'));
    await slider(0);
    await waitFor(() => check('getComputedStyle(card).display!=="none"'));
    await slider(65);
    await waitFor(() => check('getComputedStyle(card).display==="none"'));
    await setMode('replace');
    await waitFor(() => check('thumb.dataset.ycvFilter==="replace"'));
    assert.equal(await check('getComputedStyle(thumb).opacity'), '0');
    await setMode('blur');
    await waitFor(() => check('thumb.dataset.ycvFilter==="blur"'));
    assert.equal(requests, before);
    const { x, y } = await check('(()=>{const b=document.querySelector(".ycv-cover button").getBoundingClientRect();return {x:b.left+5,y:b.top+5}})()');
    for (const type of ['mousePressed', 'mouseReleased']) await tab.call('Input.dispatchMouseEvent', { type, x, y, button:'left', clickCount:1 });
    await waitFor(() => check('!thumb.dataset.ycvFilter'));
    assert.equal(await check('location.href'), host);
  }
  await check(`thumb.src='${url}?rev=2'`);
  await waitFor(() => check('thumb.hasAttribute("data-ycv-ready") && !thumb.dataset.ycvFilter'));
  await check(`thumb.src='${url}?rev=3';thumb.src='${url}?rev=4'; document.body.prepend(card)`);
  await waitFor(() => check('thumb.hasAttribute("data-ycv-ready") && !thumb.dataset.ycvFilter'));
  assert.equal(await check('getComputedStyle(chapter).visibility'), 'visible');
  await check(`thumb.src='${url}?broken'`);
  await waitFor(() => check('card.innerText.includes("Не удалось")'));
  assert.equal(await check('getComputedStyle(thumb).opacity'), '0');
  await popup.evaluate('pending.click()');
  await waitFor(() => check('getComputedStyle(thumb).opacity==="1"'));
  await popup.evaluate('pending.click()');
  await waitFor(() => check('getComputedStyle(thumb).opacity==="0"'));
  await popup.evaluate('enabled.click()');
  await waitFor(() => check('document.documentElement.hasAttribute("data-ycv-open")'));
  await check('thumb.src="'+url+'"');
  assert.equal(await check('getComputedStyle(thumb).opacity'), '1');
  await popup.evaluate('enabled.click()');
  await waitFor(() => check('!document.documentElement.hasAttribute("data-ycv-open") && thumb.hasAttribute("data-ycv-ready")'));
  if (process.argv[2]) assert.equal(await check('thumb.dataset.ycvFilter'), 'blur');
  const screenshot = await popup.call('Page.captureScreenshot', {clip:{x:0,y:0,width:358,height:await popup.evaluate('document.body.offsetHeight'),scale:1}});
  mkdirSync('.build', {recursive:true});
  writeFileSync('.build/popup.png',Buffer.from(screenshot.data,'base64'));
  assert.deepEqual(exceptions, []);
  console.log('Chrome passed, image requests', requests);
});
