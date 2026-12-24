import io
import json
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
        self.enterContext(patch.multiple(monitor, LIST=watch, REPORTS=directory))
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
            return [self.answers.get(i, dict(id=i, state='same', note='', source='', set={})) for i in group]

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
                               source='https://a.edu/form', set={'D': deadline, 'Q': draft})
        changes, gaps, full = monitor.monitor()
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
                                   source=row['C'], set={'X': 'Доступна'})
        updated = {2: self.rows[2] | {'Q': 'Правка модератора'}, 3: self.rows[3] | {'S': '123'}}
        self.write.side_effect = lambda old, changes: self.real_write_sheet(old, changes)

        def record(_, address, values):
            updated[int(address[1:])][address[0]] = values[0][0]

        with patch.object(monitor, 'snapshot', side_effect=[self.rows] + [updated] * 10), \
                patch.object(monitor, 'update_values', side_effect=record) as writer, \
                self.assertLogs(level='WARNING'):
            changes, gaps, _ = monitor.monitor()
        self.assertEqual(set(changes), {3})
        self.assertEqual([call.args[1] for call in writer.call_args_list], ['R3', 'X3'])
        self.assertEqual(len(gaps), 1)
        self.rows[7] = updated[2]
        del self.rows[2]
        self.checked.clear()
        self.answers.clear()
        monitor.monitor()
        self.assertEqual(self.checked, [7])
        self.assertFalse(list(monitor.REPORTS.glob('*.pending.json')))

    def test_moderation_or_deletion_prevents_stale_write(self):
        for current in ({}, {2: self.rows[2] | {'N': 'Опубликована'}}, {2: self.rows[2] | {'N': 'Отклонена'}}):
            with self.subTest(current=current), patch.object(monitor, 'snapshot', return_value=current), \
                    patch.object(monitor, 'update_values') as writer, self.assertLogs(level='WARNING'):
                self.assertEqual(self.real_write_sheet(self.rows, {2: {'Q': 'Старый текст'}}), {2})
                writer.assert_not_called()

    def test_paused_search_resumes_without_losing_earlier_results(self):
        for i in range(3, 13):
            self.rows[i] = self.rows[2] | {'B': str(i), 'C': f'https://a.edu/{i}', 'D': '2099-01-01'}
        def run(group, **kwargs):
            if 2 in group:
                raise monitor.ResearchPaused('Пауза')
            return [dict(id=i, state='changed', quote='Open', note='Набор', source=task['C'],
                         set={'X': 'Доступна'}) for i, task in group.items()]
        with patch.object(monitor, 'research', side_effect=run), self.assertLogs(level='WARNING'):
            changes, gaps, _ = monitor.monitor()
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
        changes, _, _ = monitor.monitor()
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
                         set={'X': 'Доступна'}) for i, task in group.items()]

        with patch.object(monitor, 'research', side_effect=interrupted), self.assertRaises(KeyboardInterrupt):
            monitor.monitor()
        self.rows[3]['Q'] = 'Правка модератора'
        self.pages['https://a.edu/4'] = 'Deadline extended'
        changes, gaps, _ = monitor.monitor()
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
        self.candidate = dict(id=0, state='changed', set=fields, source=fields['C'], quote='Applications open', note='Набор')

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
                changes, gaps, _ = monitor.monitor()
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
            changes, gaps, _ = monitor.monitor()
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
            changes, gaps, _ = monitor.monitor()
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
            _, gaps, _ = monitor.monitor()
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
            _, gaps, _ = monitor.monitor()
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
            changes, gaps, _ = monitor.monitor()
        retry.assert_called_once()
        self.assertEqual([p['id'] for p in retry.call_args.args[0]['анонсы']], [9])
        self.assertFalse(gaps)
        self.assertEqual([c['B'] for c in changes.values()], ['AI School'])
        self.assertIn('https://t.me/Test/8', changes[2]['R'])
