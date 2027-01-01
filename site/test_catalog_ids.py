import hashlib
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import build_data
import monitor
import sheets_client
import watchlist


TODAY = date(2026, 12, 29)
URL = 'https://school.example/application/'
TITLE = 'Straße   ML'
ORIGINAL = hashlib.sha256(b'https://school.example/application\nstrasse ml').hexdigest()[:16]
LEAD = 'Waiting | — | private reason | https://wait.example/ https://extra.example/'
SOURCE = ('Страницы школ\nУже в таблице\n\nОткрытый набор\n\nЖдем анонс\n' + LEAD +
          '\nOther | — | check | https://other.example/\nЗакрыто, старые записи\n')


def school(title=TITLE, url=URL):
    row = dict.fromkeys(monitor.HEADERS, '')
    row.update({'Название школы': title, 'Ссылка на официальную страницу': url,
                'Статус': 'Опубликована', 'Доступность для студентов РФ': 'Доступна'})
    return row


def public(rows, watch=()):
    return build_data.build(rows, watch, TODAY)


def watch_rows(text):
    headers, *rows = watchlist.table(text, lambda name, links: False, TODAY.isoformat())
    return [dict(zip(headers, row)) for row in rows]


class StableCatalogIds(unittest.TestCase):
    def test_existing_bookmark_and_new_form_response_survive_edits(self):
        legacy, = public([school()])
        self.assertEqual(legacy['id'], ORIGINAL)
        for tagged in ('id:' + ORIGINAL, ''):
            with self.subTest(tagged=tagged):
                row = school() | {watchlist.ID_HEADER: tagged}
                before, = public([school('', ''), row])
                if tagged:
                    self.assertEqual(before['id'], legacy['id'])
                else:
                    # Even empty/filtered rows count in the append-only Sheets source.
                    self.assertNotEqual(before['id'], public([row])[0]['id'])
                for title, url in [('New name', URL), (TITLE, 'https://new.example/'),
                                   ('New name', 'https://new.example/')]:
                    updated, = public([school('', ''), row | school(title, url)])
                    self.assertEqual(updated['id'], before['id'])
                    self.assertEqual((updated['title'], updated['url']), (title, url))
                    self.assertNotIn(watchlist.ID_HEADER, updated)

    def test_open_applications_do_not_wait_for_an_announcement_or_get_a_fake_date(self):
        for text, label in [('приём открыт, дедлайн не указан', 'Без точной даты'),
                            ('заявки рассматривают по мере поступления', 'По мере поступления'),
                            ('приём круглый год', 'Круглый год'), ('[дедлайн]', None), ('ещё не объявлен', None)]:
            with self.subTest(text=text):
                row = school() | {'Статус': 'Новая', 'Черновик поста': 'Школа\nСрок: ' + text,
                                  'Что нужно для заявки, комментарий': 'Подать через https://school.example/'}
                item, = public([row])
                self.assertIsNone(item['deadline'])
                self.assertEqual(item.get('intake'), label)
                self.assertEqual(bool(item.get('waiting')), label is None)

    def test_cover_and_text_keep_one_saved_identity(self):
        cover = school() | {watchlist.ID_HEADER: 'id:' + ORIGINAL}
        post = 'https://t.me/ml_summer_schools/42'
        text = school('STRASSE ML', URL.rstrip('/')) | {watchlist.ID_HEADER: '', 'Ссылка на пост': post}
        program, = public([cover, text])
        self.assertEqual((program['id'], program['post_url']), (ORIGINAL, post))
        edited = text | {'Название школы': 'Updated', watchlist.ID_HEADER: 'id:' + ORIGINAL}
        self.assertEqual(public([cover, edited])[0]['title'], 'Updated')

    def test_watch_ids_follow_the_source_not_the_sort_position(self):
        tagged = watchlist.pin_ids(SOURCE)
        original = watch_rows(tagged)
        edited = tagged.replace('Waiting', 'A new name').replace('wait.example', 'new.example')
        next_rows = watch_rows(edited)
        self.assertNotEqual(original[0]['Программа / источник'], next_rows[0]['Программа / источник'])
        before = {p['title']: p['id'] for p in public([], original)}
        after = {p['title']: p['id'] for p in public([], next_rows)}
        self.assertEqual(after, {'A new name': before['Waiting'], 'Other': before['Other']})
        lead = next(line for line in edited.splitlines() if line.startswith('A new name |'))
        revised = watchlist.proposal(lead, {}, 'https://new.example/', 'New note')
        self.assertEqual(watchlist.marker_id(revised), before['Waiting'])
        self.assertEqual(watchlist.parse(revised)[3], ['https://new.example/', 'https://extra.example/'])
        payload = str(public([], next_rows))
        for hidden in ('private reason', 'extra.example', 'id:', '<!--'):
            self.assertNotIn(hidden, payload)
        with self.assertRaisesRegex(ValueError, 'ID'):
            public([], [next_rows[0] | {watchlist.ID_HEADER: ''}])

    def test_promotion_preserves_bookmark_when_both_fields_change(self):
        watch = watch_rows(watchlist.pin_ids(SOURCE))
        old = next(p for p in public([], watch) if p['title'] == 'Waiting')
        promoted = school('Confirmed', 'https://apply.example/') | {watchlist.ID_HEADER: 'id:' + old['id']}
        programs = public([promoted], watch)
        self.assertEqual([(p['title'], p.get('announcement')) for p in programs if p['id'] == old['id']],
                         [('Confirmed', None)])


