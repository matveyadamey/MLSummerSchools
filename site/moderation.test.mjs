import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../predlozhka.gs', import.meta.url), 'utf8');
const open = 'приём открыт, дедлайн не указан';
const rolling = 'заявки рассматривают по мере поступления';

function fixture(timing, date = '') {
  const row = {
    'Название школы': 'ML', 'Статус': 'Новая', 'Дедлайн подачи': date, 'Сообщение админам': '',
    'Кого берут': 'Бакалавры', 'Доступность для студентов РФ': 'Доступна', 'Формат': 'Очно',
    'Черновик поста': `ML\nИсследования\nРекомендательное письмо: нет\nСрок: ${timing}\nГде: Вена, Австрия\nВаши расходы: нет\nСтипендия и поддержка: жильё\nСайт: https://example.org/`,
  };
  const props = { MODERATION: '1', DRAFTS_INITIALIZED: '1', ADMIN_CHAT_ID: 'admin', CHANNEL_ID: '@channel', TELEGRAM_BOT_TOKEN: 'test' };
  const store = {
    getProperties: () => ({ ...props }), getProperty: key => props[key],
    setProperty: (key, value) => { props[key] = value; }, deleteProperty: key => { delete props[key]; },
  };
  const lock = { tryLock: () => true, waitLock() {}, releaseLock() {} };
  const ctx = vm.createContext({
    PropertiesService: { getScriptProperties: () => store }, SpreadsheetApp: { flush() {} },
    LockService: { getUserLock: () => lock, getScriptLock: () => lock }, Logger: { log() {} },
    Utilities: { sleep() {}, formatDate: d => new Date(d.getTime() + 10800000).toISOString().slice(0, 10) },
  });
  vm.runInContext(source, ctx);
  const sent = [], published = [];
  ctx.contentHash_ = JSON.stringify;
  ctx.mainSheet = () => ({ getLastRow: () => 2, getLastColumn: () => 1, getRange: () => ({ getDisplayValues: () => [row] }) });
  ctx.headerMap = () => ({});
  ctx.dataFromValues_ = (_, values) => values;
  ctx.rowData = () => row;
  ctx.put = (_, __, fields) => Object.assign(row, fields);
  ctx.prepareCover_ = () => {};
  ctx.tg = (method, payload) => { sent.push({ method, ...payload }); return { message_id: sent.length }; };
  ctx.sendAnnounce_ = (channel, cover, html) => { published.push({ channel, cover, html }); return { message_id: 50 }; };
  ctx.savePlans_ = plans => { props.PLANS = JSON.stringify(plans); };
  const click = (data, id = 'click') => ctx.runButton_({ id, data, message: { message_id: 1, chat: { id: 'admin' } }, from: { first_name: 'Admin' } });
  return { ctx, props, row, sent, published, click };
}

test('only confirmed undated intakes reach moderators and then publish without an invented deadline', () => {
  for (const [timing, expected] of [[open, 'Дедлайн не указан, рекомендуем подаваться как можно раньше.'],
    [rolling, 'Заявки рассматривают по мере поступления.'], ['приём круглый год', 'Заявки принимают круглый год.']]) {
    const { ctx, row, sent, published, click } = fixture(timing);
    ctx.pollDrafts();
    ctx.pollDrafts();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].chat_id, 'admin');
    assert.ok(sent[0].text.includes(expected));
    assert.equal(published.length, 0);
    click('pub:2');
    assert.equal(row['Статус'], 'Опубликована');
    assert.equal(published[0].channel, '@channel');
    assert.ok(published[0].html.includes(expected));
    assert.equal(published[0].cover.deadline, '');
    assert.doesNotMatch(published[0].html, /\[дедлайн\]|Подать до/);
  }
});

test('missing, ambiguous and contradictory dates cannot trigger a draft even on resend', () => {
  for (const [timing, date] of [['[дедлайн]'], ['ещё не объявлен'], [''], ['дедлайн не указан'],
    [`${open}: данные устарели`], [`${open}\nСрок: [дедлайн]`], [rolling, '2099-01-01'], [open, 'не дата']]) {
    const { ctx, sent } = fixture(timing, date);
    ctx.resendAll();
    assert.equal(sent.length, 0, timing);
  }
});

test('undated scheduling checks the version, cancels on closure and retains the real deadline boundary', () => {
  const { ctx, props, row, sent, published, click } = fixture(rolling);
  ctx.pollDrafts();
  click('plan:2');
  const slot = sent.at(-1).reply_markup.inline_keyboard.flat().find(b => b.callback_data.startsWith('plan:2:save:'));
  click(slot.callback_data);
  assert.ok(JSON.parse(props.PLANS)['1'].at > Date.now());
  row['Черновик поста'] = row['Черновик поста'].replace(rolling, '[дедлайн]');
  assert.match(click('pub:2').error, /устарела/);
  ctx.pollDrafts();
  assert.equal(props.DRAFT_1, undefined);
  assert.equal(props.PLANS, '{}');
  assert.equal(published.length, 0);
  const dated = fixture('2099-04-15', '2099-04-15');
  dated.ctx.pollDrafts();
  assert.match(dated.sent[0].text, /2099-04-15/);
  assert.match(dated.click('plan:2:save:2099-04-16').error, /дедлайна/);
});

test('scheduled undated publication still requires confirmed access and complete fields', () => {
  for (const [field, value, message] of [['Кого берут', 'Только магистранты', /бакалавров/],
    ['Доступность для студентов РФ', 'Не подтверждено', /Допуск/], ['Виза', '[виза]', /заглушки/], [null]]) {
    const { ctx, row, published, click } = fixture(open);
    if (field === 'Виза') row['Черновик поста'] += '\nВиза: ' + value;
    else if (field) row[field] = value;
    ctx.pollDrafts();
    const result = click('pub:2', null);
    if (field) assert.match(result.error, message);
    assert.equal(published.length, field ? 0 : 1);
  }
});
