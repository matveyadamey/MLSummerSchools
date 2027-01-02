import io
import json
import subprocess
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

import requests
import urllib3

import monitor
import page_watch
import telegram_feed
import watchlist


def preview(*messages):
    page = f'<a data-before="{messages[0][0]}"></a>' + ''.join(
        f'<div class="tgme_widget_message" data-post="Test/{number}">'
        f'<div class="tgme_widget_message_text js-message_text">{body}</div></div>'
        for number, body in messages)
    response = requests.Response()
    response.status_code = 200
    response._content = page.encode()
    return response


class MonitorLockTests(unittest.TestCase):
    def test_running_process_blocks_second_run_until_terminated(self):
        owner = '''
import monitor, sys
from pathlib import Path
monitor.REPORTS = Path(sys.argv[1])
with monitor._monitor_lock() as acquired:
    print(acquired, flush=True)
    sys.stdin.read()
'''
        with tempfile.TemporaryDirectory() as directory, patch.object(monitor, 'REPORTS', Path(directory)):
            with subprocess.Popen([sys.executable, '-c', owner, directory], cwd=monitor.ROOT,
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as process:
                try:
                    self.assertEqual(process.stdout.readline().strip(), 'True')
                    with monitor._monitor_lock() as acquired:
                        self.assertFalse(acquired)
                finally:
                    process.kill()
            with monitor._monitor_lock() as acquired:
                self.assertTrue(acquired)


class PageTests(unittest.TestCase):
    def read(self, html):
        response = urllib3.HTTPResponse(body=io.BytesIO(html.encode()), status=200, preload_content=False,
                                        headers={'Content-Type': 'text/html; charset=utf-8'})
        with patch.object(page_watch, 'public_host', return_value=('8.8.8.8', 'school.edu')), \
                patch.object(urllib3.HTTPSConnectionPool, 'urlopen', return_value=response):
            return page_watch.read_page('https://school.edu/apply')

    def test_deadlines_and_links_not_script_noise(self):
        html = '<script>nonce=1</script><p>Срок: 1 мая</p><a href="/apply">Заявка</a>'
        original = self.read(html)
        self.assertEqual(original, self.read(html.replace('nonce=1', 'nonce=2').replace('Срок: ', 'Срок:   ')))
        self.assertNotEqual(original, self.read(html.replace('1 мая', '2 мая')))
        self.assertNotEqual(original, self.read(html.replace('/apply', '/new-form')))

    def test_local_redirect_blocked(self):
        redirect = urllib3.HTTPResponse(body=io.BytesIO(), status=302, preload_content=False,
                                        headers={'Location': 'https://127.0.0.1/'})
        with patch.object(urllib3.HTTPSConnectionPool, 'urlopen', return_value=redirect):
            with self.assertRaisesRegex(ValueError, 'Непубличный'):
                page_watch.read_page('https://8.8.8.8/')

    def test_failed_fetch_preserves_baseline(self):
        url = 'https://school.edu/'
        tasks = {2: {'B': 'School', 'C': url}}
        previous = {'pages': {url: '1 May'}}
        with patch.object(page_watch, 'read_page', side_effect=[ConnectionError(), ConnectionError(), '2 May']):
            with self.assertLogs(level='WARNING'):
                selected, pages = page_watch.scan(tasks, previous, False)
            self.assertEqual(selected, {})
            self.assertEqual(pages, previous['pages'])
            selected, _ = page_watch.scan(tasks, {'pages': pages}, False)
            self.assertEqual(selected[2]['changed_pages'], [url])


class SnapshotTests(unittest.TestCase):
    @patch('monitor.time.sleep')
    def test_read_recovers_from_dns_failure_and_timeout(self, sleep):
        replies = [requests.ConnectionError('getaddrinfo failed'), requests.ReadTimeout, [monitor.HEADERS, ['', 'A']]]
        with patch.object(monitor, 'sheet_values', side_effect=replies), self.assertLogs(level='WARNING'):
            self.assertEqual(monitor.snapshot()[2]['B'], 'A')

    @patch('monitor.time.sleep')
    def test_outage_never_looks_like_an_empty_sheet(self, sleep):
        with patch.object(monitor, 'sheet_values', side_effect=requests.ConnectionError), \
                self.assertLogs(level='WARNING'), self.assertRaises(requests.ConnectionError):
            monitor._watch_snapshot()

    def test_short_responses_keep_sheet_row_numbers_and_empty_fields(self):
        rows = [monitor.HEADERS, [], ['timestamp', 'School', 'https://school.edu/']]
        with patch.object(monitor, 'sheet_values', return_value=rows):
            self.assertEqual(monitor.snapshot(), {
                3: dict.fromkeys(monitor.COLUMNS, '') | {'A': 'timestamp', 'B': 'School', 'C': 'https://school.edu/'}
            })
class HybridTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        directory = Path(temp.name)
        watch = directory / 'schools.md'
        watch.write_text('Страницы школ\nУже в таблице\nA: https://a.edu/ и https://a.edu/form\n'
                         'Ждем анонс 2027\nB: https://b.edu/\nЗакрыто,', encoding='utf-8')
        (directory / 'SKILL.md').write_text('## Кого открывать\n### Критерии отбора\n## Итог пользователю', encoding='utf-8')
        self.enterContext(patch.multiple(monitor, LIST=watch, SKILL=directory, REPORTS=directory))
        self.rows = {2: dict.fromkeys(monitor.COLUMNS, '') | {'B': 'A', 'C': 'https://a.edu/', 'N': 'Новая'}}
        self.enterContext(patch.object(monitor, 'snapshot', return_value=self.rows))
        self.real_write_sheet = monitor.write_sheet
        self.write = self.enterContext(patch.object(monitor, 'write_sheet', return_value=set()))
        self.discovery = self.enterContext(patch.object(monitor, 'discover', return_value={}))
        self.pages = {'https://a.edu/': 'School', 'https://a.edu/form': 'Coming soon', 'https://b.edu/': 'B'}
        self.enterContext(patch.object(page_watch, 'fetch', side_effect=self.pages.get))
        self.checked = []
        self.answers = {}

        def research(group, **kwargs):
            self.checked.extend(group)
            return [self.answers.get(i, dict(id=i, state='same', note='', source='', set={}, costs={'RUB': '0'}))
                    for i in group]

        self.real_research = monitor.research
        self.enterContext(patch.object(monitor, 'research', side_effect=research))

    def test_full_each_day_and_targeted_deadline_between(self):
        self.assertTrue(monitor.monitor()[2])
        self.assertCountEqual(self.checked, [2, -2])
        self.checked.clear()
        self.assertFalse(monitor.monitor()[2])
        self.assertFalse(self.checked)
        deadline = (date.today() + timedelta(days=30)).isoformat()
        self.pages['https://a.edu/form'] = 'Apply by ' + deadline
        draft = f'Срок: {deadline}\nГде: Женева, Швейцария\nРекомендательное письмо: нет\nВаши расходы: нет\nСтипендия и поддержка: нет'
        self.answers[2] = dict(id=2, state='changed', note='Открыт набор', quote='Apply by ' + deadline,
                               source='https://a.edu/form', set={'D': deadline, 'Q': draft}, costs={'RUB': '0'})
        changes, gaps, full, _ = monitor.monitor()
        self.assertFalse(full or gaps)
        self.assertEqual(self.checked, [2])
        self.assertEqual(changes[2]['D'], deadline)
        self.assertEqual(changes[2]['Q'], draft)
        self.assertIn('V', changes[2])
        self.assertEqual(self.discovery.call_count, 1)
        self.checked.clear()
        self.answers.clear()
        with patch.object(monitor, 'date') as clock:
            clock.today.return_value = date.today() + timedelta(days=1)
            self.assertTrue(monitor.monitor()[2])
        self.assertCountEqual(self.checked, [2, -2])
        self.assertEqual(self.discovery.call_count, 2)

    def test_rejected_review_is_read_only_and_expires_after_deadline(self):
        day = date.today()
        self.rows[2].update(N='Отклонена', D=day.isoformat(), Q='Черновик', R='Решение', S='42')
        for i, (status, deadline) in enumerate([
                ('Отклонена', ''), ('Отклонена', 'неизвестно'), ('Отклонена', '2099-02-30'),
                ('Отклонена', (day - timedelta(days=1)).isoformat()),
                ('Дубль', day.isoformat()), ('Скрыта', day.isoformat())], 3):
            self.rows[i] = self.rows[2] | dict(N=status, D=deadline, B=str(i), C=f'https://a.edu/{i}')
        self.answers[2] = dict(id=2, state='changed', set={}, costs={'RUB': '0'}, housing={'kind': 'covered'},
                               source='https://a.edu/form',
                               quote='Undergraduates worldwide', note='Открыт очный курс ML для бакалавров')
        changes, gaps, full, reviews = monitor.monitor()
        self.assertTrue(full)
        self.assertFalse(changes or gaps)
        self.assertEqual(self.checked, [2, -2])
        self.assertEqual(monitor._review_summary(self.rows, reviews),
                         f'Канал: проверить вручную\n{day} — A (строка 2, Отклонена): '
                         'пересмотреть вручную, остаток без перелёта после гарантированных выплат 0.00 ₽. '
                         'Открыт очный курс ML для бакалавров https://a.edu/form')
        self.assertFalse(monitor._review_summary({2: self.rows[2] | {'N': 'Новая'}}, reviews))
        self.checked.clear()
        monitor.monitor()
        self.assertFalse(self.checked)
        self.pages['https://a.edu/form'] = 'New requirements'
        self.answers[2]['set'] = {'N': 'Новая'}
        changes, gaps, full, reviews = monitor.monitor()
        self.assertFalse(changes or full or reviews)
        self.assertEqual(gaps, ['A'])
        self.checked.clear()
        with patch.object(monitor, 'date') as clock:
            clock.today.return_value = day + timedelta(days=1)
            monitor.monitor()
        self.assertEqual(self.checked, [-1])
        self.write.assert_not_called()

    def test_rejected_review_retries_missing_evidence_and_prioritizes_nearby_dates(self):
        self.rows[2].update(N='Отклонена', D=(date.today() + timedelta(days=15)).isoformat())
        self.rows[3] = self.rows[2] | dict(B='B', C='https://b.edu/',
                                          D=(date.today() + timedelta(days=14)).isoformat())
        self.answers[3] = dict(id=3, state='changed', set={}, costs={'RUB': '0'}, housing={'kind': 'covered'},
                               source='https://b.edu/', note='Новый проект')
        self.assertEqual(monitor.monitor()[1], ['B'])
        self.assertEqual(self.checked, [3, 2])
        self.assertTrue(monitor.research.call_args.args[0][3]['priority_review'])
        self.answers[3]['quote'] = 'New project'
        self.checked.clear()
        changes, gaps, full, reviews = monitor.monitor()
        self.assertEqual(self.checked, [3])
        self.assertFalse(changes or gaps or full)
        self.assertEqual(list(reviews), [3])
        self.write.assert_not_called()

    def test_price_rejection_needs_new_terms_not_just_an_affordable_exchange_rate(self):
        self.rows[2].update(N='Отклонена', D=date.today().isoformat(), R='Отказ по стоимости: 25000 ₽', I='25000 ₽')
        result = dict(id=2, state='changed', set={}, costs={'RUB': '20000'}, source='https://a.edu/form',
                      housing={'kind': 'included'}, quote='New tuition', note='Новый тариф')
        for change, amount, expected in [(None, '20000', False), ('price_cut', '20001', False),
                                         ('price_cut', '20000', True), ('waiver', '0', True),
                                         ('grant', '25000', True)]:
            with self.subTest(change=change, amount=amount):
                self.pages['https://a.edu/form'] = f'{change}: {amount}'
                self.answers[2] = result | dict(cost_change=change, costs={'RUB': amount})
                changes, gaps, _, reviews = monitor.monitor()
                self.assertFalse(changes or gaps)
                self.assertEqual(bool(reviews), expected)
                if change == 'grant':
                    self.assertIn('выше лимита без гранта', monitor._review_summary(self.rows, reviews))
        self.write.assert_not_called()

    def test_new_guaranteed_salary_reopens_price_review_only_within_budget(self):
        self.rows[2].update(N='Отклонена', D=date.today().isoformat(), R='Отказ по стоимости: 45000 ₽')
        result = dict(id=2, state='changed', set={}, costs={'RUB': '45000'}, source='https://a.edu/form',
                      housing={'kind': 'covered'}, cost_change='guaranteed_pay',
                      quote='Guaranteed salary', note='Объявлена зарплата')
        for salary, expected in [('24999', False), ('25000', True)]:
            self.pages['https://a.edu/form'] = salary
            self.answers[2] = result | {'payments': [
                dict(kind='salary', currency='RUB', amount=salary, guaranteed=True)]}
            changes, gaps, _, reviews = monitor.monitor()
            self.assertFalse(changes or gaps)
            self.assertEqual(bool(reviews), expected)
        self.assertIn('20000.00 ₽', monitor._review_summary(self.rows, reviews))
        self.write.assert_not_called()

    def test_unchanged_new_card_leaves_queue_and_reopens_only_after_verified_funding(self):
        self.rows[2].update(G='Бакалавры', X='Доступна', D=date.today().isoformat(), S='19', R='Решение')
        result = dict(id=2, state='same', set={}, costs={'RUB': '30000'}, source='https://a.edu/',
                      housing={'kind': 'included'}, quote='Tuition 30000 RUB', note='Платное обучение')
        self.answers[2] = result
        changes, gaps, full, reviews = monitor.monitor()
        self.assertTrue(full)
        self.assertFalse(gaps or reviews)
        self.assertEqual(set(changes[2]), {'N', 'R'})
        self.assertEqual(changes[2]['N'], 'Только сайт')
        self.assertIn('Отказ по стоимости:', changes[2]['R'])
        self.assertTrue(changes[2]['R'].startswith('Решение\n'))
        self.rows[2].update(changes[2])
        for amount, expected in [('9999', False), ('10000', True)]:
            self.pages['https://a.edu/form'] = 'Stipend ' + amount
            self.answers[2] = result | dict(state='changed', cost_change='guaranteed_pay',
                payments=[dict(kind='stipend', currency='RUB', amount=amount, guaranteed=True)],
                quote='Guaranteed stipend ' + amount, note='Объявлена стипендия')
            changes, gaps, full, reviews = monitor.monitor()
            self.assertFalse(full or gaps or reviews)
            self.assertEqual(changes.get(2, {}).get('N') == 'Новая', expected)
        self.assertIn('20000.00 ₽', changes[2]['R'])
        self.assertNotIn('S', changes[2])

    def test_partial_review_checks_costs_even_when_other_fields_change(self):
        self.assertFalse(monitor.monitor()[0])
        self.pages['https://a.edu/'] = 'New fees'
        self.answers[2] = dict(id=2, state='changed', set={'X': 'Доступна'}, costs={'RUB': '20000'},
                               housing=dict(kind='known', amount='1', unit='stay', currency='RUB'),
                               payments=[dict(kind='salary', currency='RUB', amount='800', guaranteed=False)],
                               source='https://a.edu/', quote='Additional fee 1 RUB', note='Новый тариф')
        changes, gaps, full, reviews = monitor.monitor()
        self.assertFalse(gaps or full or reviews)
        self.assertEqual(changes[2]['N'], 'Только сайт')
        self.assertEqual(changes[2]['X'], 'Доступна')
        self.assertIn('20001.00 ₽', changes[2]['R'])

    def test_missing_budget_or_evidence_retries_and_estimates_do_not_block(self):
        result = dict(id=2, state='same', set={}, source='https://a.edu/', note='Условия школы')
        for extra in ({}, {'costs': {'RUB': '30000'}}, {'costs': {'XYZ': '1'}, 'quote': '1 XYZ'}):
            self.answers[2] = result | extra
            with patch.object(monitor, '_rates', return_value={}), self.assertLogs(level='WARNING'):
                changes, gaps, _, reviews = monitor.monitor()
            self.assertTrue(gaps)
            self.assertFalse(changes or reviews)
        self.answers[2] = result | dict(costs={'RUB': '20000'}, estimates=['Виза 10000 RUB'],
                                        housing={'kind': 'estimate'}, quote='20000 RUB')
        changes, gaps, _, reviews = monitor.monitor()
        self.assertFalse(changes or gaps or reviews)
        self.write.assert_not_called()

    def test_site_only_grant_is_manual_and_unrelated_statuses_never_reopen(self):
        self.rows[2].update(N='Только сайт', G='Бакалавры', X='Доступна', R='Отказ по стоимости: 35000 ₽',
                            Q='Срок: приём открыт, дедлайн не указан')
        result = dict(id=2, state='same', set={}, costs={'RUB': '35000'}, source='https://a.edu/',
                      housing={'kind': 'included'}, cost_change='grant', quote='New grant', note='Конкурс')
        self.answers[2] = result
        changes, gaps, _, reviews = monitor.monitor()
        self.assertFalse(changes or gaps)
        self.assertIn('выше лимита без гранта', monitor._review_summary(self.rows, reviews))
        affordable = result | dict(costs={'RUB': '0'}, cost_change='waiver', state='changed',
                                   note='Бесплатно', quote='Tuition waived')
        for fields in ({'N': 'Опубликована'}, {'X': 'Не подтверждено'}, {'G': 'Только магистранты'},
                       {'Q': 'Срок: [дедлайн]'}, {'D': '2020-01-01'}, {'R': ''}, {'O': 'Модератор'}):
            with self.subTest(fields=fields):
                _, patch = monitor.prepare({2: self.rows[2] | fields}, affordable)
                self.assertNotIn('N', patch)
        _, patch = monitor.prepare(self.rows, affordable)
        self.assertEqual(patch['N'], 'Новая')
        _, patch = monitor.prepare(self.rows, result | {'costs': {'RUB': '19500'}, 'cost_change': None})
        self.assertEqual(patch, {})
        self.write.assert_not_called()

    def test_unpriced_stay_is_not_a_veto_or_a_price_cut(self):
        self.rows[3] = self.rows[2] | dict(N='Отклонена', D=date.today().isoformat(), B='B', C='https://b.edu/')
        for i in self.rows:
            self.answers[i] = dict(id=i, state='changed' if i == 3 else 'same', set={}, costs={'RUB': '0'},
                                   housing={'kind': 'unknown'}, source=self.rows[i]['C'], note='Нет тарифа',
                                   quote='Arrange your own accommodation')
        changes, gaps, _, reviews = monitor.monitor()
        self.assertFalse(changes or gaps)
        self.assertEqual(list(reviews), [3])
        self.assertIn('жильё — стоимость не подтверждена', monitor._review_summary(self.rows, reviews))
        self.rows[3]['R'] = 'Отказ по стоимости: 25000 ₽'
        self.pages['https://b.edu/'] = 'Housing now estimated'
        self.assertFalse(monitor.monitor()[3])
        self.write.assert_not_called()

    def test_replaced_watch_url_without_snapshot_gets_reviewed_on_resume(self):
        self.answers[-2] = dict(id=-2, state='unavailable', note='', source='https://b.edu/', set={})
        monitor.monitor()
        monitor.LIST.write_text(monitor.LIST.read_text(encoding='utf-8').replace(
            'https://b.edu/', 'https://b.edu/new/'), encoding='utf-8')
        self.checked.clear()
        self.answers.clear()
        monitor.monitor()
        self.assertEqual(self.checked, [-2])
        self.checked.clear()
        monitor.monitor()
        self.assertEqual(self.checked, [])
        self.pages['https://b.edu/new/'] = 'Applications open'
        monitor.monitor()
        self.assertEqual(self.checked, [-2])

    def test_unconfirmed_denial_keeps_access_and_rechecks(self):
        self.rows[2]['X'] = 'Доступна'
        denial = dict(id=2, state='changed', set={'X': 'Недоступна'}, costs={'RUB': '0'}, note='Требуется зарубежный вуз',
                      source='https://a.edu/', quote='Students at a university overseas')
        with patch.object(monitor, 'research', side_effect=[
                [denial, dict(id=-2, state='same', note='', source='', set={})],
                [denial | {'set': {'X': 'Доступна'}}]]):
            changes, gaps, _, _ = monitor.monitor()
        self.assertEqual(gaps, ['A'])
        self.assertFalse(changes)
        self.write.assert_not_called()
        self.answers[2] = denial | dict(state='changed', set={'X': 'Недоступна'},
                                        quote='Domestic universities only', note='Только местные вузы')
        changes, gaps, _, _ = monitor.monitor()
        self.assertFalse(gaps)
        self.assertEqual(changes[2]['X'], 'Недоступна')

    def test_failed_access_review_does_not_drop_other_changes(self):
        self.rows[2]['X'] = 'Доступна'
        self.rows[3] = self.rows[2] | {'B': 'B', 'C': 'https://b.edu/', 'X': ''}
        batch = [dict(id=2, state='changed', set={'X': 'Недоступна'}, note='Только местные вузы',
                      source='https://a.edu/', quote='Domestic universities only'),
                 dict(id=3, state='changed', set={'X': 'Доступна'}, costs={'RUB': '0'}, note='Открытый набор',
                      source='https://b.edu/', quote='Worldwide')]
        with patch.object(monitor, 'research', side_effect=[batch, RuntimeError('Сбой')]), self.assertLogs(level='WARNING'):
            changes, gaps, _, _ = monitor.monitor()
        self.assertEqual(gaps, ['A'])
        self.assertEqual(set(changes), {3})
        self.assertEqual(changes[3]['X'], 'Доступна')

    def test_retry_after_conflict_and_row_move(self):
        self.answers[2] = dict(id=2, state='conflict', note='Разные сроки', source='https://a.edu/', set={})
        self.assertEqual(monitor.monitor()[1], ['A'])
        self.checked.clear()
        self.rows[7] = self.rows.pop(2)
        monitor.monitor()
        self.assertEqual(self.checked, [7])
        self.checked.clear()
        monitor.monitor()
        self.assertEqual(self.checked, [])

    def test_concurrent_edit_skips_one_row_and_rechecks_after_move(self):
        self.rows[3] = self.rows[2] | {'B': 'B', 'C': 'https://b.edu/'}
        for i, row in self.rows.items():
            self.answers[i] = dict(id=i, state='changed', quote='Worldwide', note='Открыто для всех',
                                   source=row['C'], set={'X': 'Доступна'}, costs={'RUB': '0'})
        updated = {2: self.rows[2] | {'Q': 'Правка модератора'}, 3: self.rows[3] | {'S': '123'}}
        self.write.side_effect = lambda old, changes: self.real_write_sheet(old, changes)

        def record(_, address, values):
            for col, value in zip(monitor.COLUMNS[monitor.COLUMNS.index(address[0]):], values[0]):
                if value is not None:
                    updated[int(address[1:])][col] = value

        with patch.object(monitor, 'snapshot', side_effect=[self.rows] + [updated] * 10), \
                patch.object(monitor, 'update_values', side_effect=record), \
                self.assertLogs(level='WARNING'):
            changes, gaps, _, _ = monitor.monitor()
        self.assertEqual(set(changes), {3})
        self.assertEqual(updated[3]['S'], '123')
        self.assertEqual(updated[3]['X'], 'Доступна')
        self.assertEqual(len(gaps), 1)
        self.rows[7] = updated[2]
        del self.rows[2]
        self.checked.clear()
        self.answers.clear()
        monitor.monitor()
        self.assertEqual(self.checked, [7])
        self.assertFalse(list(monitor.REPORTS.glob('*.pending.json')))

    @patch('monitor.time.sleep')
    def test_lost_response_after_commit_does_not_repeat_sparse_write(self, sleep):
        self.rows[2].update(D='2027-01-01', E='Ручные даты')
        change = {'D': '', 'F': 'очно'}
        saved = {2: self.rows[2] | change}
        for error in (requests.ReadTimeout, requests.ConnectionError):
            with self.subTest(error=error), patch.object(monitor, 'snapshot', side_effect=[self.rows, saved, saved]), \
                    patch.object(monitor, 'update_values', side_effect=error) as writer, \
                    self.assertLogs(level='WARNING'):
                self.assertEqual(self.real_write_sheet(self.rows, {2: change}), set())
            writer.assert_called_once_with(monitor.GID, 'D2', [['', None, 'очно']])

    @patch('monitor.time.sleep')
    def test_timeout_retries_unchanged_row_and_verifies_second_timeout(self, sleep):
        change = {'X': 'Доступна'}
        saved = {2: self.rows[2] | change}
        with patch.object(monitor, 'snapshot', side_effect=[self.rows, self.rows, saved, saved]), \
                patch.object(monitor, 'update_values', side_effect=requests.ReadTimeout) as writer, \
                self.assertLogs(level='WARNING'):
            self.assertEqual(self.real_write_sheet(self.rows, {2: change}), set())
        self.assertEqual(writer.call_count, 2)

    @patch('monitor.time.sleep')
    def test_timeout_does_not_retry_over_moderator_or_new_submission(self, sleep):
        cases = [(self.rows, {'Q': 'Черновик'}), ({}, {'B': 'Курс', 'C': 'https://course.edu/'})]
        for before, change in cases:
            current = {2: self.rows[2] | {'N': 'Опубликована'}}
            with self.subTest(change=change), patch.object(monitor, 'snapshot', side_effect=[before, current]), \
                    patch.object(monitor, 'update_values', side_effect=requests.ReadTimeout) as writer, \
                    self.assertLogs(level='WARNING'):
                self.assertEqual(self.real_write_sheet(before, {2: change}), {2})
                self.assertEqual(writer.call_count, 1)

    @patch('monitor.time.sleep')
    def test_unresolved_timeout_keeps_plan_and_progress(self, sleep):
        self.answers[2] = dict(id=2, state='changed', quote='Worldwide', note='Набор',
                               source='https://a.edu/', set={'X': 'Доступна'}, costs={'RUB': '0'})
        self.write.side_effect = self.real_write_sheet
        with patch.object(monitor, 'update_values', side_effect=requests.ReadTimeout) as writer, \
                self.assertLogs(level='WARNING'), self.assertRaises(requests.ReadTimeout):
            monitor.monitor()
        self.assertEqual(writer.call_count, 2)
        plan, = monitor.REPORTS.glob('*.pending.json')
        self.assertEqual(json.loads(plan.read_text(encoding='utf-8'))['2']['X'], 'Доступна')
        self.assertTrue(monitor._load_progress(date.today().isoformat())['checks'])
        self.assertFalse(page_watch.load(monitor.REPORTS))

    def test_moderation_or_deletion_prevents_stale_write(self):
        for current in ({}, {2: self.rows[2] | {'N': 'Опубликована'}}, {2: self.rows[2] | {'N': 'Отклонена'}}):
            with self.subTest(current=current), patch.object(monitor, 'snapshot', return_value=current), \
                    patch.object(monitor, 'update_values') as writer, self.assertLogs(level='WARNING'):
                self.assertEqual(self.real_write_sheet(self.rows, {2: {'Q': 'Старый текст'}}), {2})
                writer.assert_not_called()

    def test_no_yield_splits_in_order_and_only_failed_half_stays_pending(self):
        calls = []

        def run(args, *, input, **kwargs):
            ids = list(map(int, json.loads(input.split('\nДанные: ')[1])))
            calls.append(ids)
            if len(ids) > 1:
                return monitor.subprocess.CompletedProcess(args, 4, '', 'Error: the run ended without a yield result.')
            if ids == [-2]:
                raise monitor.subprocess.TimeoutExpired(args, -525)
            result = dict(id=2, state='changed', quote='Worldwide', note='Открыто для всех',
                          source='https://a.edu/', set={'X': 'Доступна'}, costs={'RUB': '0'})
            return monitor.subprocess.CompletedProcess(args, 0, json.dumps({'results': [result]}))

        with patch.object(monitor, 'research', self.real_research), \
                patch.object(monitor.subprocess, 'run', side_effect=run), self.assertLogs(level='WARNING'):
            changes, gaps, _, _ = monitor.monitor()
        self.assertEqual(calls, [[2, -2], [2], [-2]])
        self.assertEqual(changes[2]['X'], 'Доступна')
        self.assertEqual(gaps, ['B: https://b.edu/'])
        monitor.monitor()
        self.assertEqual(self.checked, [-2])

    def test_process_timeout_splits_once_even_when_both_halves_time_out(self):
        for i in range(3, 10):
            self.rows[i] = self.rows[2] | {'B': str(i), 'C': f'https://a.edu/{i}'}
        timeout = monitor.subprocess.TimeoutExpired(['omp'], 600)
        with patch.object(monitor, 'research', self.real_research), \
                patch.object(monitor.subprocess, 'run', side_effect=timeout) as run, self.assertLogs(level='WARNING'):
            changes, gaps, _, _ = monitor.monitor()
        self.assertEqual(run.call_count, 3)
        self.assertFalse(changes)
        self.assertEqual(len(gaps), 9)
        monitor.monitor()
        batches = [list(call.args[0]) for call in monitor.research.call_args_list]
        self.assertEqual(batches, [[2, 3, 4, 5, 6], [7, 8, 9, -9]])

    def test_overnight_timeout_stops_before_retry_or_stale_commit(self):
        today = date.today()
        with patch.object(monitor, 'date') as clock:
            clock.today.return_value = today

            def sleep_until_tomorrow(*args, **kwargs):
                clock.today.return_value = today + timedelta(days=1)
                raise monitor.subprocess.TimeoutExpired(['omp'], -42333)

            with patch.object(monitor, 'research', self.real_research), \
                    patch.object(monitor.subprocess, 'run', side_effect=sleep_until_tomorrow) as run, \
                    self.assertLogs(level='WARNING'):
                changes, gaps, _, _ = monitor.monitor()
            self.assertTrue(gaps)
            self.assertFalse(changes)
            self.assertEqual(run.call_count, 1)
            self.discovery.assert_not_called()
            self.assertFalse(page_watch.load(monitor.REPORTS))
            self.assertTrue(monitor.monitor()[2])
            self.assertCountEqual(self.checked, [2, -2])

    def test_model_error_does_not_split_or_acknowledge_group(self):
        error = monitor.subprocess.CompletedProcess([], 1, '', 'No default model selected.')
        with patch.object(monitor, 'research', self.real_research), \
                patch.object(monitor.subprocess, 'run', return_value=error) as run, self.assertLogs(level='ERROR'):
            _, gaps, _, _ = monitor.monitor()
        self.assertEqual(run.call_count, 1)
        self.assertEqual(len(gaps), 2)
        monitor.monitor()
        self.assertCountEqual(self.checked, [2, -2])

    def test_paused_search_resumes_without_losing_earlier_results(self):
        for i in range(3, 13):
            self.rows[i] = self.rows[2] | {'B': str(i), 'C': f'https://a.edu/{i}', 'D': '2099-01-01'}
        def run(group, **kwargs):
            if 2 in group:
                raise monitor.ResearchPaused('Пауза')
            return [dict(id=i, state='changed', quote='Open', note='Набор', source=task['C'],
                         set={'X': 'Доступна'}, costs={'RUB': '0'}) for i, task in group.items()]
        with patch.object(monitor, 'research', side_effect=run), self.assertLogs(level='WARNING'):
            changes, gaps, _, _ = monitor.monitor()
        self.assertEqual(set(changes), set(range(3, 13)))
        self.assertTrue(gaps)
        monitor.monitor()
        self.assertCountEqual(self.checked, [2, -12])

    def test_failed_sheet_write_keeps_change_pending(self):
        monitor.monitor()
        self.rows[2]['N'] = 'Опубликована'
        self.pages['https://a.edu/'] = 'Extended deadline'
        self.answers[2] = dict(id=2, state='changed', quote='Extended deadline', note='Срок продлён',
                               source='https://a.edu/', set={})
        self.write.side_effect = RuntimeError('Сбой записи')
        with self.assertRaises(RuntimeError):
            monitor.monitor()
        plan, = monitor.REPORTS.glob('*.pending.json')
        saved = json.loads(plan.read_text(encoding='utf-8'))
        self.assertIn('Срок продлён', saved['2']['R'])
        self.write.side_effect = None
        self.checked.clear()
        self.answers.clear()
        changes, _, _, _ = monitor.monitor()
        self.assertEqual(self.checked, [])
        self.assertEqual(set(changes[2]), {'R'})
        self.assertIn('Срок продлён', changes[2]['R'])

    def test_interruption_restores_group_but_rechecks_changed_inputs(self):
        for i in range(3, 13):
            self.rows[i] = self.rows[2] | {'B': str(i), 'C': f'https://a.edu/{i}', 'D': '2099-01-01'}

        def interrupted(group, **kwargs):
            if 2 in group:
                raise KeyboardInterrupt
            return [dict(id=i, state='changed', quote='Open', note='Набор', source=task['C'],
                         set={'X': 'Доступна'}, costs={'RUB': '0'}) for i, task in group.items()]

        with patch.object(monitor, 'research', side_effect=interrupted), self.assertRaises(KeyboardInterrupt):
            monitor.monitor()
        self.rows[3]['Q'] = 'Правка модератора'
        self.pages['https://a.edu/4'] = 'Deadline extended'
        changes, gaps, _, _ = monitor.monitor()
        self.assertCountEqual(self.checked, [2, -12, 3, 4])
        self.assertFalse(gaps)
        self.assertEqual(set(changes), set(range(5, 13)))
        self.assertTrue(all(fields['X'] == 'Доступна' for fields in changes.values()))


class WatchTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        directory = Path(temp.name)
        self.enterContext(patch.multiple(monitor, LIST=directory / 'schools.md', REPORTS=directory))
        self.entry = 'Кандидат | 2027-01-17 | Проверить допуск | https://a.edu/ https://a.edu/apply'
        monitor.LIST.write_text('Уже в таблице\n\nОткрытый набор\n' + self.entry +
                                '\nЖдем анонс 2027\nБ | — | Ждём новый сезон | —\n'
                                'Закрыто, заново не добавлять\nСтарая школа: https://old.edu/', encoding='utf-8')

    def test_priority_window_and_daily_check_even_without_a_deadline(self):
        day = date.today()
        entries = [f'Школа {n} | {(day + timedelta(days=n)).isoformat()} | Проверить доступ | —'
                   for n in (15, 14, 7, 3, 1, 0, -1)]
        monitor.LIST.write_text('Страницы школ\nУже в таблице\nОткрытый набор\n' + '\n'.join(entries) +
                                '\nЖдем анонс 2027\nБ | — | Ждём новый сезон | —\nЗакрыто,', encoding='utf-8')
        checks = []

        def review(group, **kwargs):
            checks.extend(group.values())
            return [dict(id=i, state='same', note='', source='', set={}) for i in group]

        with patch.object(monitor, 'snapshot', return_value={}), patch.object(monitor, 'discover', return_value={}), \
                patch.object(monitor, 'research', side_effect=review):
            monitor.monitor()
            self.assertEqual([r['watch'].split(' | ')[0] for r in checks if r.get('priority_review')],
                             ['Школа 0', 'Школа 1', 'Школа 3', 'Школа 7', 'Школа 14'])
            self.assertTrue(all(r.get('priority_review') for r in checks[:5]))
            self.assertEqual(sum(r['watch'].startswith('Б |') for r in checks), 1)
            checks.clear()
            monitor.monitor()
            self.assertFalse(checks)
            with patch.object(monitor, 'date') as clock:
                clock.today.return_value = day + timedelta(days=1)
                monitor.monitor()
            self.assertEqual(sum(r['watch'].startswith('Б |') for r in checks), 1)
            self.assertTrue(any(r['watch'].startswith('Школа 15 |') and r.get('priority_review') for r in checks))

    def test_deadlines_reasons_and_no_duplicate_after_promotion(self):
        text = monitor.LIST.read_text(encoding='utf-8')
        data = watchlist.table(text, lambda name, urls: False, '2027-01-17')
        self.assertEqual(data[1][:6], ['Кандидат', 'до 17.01.2027', 'Уточняем', 'Проверить допуск',
                                       'https://a.edu/', 'https://a.edu/apply'])
        self.assertEqual(data[2][:3], ['Б', '—', 'Ждём анонс'])
        saved = [data[0], data[2]]
        with patch.object(monitor, '_watch_snapshot', return_value=saved), patch.object(monitor, 'update_values') as writer:
            monitor.sync_watch({5: {'B': 'Новое название', 'C': 'https://a.edu/apply/'}})
            writer.assert_not_called()

    def test_full_summary_includes_unpublished_deadlines_across_new_year(self):
        day = date(2027, 1, 1)
        entries = [f'{name} | {(day + timedelta(days=n)).isoformat()} | Проверить допуск | https://school.edu/{n}'
                   for name, n in [('Ранее', -2), ('Сколтех', -1), ('Сегодня', 0), ('KSME', 4),
                                   ('В каталоге', 7), ('Последний день', 14), ('Позже', 15)]]
        text = ('Уже в таблице\nОткрытый набор\n' + '\n'.join(entries)
                + '\nЖдем анонс 2027\nБез даты | — | Ждём объявления | —\nЗакрыто,')
        monitor.LIST.write_text(text, encoding='utf-8')
        rows = {2: {'B': 'Школа', 'C': 'https://school.edu/7', 'D': '2027-01-08', 'N': 'Новая'}}
        saved = watchlist.table(text, lambda name, urls: name == 'В каталоге', day.isoformat())
        with patch.object(monitor, 'date') as clock, patch.object(monitor, '_watch_snapshot', return_value=saved):
            clock.today.return_value = day
            watch = monitor.sync_watch(rows)
        report = monitor._deadline_summary(rows, watch, day)
        self.assertEqual(report.splitlines(), [
            '2027-01-08 — Школа',
            'Наблюдение: нужна проверка до публикации',
            '2027-01-01 — Сегодня', '2027-01-05 — KSME', '2027-01-15 — Последний день',
            'Наблюдение: срок прошёл вчера', '2026-12-31 — Сколтех',
        ])

    @patch('monitor.time.sleep')
    def test_watch_timeout_rechecks_before_retry(self, sleep):
        data = watchlist.table(monitor.LIST.read_text(encoding='utf-8'), lambda name, urls: False,
                               date.today().isoformat())
        with patch.object(monitor, '_watch_snapshot', side_effect=[[], [], [], data]), \
                patch.object(monitor, 'update_values', side_effect=[requests.ReadTimeout, None]) as writer, \
                self.assertLogs(level='WARNING'):
            synced = monitor.sync_watch({})
        self.assertEqual(synced, data)
        self.assertEqual(writer.call_count, 2)
        self.assertEqual(writer.call_args.args[2], data)

    def test_waiting_lead_updates_without_entering_moderation(self):
        lead = dict(id=0, state='watch', set={'B': 'Летняя школа', 'D': '2027-01-10'},
                    source='https://uni.edu/apply', note='Нужна информация о курсе', quote='Apply by Jan 10')
        with patch.object(monitor, 'write_sheet') as writer:
            monitor.apply({}, [lead, lead], [], set())
            review = lead | dict(id=-1, _watch=self.entry, set={}, note='Проверить очный трек',
                                 source='https://a.edu/')
            monitor.apply({}, [review], [], set())
            writer.assert_not_called()
        data = watchlist.table(monitor.LIST.read_text(encoding='utf-8'), lambda name, urls: False, '2027-01-01')
        self.assertEqual([r[0] for r in data[1:]], ['Летняя школа', 'Кандидат', 'Б'])
        self.assertEqual(data[2][1:4], ['до 17.01.2027', 'Уточняем', 'Проверить очный трек'])

    def test_full_record_in_watch_note_keeps_identity_and_sources(self):
        note = 'Кандидат | 2027-01-17 | Проверить ML-проект | https://a.edu/ https://a.edu/projects'
        line = watchlist.proposal(self.entry, {}, 'https://a.edu/', note)
        self.assertEqual(watchlist.parse(line), ('Кандидат', '2027-01-17', 'Проверить ML-проект',
                                                ['https://a.edu/', 'https://a.edu/apply', 'https://a.edu/projects']))
        for wrong in (note.replace('Кандидат', 'Другой'), note.replace('2027-01-17', '2027-02-01')):
            with self.subTest(wrong=wrong), self.assertRaises(ValueError):
                watchlist.proposal(self.entry, {}, 'https://a.edu/', wrong)

    def test_invalid_lead_does_not_replace_cloud_data(self):
        for bad in ['=IMPORTDATA("x")', 'Две\nстроки', 'Лишняя | колонка']:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                watchlist.proposal(self.entry, {}, 'https://a.edu/', bad)
        monitor.LIST.write_text('Уже в таблице\nОткрытый набор\n', encoding='utf-8')
        with self.assertRaises(ValueError):
            monitor.sync_watch({})


class TelegramTests(unittest.TestCase):
    @patch('telegram_feed.requests.get')
    def test_pagination_and_edits(self, get):
        first = preview((1, 'Стажировка'), (2, 'Школа'), (3, 'Новости'))
        latest = preview((6, 'Новости'), (7, 'Research <b>internship</b>'))
        older = preview((2, 'Школа'), (3, 'Стажировка<br><a href="https://uni.edu/?a=1&amp;b=2">Заявка</a>'),
                        (4, 'Новости'), (5, 'Летняя программа'))
        get.side_effect = [first, latest, older, latest]
        _, checkpoint = telegram_feed.fetch('test', {})
        posts, checkpoint = telegram_feed.fetch('test', checkpoint)
        self.assertEqual({p['url'] for p in posts}, {f'https://t.me/Test/{i}' for i in (3, 5, 7)})
        edited = next(p for p in posts if p['url'].endswith('/3'))
        self.assertEqual(edited['text'], 'Стажировка Заявка')
        self.assertEqual(edited['links'], ['https://uni.edu/?a=1&b=2'])
        self.assertEqual(telegram_feed.fetch('test', checkpoint)[0], [])

    @patch('telegram_feed.requests.get')
    def test_repeated_page_cannot_advance_checkpoint(self, get):
        get.return_value = preview((10, 'Школа'))
        with self.assertRaises(ValueError):
            telegram_feed.fetch('test', {'1': 'old'})


class DiscoveryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        directory = Path(temp.name)
        watch = directory / 'schools.md'
        watch.write_text('Страницы школ\n\nУже в таблице\n\nОткрытый набор\n\nЗакрыто,', encoding='utf-8')
        (directory / 'SKILL.md').write_text('## Кого открывать\n### Критерии отбора\n## Итог пользователю', encoding='utf-8')
        self.enterContext(patch.multiple(monitor, LIST=watch, SKILL=directory, REPORTS=directory))
        self.enterContext(patch.object(monitor, 'snapshot', return_value={}))
        self.real_write_sheet = monitor.write_sheet
        self.enterContext(patch.object(monitor, 'write_sheet', return_value=set()))
        self.enterContext(patch.object(telegram_feed, 'CHANNELS', ('Test', 'Offline')))
        self.enterContext(patch.object(requests, 'get', side_effect=[preview((8, 'Стажировка')), requests.Timeout()]))

        fields = dict.fromkeys('BCEFGHIJKQTUW', '')
        fields.update(B='AI School', C='https://uni.edu/ai', X='Доступна',
                      Q='Срок: [дедлайн]\nГде: Женева, Швейцария\nРекомендательное письмо: нет\nВаши расходы: нет\nСтипендия и поддержка: нет')
        self.candidate = dict(id=0, state='changed', set=fields, source=fields['C'], quote='Applications open',
                              note='Набор', costs={'RUB': '0'}, housing={'kind': 'covered'})
        self.estimate = dict(kind='estimate', currency='RUB', amount='2000', unit='night',
                             arrival='2027-07-01', departure='2027-07-12', nights=11, city='Женева',
                             available=True, source='https://hostel.example/rates', quote='11 nights available')

    def test_confirmed_undated_intakes_can_open_close_and_gain_a_real_deadline(self):
        fields = self.candidate['set']
        old = dict.fromkeys(monitor.COLUMNS, '') | fields | {'N': 'Новая'}
        for timing in ('приём открыт, дедлайн не указан', 'заявки рассматривают по мере поступления', 'приём круглый год'):
            with self.subTest(timing=timing):
                draft = fields['Q'].replace('[дедлайн]', timing)
                _, new = monitor.prepare({}, self.candidate | dict(set=fields | {'Q': draft}))
                self.assertEqual((new['N'], new.get('D', ''), new['V']), ('Новая', '', 'дата не указана'))
                update = self.candidate | dict(id=2, set={'Q': draft})
                _, opened = monitor.prepare({2: old}, update)
                self.assertEqual(opened['Q'], draft)
                self.assertNotIn('D', opened)
                _, closed = monitor.prepare({2: old | opened}, update | dict(set={'Q': fields['Q']}))
                self.assertIn('Срок: [дедлайн]', closed['Q'])
                dated = {'D': '2099-04-15', 'Q': draft.replace(timing, '2099-04-15')}
                _, changed = monitor.prepare({2: old | opened}, update | dict(set=dated))
                self.assertEqual(changed['V'], '15 апреля 2099')
                for bad in ({'D': dated['D'], 'Q': draft}, {'Q': draft + '\nСрок: [дедлайн]'},
                            {'Q': draft.replace(timing, 'возможно, набор открыт')}):
                    with self.assertRaisesRegex(ValueError, 'Срок'):
                        monitor.prepare({2: old}, update | dict(set=bad))

    def test_required_expenses_route_new_cards_at_inclusive_limit(self):
        for amount, status in [('0', 'Новая'), ('20000', 'Новая'), ('20000.01', 'Только сайт')]:
            with self.subTest(amount=amount):
                _, row = monitor.prepare({}, self.candidate | {'costs': {'RUB': amount}})
                self.assertEqual(row['N'], status)
                self.assertEqual('Отказ по стоимости:' in row['R'], status == 'Только сайт')
        for costs in ({}, {'RUB': '-100'}, {'RUB': 'неизвестно'}, {'USD': 'NaN'}):
            with self.subTest(costs=costs), self.assertRaises(ValueError):
                monitor.prepare({}, self.candidate | {'costs': costs})

    def test_only_organizer_lodging_counts_once_for_the_whole_stay(self):
        for kind in ('included', 'covered', 'not_needed'):
            _, row = monitor.prepare({}, self.candidate | dict(costs={'RUB': '20000'}, housing={'kind': kind}))
            self.assertEqual(row['N'], 'Новая')
        known = dict(kind='known', currency='RUB', amount='18000', unit='stay')
        _, row = monitor.prepare({}, self.candidate | dict(costs={'RUB': '2001'}, housing=known))
        self.assertEqual(row['N'], 'Только сайт')
        stipend = dict(kind='stipend', currency='RUB', amount='1', guaranteed=True)
        _, row = monitor.prepare({}, self.candidate | dict(costs={'RUB': '2001'}, housing=known, payments=[stipend]))
        self.assertEqual(row['N'], 'Новая')

    def test_external_costs_are_itemized_but_never_count_against_limit(self):
        estimates = ['виза — 90 EUR https://consulate.example/fee', 'страховка — стоимость не подтверждена']
        for housing in (self.estimate, self.estimate | dict(amount='22000', unit='stay')):
            result = self.candidate | dict(costs={'RUB': '20000'}, housing=housing | {'currency': 'JPY'},
                                           estimates=estimates)
            with patch.object(monitor, '_rates') as rates:
                _, row = monitor.prepare({}, result)
                rates.assert_not_called()
            self.assertEqual(row['N'], 'Новая')
            self.assertNotIn('Отказ по стоимости:', row['R'])
            for column in ('I', 'Q'):
                self.assertIn('Ориентировочно (не от организатора): жильё — 22000 JPY за 11 ноч.', row[column])
                self.assertIn(housing['source'], row[column])
                for item in estimates:
                    self.assertIn(item, row[column])
            _, expensive = monitor.prepare({}, result | dict(costs={'RUB': '20001'}))
            self.assertEqual(expensive['N'], 'Только сайт')
            self.assertIn('20001.00 ₽', expensive['R'])

    def test_estimate_replaced_without_changing_status_or_organizer_price(self):
        fields = self.candidate['set'] | dict(I='Взнос 500 RUB')
        _, card = monitor.prepare({}, self.candidate | dict(set=fields, costs={'RUB': '500'}, housing=self.estimate))
        old = dict.fromkeys(monitor.COLUMNS, '') | card
        result = self.candidate | dict(id=2, set={k: old[k] for k in 'IQ'}, housing=self.estimate | dict(amount='3000'))
        _, changes = monitor.prepare({2: old}, result)
        self.assertNotIn('N', changes)
        self.assertTrue(changes['I'].startswith('Взнос 500 RUB'))
        for column in ('I', 'Q'):
            self.assertNotIn('22000 RUB', changes[column])
            self.assertEqual(changes[column].count('33000 RUB'), 1)

    def test_unconfirmed_stay_is_flagged_in_finances_not_held_for_watch(self):
        for missing in ({}, {'kind': 'unknown'}, {'source': ''}, {'quote': ''}, {'available': False},
                        {'source': 'https://t.me/hostel'}, {'nights': 10}, {'amount': '0'},
                        {'arrival': '2027-07-13'}, {'departure': ''}):
            with self.subTest(missing=missing):
                result = self.candidate | dict(housing=self.estimate | missing)
                if not missing:
                    del result['housing']
                _, row = monitor.prepare({}, result)
                self.assertEqual(row['N'], 'Новая')
                for column in ('I', 'Q'):
                    self.assertIn('жильё — стоимость не подтверждена', row[column])
                    self.assertNotIn('22000', row[column])

    def test_known_nightly_cost_across_year_and_unconfirmed_grant(self):
        housing = dict(kind='known', amount='3000', currency='RUB', unit='night',
                       arrival='2027-12-28', departure='2028-01-04', nights=7)
        grant = dict(kind='stipend', currency='RUB', amount='2000', guaranteed=False)
        _, row = monitor.prepare({}, self.candidate | dict(housing=housing, payments=[grant]))
        self.assertEqual(row['N'], 'Только сайт')
        self.assertIn('21000.00 ₽', row['R'])

    def test_only_guaranteed_pay_reduces_the_channel_cost(self):
        fields = self.candidate['set'] | {'G': 'Бакалавры', 'I': 'Взнос 50 000 ₽, зарплата 20 000 ₽, стипендия 10 000 ₽'}
        fields['Q'] = fields['Q'].replace('Ваши расходы: нет', 'Ваши расходы: 50 000 ₽ авансом').replace(
            'поддержка: нет', 'поддержка: зарплата 20 000 ₽ и стипендия 10 000 ₽')
        result = self.candidate | {'costs': {'RUB': '50000'}, 'set': fields}
        salary = dict(kind='salary', currency='RUB', amount='20000', guaranteed=True)
        stipend = dict(kind='stipend', currency='RUB', amount='10000', guaranteed=True)
        for payments, status in [([salary, stipend], 'Новая'),
                                 ([salary, stipend | {'guaranteed': False}], 'Только сайт'),
                                 ([salary | {'guaranteed': False}, stipend], 'Только сайт'),
                                 ([stipend | {'amount': '80000'}], 'Новая')]:
            with self.subTest(payments=payments):
                _, row = monitor.prepare({}, result | {'payments': payments})
                self.assertEqual(row['N'], status)
                self.assertEqual(row['I'], fields['I'])
                self.assertEqual(row['Q'], fields['Q'])
        self.assertEqual(monitor._cost_rub(result | {'payments': [stipend | {'amount': '80000'}]}), 0)
        with self.assertRaisesRegex(ValueError, 'гарантированная выплата'):
            monitor.prepare({}, result | {'cost_change': 'guaranteed_pay',
                                          'payments': [stipend | {'guaranteed': False}]})

    def test_foreign_expenses_use_nominal_and_cross_rate_without_changing_draft(self):
        cbr, ecb = requests.Response(), requests.Response()
        cbr.status_code = ecb.status_code = 200
        cbr._content = (b'<ValCurs><Valute><CharCode>EUR</CharCode><Value>100,00</Value><Nominal>1</Nominal></Valute>'
                        b'<Valute><CharCode>JPY</CharCode><Value>50</Value><Nominal>100</Nominal></Valute></ValCurs>')
        ecb._content = b'<Cube xmlns="urn:ecb"><Cube currency="ILS" rate="4"/></Cube>'
        monitor._rates.cache_clear()
        self.addCleanup(monitor._rates.cache_clear)
        requests.get.side_effect = [cbr, ecb]
        costs = {'JPY': '20000', 'ILS': '400'}
        _, row = monitor.prepare({}, self.candidate | {'costs': costs})
        self.assertEqual(row['N'], 'Новая')
        _, row = monitor.prepare({}, self.candidate | {'costs': costs | {'RUB': '1'}})
        self.assertEqual(row['N'], 'Только сайт')
        self.assertEqual(row['Q'], self.candidate['set']['Q'])
        stipend = dict(kind='stipend', currency='ILS', amount='400', guaranteed=True)
        _, row = monitor.prepare({}, self.candidate | {'costs': {'JPY': '60000'}, 'payments': [stipend]})
        self.assertEqual(row['N'], 'Новая')
        _, row = monitor.prepare({}, self.candidate | {'costs': {'JPY': '60001'}, 'payments': [stipend]})
        self.assertEqual(row['N'], 'Только сайт')
        with self.assertRaisesRegex(ValueError, 'Нет курса'):
            monitor.prepare({}, self.candidate | {'costs': {'XYZ': '5'}})

    def test_new_graduate_programs_do_not_enter_channel_queue(self):
        for audience, status in (('Магистранты и аспиранты', 'Только сайт'),
                                 ('Магистры с дипломом бакалавра', 'Только сайт'),
                                 ('Бакалавры с третьего курса и магистранты', 'Новая')):
            with self.subTest(audience=audience):
                fields = self.candidate['set'] | {'G': audience}
                _, patch = monitor.prepare({}, self.candidate | {'set': fields})
                self.assertEqual(patch['N'], status)

    def test_new_program_requires_confirmed_access(self):
        for access in ('', 'Недоступна', 'Не подтверждено'):
            with self.subTest(access=access), self.assertRaisesRegex(ValueError, 'допуск'):
                monitor.prepare({}, self.candidate | {'set': self.candidate['set'] | {'X': access}})

    def test_access_review_preserves_draft_and_moderation(self):
        for status in ('Новая', 'Опубликована'):
            old = dict.fromkeys(monitor.COLUMNS, '') | {'Q': 'Текст редактора', 'N': status}
            result = self.candidate | {'id': 5, 'set': {'X': 'Недоступна'}, 'note': 'Запрет по стране вуза'}
            _, patch = monitor.prepare({5: old}, result)
            self.assertEqual(set(patch), {'X', 'R'})
            self.assertEqual(patch['X'], 'Недоступна')
            self.assertIn('Запрет по стране вуза', patch['R'])
        with self.assertRaisesRegex(ValueError, 'Защищённая'):
            monitor.prepare({5: old | {'N': 'Отклонена'}}, result)

    def test_exclusion_kept_out_of_watch_and_not_duplicated(self):
        result = self.candidate | {'state': 'excluded', 'set': {'B': 'AI School 2027'},
                                   'note': 'Только местные вузы', 'quote': 'Domestic universities only'}
        self.assertEqual(monitor.apply({}, [result, result], [], set()), {})
        text = monitor.LIST.read_text(encoding='utf-8')
        self.assertEqual(text.count('Только местные вузы'), 1)
        self.assertNotIn('AI School', str(monitor.targets({})))

    def test_exclusion_review_weekly_and_daily_within_two_weeks(self):
        day = date.today()
        lines = ['Без адреса: только местные', 'Просроченная: онлайн', 'Сегодня: онлайн',
                 'Через две недели: онлайн', 'Позже: онлайн']
        original = monitor.LIST.read_text(encoding='utf-8') + ' не открывать\nАрхив' + monitor._EXCLUDED + '\n'.join(lines)
        monitor.LIST.write_text(original, encoding='utf-8')
        tasks = {-4: {'watch': 'Обычное наблюдение'}}
        selected, saved = monitor._exclusion_queue(tasks, day)
        self.assertEqual(list(selected.values()), lines)
        self.assertNotIn(-4, selected)
        results = []
        for i, delta in zip(selected, [None, -1, 0, 14, 15]):
            deadline = (day + timedelta(days=delta)).isoformat() if delta is not None else ''
            results.append(self.candidate | dict(id=i, state='same', set={}, review_deadline=deadline))
        monitor._save_exclusion_reviews(selected, saved, results, (day - timedelta(days=1)).isoformat(), [], set())
        seen = []

        def research(group, **kwargs):
            seen.extend(group.values())
            return [self.candidate | dict(id=i, state='same', set={}) for i in group]

        with patch.object(monitor, 'discover', return_value={}), patch.object(monitor, 'research', side_effect=research):
            self.assertFalse(monitor.monitor()[1])
            self.assertEqual([item['watch'] for item in seen], lines[2:4])
            self.assertTrue(all(item['priority_review'] and item['excluded_review'] for item in seen))
            seen.clear()
            monitor.monitor()
            self.assertFalse(seen)
        def due(n):
            return list(monitor._exclusion_queue({}, day + timedelta(days=n))[0].values())
        self.assertEqual(due(1), lines[3:])
        self.assertNotIn(lines[0], due(5))
        self.assertIn(lines[0], due(6))
        self.assertEqual(monitor.LIST.read_text(encoding='utf-8'), original)

    def test_exclusion_without_evidence_or_with_a_changed_source_remains_due(self):
        text = monitor.LIST.read_text(encoding='utf-8') + monitor._EXCLUDED + 'А\nБ\nВ\nГ\nД'
        monitor.LIST.write_text(text, encoding='utf-8')
        day = date.today()
        selected, saved = monitor._exclusion_queue({}, day)
        same = self.candidate | dict(state='same', set={})
        answers = [same | dict(id=-1), same | dict(id=-2, quote=''), same | dict(id=-3, state='unavailable'),
                   same | dict(id=-4, review_deadline='не дата')]
        gaps, retry = [], set()
        monitor._save_exclusion_reviews(selected, saved, answers, day.isoformat(), gaps, retry)
        self.assertEqual(retry, {-2, -3, -4})
        self.assertEqual(list(monitor._exclusion_queue({}, day)[0].values()), ['Б', 'В', 'Г', 'Д'])
        monitor.LIST.write_text(text.replace('А\nБ', 'А новая\nБ'), encoding='utf-8')
        self.assertIn('А новая', monitor._exclusion_queue({}, day)[0].values())
        with self.assertLogs(level='WARNING'):
            monitor.apply({}, [self.candidate | dict(id=-1)], [], retry, selected=selected)
        self.assertIn(-1, retry)
        monitor.write_sheet.assert_not_called()

    def test_exclusion_moves_only_after_confirmation_and_never_duplicates(self):
        lines = ['AI School: другое условие https://uni.edu/ai', 'Другая: старый адрес https://other.edu/']
        text = monitor.LIST.read_text(encoding='utf-8') + monitor._EXCLUDED + '\n'.join(lines)
        monitor.LIST.write_text(text, encoding='utf-8')
        selected, _ = monitor._exclusion_queue({}, date.today())
        candidate = self.candidate | dict(id=-1, set=self.candidate['set'] | {'G': 'Магистранты'})
        watch = self.candidate | dict(id=-2, state='watch', set={'B': 'Другая'}, source='https://other.edu/apply',
                                      note='Проверить допуск из РФ')
        retry = set()
        with patch.object(monitor, 'write_sheet', return_value={2}):
            monitor.apply({}, [candidate], [], retry, selected=selected)
        self.assertEqual(retry, {-1})
        self.assertEqual(monitor.LIST.read_text(encoding='utf-8'), text)
        with self.assertLogs(level='WARNING'):
            monitor.apply({3: {'N': 'Отклонена', 'B': 'Прежнее', 'C': 'https://uni.edu/ai/'}},
                          [candidate], [], set(), selected=selected)
        monitor.write_sheet.assert_not_called()
        changes = monitor.apply({}, [candidate, watch], [], set(), selected=selected)
        self.assertEqual(changes[2]['N'], 'Только сайт')
        updated = monitor.LIST.read_text(encoding='utf-8')
        self.assertIn('AI School: https://uni.edu/ai\n', updated)
        self.assertIn('Другая | — | Проверить допуск из РФ | https://other.edu/apply https://other.edu/', updated)
        self.assertFalse(updated.partition(monitor._EXCLUDED)[2].strip())
        monitor.LIST.write_text(updated + lines[1], encoding='utf-8')
        with self.assertLogs(level='WARNING'):
            monitor.apply({}, [watch], [], set(), selected=selected)
        self.assertEqual(monitor.LIST.read_text(encoding='utf-8'), updated + lines[1])

    def test_hybrid_needs_the_country_of_the_in_person_site(self):
        fields = self.candidate['set']
        for place in ('Женева', 'Женева, или онлайн', 'онлайн'):
            with self.subTest(place=place), self.assertLogs(level='WARNING'):
                proposal = self.candidate | {'set': fields | {
                    'F': 'оба', 'Q': fields['Q'].replace('Женева, Швейцария', place)}}
                gaps = []
                self.assertEqual(monitor.apply({}, [proposal], gaps, set()), {})
                self.assertEqual(gaps, [fields['C']])

    def test_busy_append_is_not_saved_as_a_new_school(self):
        with patch.object(monitor, 'write_sheet', return_value={2}):
            retry, gaps = set(), []
            self.assertEqual(monitor.apply({}, [self.candidate], gaps, retry), {})
        self.assertEqual(retry, {0})
        self.assertIn('AI School', gaps[0])
        self.assertNotIn('AI School', monitor.LIST.read_text(encoding='utf-8'))

    def test_new_form_response_does_not_get_overwritten(self):
        existing = {2: {'B': 'Другой ответ', 'C': 'https://other.edu/'}}
        with patch.object(monitor, 'snapshot', return_value=existing), patch.object(monitor, 'update_values') as writer, \
                self.assertLogs(level='WARNING'):
            self.assertEqual(self.real_write_sheet({}, {2: self.candidate['set']}), {2})
            writer.assert_not_called()

    def test_quota_defers_jobs_until_service_timestamp(self):
        failure = monitor.subprocess.CompletedProcess([], 1, '', 'usage_limit_reached) retry-after=2099-12-01T10:00:00.000Z')
        with patch.object(monitor.subprocess, 'run', return_value=failure) as call:
            with self.assertRaises(monitor.ResearchPaused):
                monitor.research({1: {}})
            with self.assertLogs(level='WARNING'):
                changes, gaps, _, _ = monitor.monitor()
            self.assertEqual(changes, {})
            self.assertIn('2099-12-01', gaps[0])
            self.assertEqual(call.call_count, 1)
            self.assertFalse(page_watch.load(monitor.REPORTS))

    def test_overlapping_searches_and_failed_channel(self):
        def run(*args, input, **kwargs):
            values = json.loads(input.split('\nДанные: ')[1])
            if 'анонсы' in values or 'Ищи школы и интенсивы' in input:
                result = self.candidate | {'id': 8} if 'анонсы' in values else self.candidate
                return monitor.subprocess.CompletedProcess(args, 0, json.dumps({'results': [result]}))
            raise TimeoutError('Недоступен поиск стажировок')

        with patch.object(monitor.subprocess, 'run', side_effect=run), self.assertLogs(level='WARNING'):
            changes, gaps, _, _ = monitor.monitor()
        self.assertEqual([row['B'] for row in changes.values()], ['AI School'])
        self.assertEqual(changes[2]['N'], 'Новая')
        self.assertIn('Telegram @Offline', gaps)
        self.assertIn('Стажировки: Россия и СНГ', gaps)
        self.assertEqual(set(telegram_feed.load(monitor.REPORTS)), {'Test'})

    def test_telegram_as_only_evidence_is_retried(self):
        def search(items, **kwargs):
            if 'анонсы' not in items:
                return []
            return [self.candidate | {'id': 8, 'source': 'https://t.me/Test/8'}]

        with patch.object(monitor, 'research', side_effect=search), self.assertLogs(level='WARNING'):
            changes, gaps, _, _ = monitor.monitor()
        self.assertEqual(changes, {})
        self.assertIn('https://t.me/Test/8', gaps)
        self.assertNotIn('Test', telegram_feed.load(monitor.REPORTS))

    @patch.object(telegram_feed, 'CHANNELS', ())
    def test_regional_resume_only_repeats_failed_search_until_next_day(self):
        calls = []
        def search(items, *, focus):
            calls.append(focus)
            if 'Россия и СНГ.' in focus and 'Ищи школы' in focus and 'за пределами' not in focus:
                raise monitor.ResearchPaused('Пауза')
            return []

        with patch.object(monitor, 'research', side_effect=search), self.assertLogs(level='WARNING'):
            _, gaps, _, _ = monitor.monitor()
        self.assertEqual(gaps, ['Школы: Россия и СНГ'])
        with patch.object(monitor, 'research', return_value=[]) as retry:
            self.assertFalse(monitor.monitor()[1])
            retry.assert_called_once()
            self.assertIn('Только регион проведения: Россия и СНГ.', retry.call_args.kwargs['focus'])
            self.assertIn('Ищи школы', retry.call_args.kwargs['focus'])
            retry.reset_mock()
            with patch.object(monitor, 'date') as clock:
                clock.today.return_value = date.today() + timedelta(days=1)
                monitor.monitor()
            self.assertCountEqual([c.kwargs['focus'] for c in retry.call_args_list], calls)

    @patch.object(telegram_feed, 'CHANNELS', ('Test',))
    @patch.object(monitor, 'REGIONS', ())
    def test_partial_telegram_batch_retries_missing_conflicted_and_edited_posts(self):
        first = preview(*[(n, 'Стажировка') for n in range(1, 13)])
        later = preview((11, 'Стажировка 2027'), (12, 'Стажировка'), (13, 'Летняя школа'))
        requests.get.side_effect = [first, later, later]
        same = dict(state='same', source='', note='', set={})
        def partial(items, **kwargs):
            results = [dict(same, id=p['id']) for p in items['анонсы'] if p['id'] != 3]
            if items['анонсы'][0]['id'] == 1:
                results.append(dict(same, id=1, state='conflict', source='https://uni.edu/apply'))
            return results

        with patch.object(monitor, 'research', side_effect=partial), self.assertLogs(level='WARNING'):
            _, gaps, _, _ = monitor.monitor()
        self.assertCountEqual(gaps, ['https://t.me/Test/3', 'https://uni.edu/apply'])
        with patch.object(monitor, 'research', side_effect=lambda items, **kw: [
                dict(same, id=p['id']) for p in items['анонсы']]) as retry:
            self.assertFalse(monitor.monitor()[1])
            retry.assert_called_once()
            posts = retry.call_args.args[0]['анонсы']
            self.assertEqual({p['id']: p['text'] for p in posts},
                             {1: 'Стажировка', 3: 'Стажировка', 11: 'Стажировка 2027', 13: 'Летняя школа'})
        cursor = telegram_feed.load(monitor.REPORTS)['Test']
        self.assertEqual(telegram_feed.fetch('Test', cursor)[0], [])

    @patch.object(telegram_feed, 'CHANNELS', ('Test',))
    @patch.object(monitor, 'REGIONS', ('Россия и СНГ',))
    def test_failed_write_replays_discoveries_and_invalidates_edited_post(self):
        requests.get.side_effect = [preview((8, 'Школа'), (9, 'Стажировка')),
                                    preview((8, 'Школа'), (9, 'Стажировка отменена'))]
        def search(items, *, focus):
            if 'анонсы' in items:
                return [self.candidate | {'id': 8}, self.candidate | {'id': 9, 'set': self.candidate['set'] |
                        {'B': 'Cancelled', 'C': 'https://uni.edu/closed'}}]
            return []

        with patch.object(monitor, 'research', side_effect=search), \
                patch.object(monitor, 'write_sheet', side_effect=RuntimeError('Сбой записи')), \
                self.assertRaisesRegex(RuntimeError, 'Сбой записи'):
            monitor.monitor()
        with patch.object(monitor, 'research', return_value=[dict(id=9, state='same', source='', note='', set={})]) as retry:
            changes, gaps, _, _ = monitor.monitor()
        retry.assert_called_once()
        self.assertEqual([p['id'] for p in retry.call_args.args[0]['анонсы']], [9])
        self.assertFalse(gaps)
        self.assertEqual([c['B'] for c in changes.values()], ['AI School'])
        self.assertIn('https://t.me/Test/8', changes[2]['R'])