class CatalogMigration(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.source = Path(directory.name) / 'schools.md'
        self.source.write_text(SOURCE, encoding='utf-8')
        self.enterContext(patch.object(monitor, 'LIST', self.source))
        headers = [*monitor.HEADERS, 'Виза', 'Дополнительно', 'Скрытый столбец']
        original = school() | {'Виза': 'не менять'}
        self.main = [headers, [], [original.get(name, '') for name in headers], ['timestamp']]
        self.watch = [row[:-1] for row in watchlist.table(SOURCE, lambda name, links: False, TODAY.isoformat())]
        self.tabs = {monitor.GID: self.main, monitor.WATCH_GID: self.watch}
        self.enterContext(patch.object(monitor, 'sheet_values', side_effect=self.read))
        self.enterContext(patch.object(build_data, 'sheet_values', side_effect=self.read))
        self.writer = self.enterContext(patch.object(monitor, 'update_values', side_effect=self.append))

    def read(self, gid):
        return [row[:] for row in self.tabs[gid]]

    def append(self, gid, cell, values):
        self.assertEqual(cell, 'AB1' if gid == monitor.GID else 'I1')
        rows = self.tabs[gid]
        width = len(rows[0])
        for row, (value,) in zip(rows, values, strict=True):
            if value:
                row.extend([''] * (width - len(row)))
                row.append(value)

    def catalog(self):
        return {p['title']: p['id'] for p in public(build_data.sheet(monitor.GID, monitor.HEADERS),
                                                   build_data.sheet(monitor.WATCH_GID, ['Сайт']))}

    def test_one_time_migration_preserves_public_ids_and_skips_empty_rows(self):
        old = self.catalog()
        monitor.migrate_ids()
        self.assertEqual(self.catalog(), old)
        self.assertEqual(self.main[1], [])
        self.assertEqual(self.main[2][24], 'не менять')
        self.assertEqual(self.main[2][-1], 'id:' + ORIGINAL)
        self.main[2][1:3] = ['After', 'https://new.example/']
        self.main.append(['timestamp', 'New', 'https://fresh.example/'])
        self.writer.reset_mock()
        monitor.migrate_ids()
        self.writer.assert_not_called()
        self.assertEqual(self.catalog()['After'], old[TITLE])
        originals = {}
        tasks = monitor.targets({}, originals)
        self.assertNotIn('<!--', str(tasks))
        self.assertEqual({watchlist.marker_id(line) for line in originals.values()}, {old['Waiting'], old['Other']})

    def test_promotion_carries_watch_id_in_the_same_sparse_append(self):
        monitor.migrate_ids()
        original = self.catalog()['Waiting']
        lead = next(line for line in self.source.read_text(encoding='utf-8').splitlines() if line.startswith('Waiting |'))
        fields = dict.fromkeys('BCEFGHIJKQTUW', '')
        fields.update(B='Confirmed', C='https://apply.example/', X='Доступна',
                      Q='Срок: [дедлайн]\nГде: Женева, Швейцария\nРекомендательное письмо: нет\n'
                        'Ваши расходы: нет\nСтипендия и поддержка: нет')
        result = dict(id=-1, state='changed', set=fields, source=fields['C'], quote='Apply', note='Набор',
                      costs={'RUB': '0'}, housing={'kind': 'covered'}, _watch=lead)

        def save(gid, cell, values):
            self.assertEqual((gid, cell), (monitor.GID, 'B5'))
            block, = values
            self.assertEqual(block[-4:-1], [None, None, None])
            self.main.append(['', *(value or '' for value in block)])

        self.writer.side_effect = save
        with patch.object(monitor, 'REPORTS', self.source.parent):
            monitor.apply(monitor.snapshot(), [result | {'housing': {'kind': 'unknown'}}], [], set())
            self.assertIn('жильё — стоимость не подтверждена', self.main[-1][8])
        self.assertEqual(self.catalog()['Confirmed'], original)
        self.assertNotIn('Waiting |', self.source.read_text(encoding='utf-8'))

    def test_inconsistent_watch_copy_or_concurrent_edit_never_overwrites_data(self):
        self.watch[1][0] = 'Changed elsewhere'
        with self.assertRaisesRegex(ValueError, 'schools.md'):
            monitor.migrate_ids()
        self.writer.assert_not_called()
        self.watch[1][0] = 'Other'
        first = self.read(monitor.GID)
        self.main[0].append('New column')
        with patch.object(monitor, 'sheet_values', side_effect=[first, self.watch, self.main]), \
                self.assertRaisesRegex(RuntimeError, 'ID'):
            monitor.migrate_ids()
        self.writer.assert_not_called()
        self.assertEqual(self.source.read_text(encoding='utf-8'), SOURCE)

    def test_expands_full_sheet_before_writing_id_column(self):
        info = {'title': 'Form Responses 1', 'gridProperties': {'rowCount': 10, 'columnCount': 27}}
        with patch.object(sheets_client, '_token', return_value='local'), \
                patch.object(sheets_client, '_sheet_info', return_value=info), \
                patch.object(sheets_client.requests, 'post') as resize, patch.object(sheets_client.requests, 'put'):
            sheets_client.update_values(monitor.GID, 'AB1', [[watchlist.ID_HEADER]])
        self.assertEqual(resize.call_args.kwargs['json']['requests'], [
            {'appendDimension': {'sheetId': int(monitor.GID), 'dimension': 'COLUMNS', 'length': 1}}])
