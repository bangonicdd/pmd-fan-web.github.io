// Offline only. Expose native dialogs in this disposable page and stub all submissions.
'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright-core');
const { titlePage } = require('./agent-guest');

async function confirmations(browser, lang) {
  const page = await titlePage(browser, true, lang);
  const main = readFileSync(require.resolve('../js/main.js'), 'utf8');
  const anchor = 'return { endlessAlly,';
  assert.equal(main.split(anchor).length, 2);
  await page.route('**/js/main.js*', route => route.fulfill({ contentType: 'text/javascript',
    body: main.replace(anchor, 'return { accountDialog, accountInfo, renameDialog, deleteAccountDialog, logoutDialog, endlessAlly,') }));
  await page.reload();
  const run = fn => page.evaluate(fn);
  await run(() => {
    window.calls = [];
    for (const name of ['signIn', 'signUp', 'signOut', 'deleteAccount', 'setName', 'postSOS', 'pushCloud', 'thankSOS'])
      Online[name] = async () => calls.push(name);
    Online.name = Online.userId = () => 'Mock';
    Online.nameTaken = () => false;
    window.account = mode => {
      const enabled = Online.enabled;
      Online.enabled = () => true;
      try { Game.accountDialog(mode); } finally { Online.enabled = enabled; }
    };
  });
  const required = lang === 'ko' ? /사람 확인 필요/ : /Human confirmation required/;
  async function verify(count, reason) {
    const modal = await run(() => {
      for (const input of UI.top().box.querySelectorAll('input[type=password]')) input.value = 'mock-field-value';
      AgentView.refresh();
      return AgentMode.state().modal;
    });
    assert.match(modal.human, reason);
    assert.doesNotMatch(await run(() => JSON.stringify([AgentMode.state(), AgentMode.text(), AgentMode.events()])), /mock-field-value/);
    const controls = [...modal.choices, ...modal.buttons];
    const protectedControls = controls.filter(c => c.human);
    assert.equal(protectedControls.length, count, modal.title);
    const hints = await page.locator('#agent-actions li .human').allTextContents();
    assert.equal(hints.length, count);
    for (const hint of hints) assert.match(hint, required);
    assert.equal(await page.locator('#agent-actions button:disabled').count(), count);
    for (const c of protectedControls) {
      assert.equal(c.disabled, true);
      const result = await page.evaluate(c => AgentMode.act('i' in c ? { t: 'choose', i: c.i } : { t: 'click', k: c.k }), c);
      assert.equal(result.ok, false);
      assert.match(result.why, required);
    }
    assert.equal(await run(() => UI.chooseTop(0)), false);
    const safe = modal.choices.at(-1);
    assert.equal(safe.human, false);
    assert.equal(await page.evaluate(i => AgentMode.act({ t: 'choose', i }).ok, safe.i), true);
    assert.equal(await run(() => UI.isOpen()), false);
    assert.deepEqual(await run(() => calls), []);
  }

  const credentials = /비밀번호|Account or password/;
  await run(() => account('login'));
  await verify(2, credentials);
  await run(() => account('signup'));
  await verify(2, credentials);
  await run(() => { Game.accountInfo(); });
  await verify(4, credentials);
  await run(() => { Game.deleteAccountDialog(); });
  await verify(1, credentials);
  await run(() => Game.logoutDialog());
  await verify(2, credentials);
  await run(() => { Game.renameDialog(); });
  await verify(1, /이름|Name/);

  // No payment processor exists in the fork. Exercise both button and choice paths.
  await run(() => {
    const submit = () => calls.push('payment');
    UI.open({ title: L('주문', 'Order'), html: '<button>' + L('결제', 'Pay') + '</button>',
      onOpen: box => { box.querySelector('.modal-body button').onclick = submit; },
      choices: [{ label: L('나중에 결제', 'Pay later'), fn: submit }, { label: L('건너뛰기', 'Skip') }] });
  });
  await page.waitForTimeout(350);
  await page.keyboard.press('1');
  await page.keyboard.press('Enter');
  await verify(2, /결제|Payment/);
  await run(() => {
    UI.open({ title: 'ID', html: '<input type="password">',
      choices: [{ label: 'OK', fn: () => calls.push('password') }, { label: L('취소', 'Cancel') }] });
  });
  await verify(1, credentials);

  await run(async () => {
    Starter.begin = choose => choose(25);
    Story.check = () => {};
    Story.pending = () => false;
    await document.querySelector('#btn-start').onclick();
    UI.closeAll();
    Game.save.settings.padModeAsked = true;
    Game.save.giftsGot = GLOBAL_GIFTS.map(g => g.id);
    Game.save.sos = { id: 12, friend: true, created: Date.now(), sp: 25, lv: 5,
      dungeon: 'forest', floor: 2, snap: { bag: [], money: 0, done: [] } };
    Online.loggedIn = () => true;
    Online.serverDown = () => false;
    Game.setTab('mission');
  });
  await page.locator('[data-act=sos-post]').click();
  assert.match(await run(() => AgentMode.state().modal.body), /다른 탐험대|Other teams/);
  await verify(1, /구조 게시판|Public post/);
  assert.equal(await run(() => Game.save.sos.friend && !Game.save.sos.online), true);

  // A recipient named "Account" must not turn the letter into an account warning.
  await run(() => {
    Online.loggedIn = () => false;
    Object.assign(Game.save.sos, { friend: false, online: true, docId: Date.now() + '_12',
      revived: { from: 'Account', noGift: true, sp: 25, lv: 5 } });
    Game.setTab('mission');
  });
  const letter = page.locator('[data-act=sos-thanks]');
  await letter.click();
  assert.match(await run(() => AgentMode.state().modal.body), /Account/);
  await verify(1, /감사 편지|thank-you letter/);
  await letter.click();
  await page.waitForTimeout(350);
  await page.keyboard.press('1');
  await page.keyboard.press('Enter');
  assert.deepEqual(await run(() => [calls, Game.save.thxQueue?.length || 0]), [[], 0]);
  await page.locator('#modal-root .choice').first().click();
  assert.deepEqual(await run(() => calls), ['thankSOS']);
  assert.equal(await run(() => AgentMode.act({ t: 'choose', i: 0 }).ok), true);
  assert.equal(await run(() => Dungeon.run.floor), 2);
  await page.close();
  console.log('Human confirmation and safe dismissal passed (' + lang + ')');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    for (const lang of ['ko', 'en']) await confirmations(browser, lang);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
