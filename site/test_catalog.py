import unittest
from datetime import date

from build_data import FIELDS, build
from description import describe


class CatalogTest(unittest.TestCase):
    def programs(self, audience, status='Отклонена', access='', topics='ML'):
        row = dict.fromkeys(FIELDS.values(), '')
        row.update({'Название школы': 'Summer School', 'Ссылка на официальную страницу': 'https://school.example/',
                    'Кого берут': audience, 'Статус': status, 'Доступность для студентов РФ': access,
                    'Дедлайн подачи': '2027-01-08', 'Ссылка на пост': '', 'Заметки модератора': 'не публиковать', 'Тематика': topics,
                    'Черновик поста': 'Summer School\nЛекции и семинары.\nЗаявка от: private-contact'})
        return build([row], [], date(2026, 12, 24))

    def test_graduate_rejection_is_not_a_site_ban(self):
        for audience, levels in [('Магистранты', ['m']), ('Аспиранты', ['p']), ('магистры и аспиранты', ['m', 'p'])]:
            with self.subTest(audience=audience):
                program, = self.programs(audience)
                self.assertEqual(program['levels'], levels)
                self.assertTrue(program['unconfirmed'])
                self.assertNotIn('private-contact', str(program))
                self.assertNotIn('не публиковать', str(program))
        self.assertNotIn('unconfirmed', self.programs('Магистранты', 'Только сайт', 'Доступна')[0])

    def test_other_rejections_and_restrictions_stay_hidden(self):
        for status in ('Дубль', 'Скрыта', ''):
            self.assertFalse(self.programs('Магистранты', status, 'Доступна'))
        self.assertFalse(self.programs('Магистранты', access='Недоступна'))
        self.assertFalse(self.programs('Бакалавры и аспиранты', access='Доступна'))
        self.assertFalse(self.programs('Школьники'))
        self.assertFalse(self.programs('Аспиранты', topics='химия'))

    def test_computer_vision_is_not_an_application_checklist(self):
        p, = self.programs('Магистранты старших курсов и аспиранты')
        p['draft'] = 'Robotics\\nЛекции о роботах. Ниже указан дедлайн первой волны.\\nМагистранты и аспиранты в CV/robotics.'
        p['application'] = 'Регистрация через Humanitix.'
        d = describe(p)
        self.assertIn('Humanitix', d['application'])
        self.assertIn('старших курсов', d['eligibility'])
        self.assertNotIn('Ниже', d['intro'])
        self.assertIn('первой волны', d['timing'])

    def test_short_summary_does_not_hide_eligible_masters(self):
        p, = self.programs('Аспиранты, постдоки и мотивированные магистры')
        p['draft'] = 'School\\nПять дней лекций.\\nАспиранты и постдоки.'
        self.assertIn('мотивированные магистры', describe(p)['eligibility'])

    def test_single_description_preserves_edits_but_not_stale_countdowns(self):
        p, = self.programs('Бакалавры и магистранты', 'Опубликована', 'Доступна')
        p['draft'] = 'School\nПроект.\nСрок: 8 января 2027, 03:00 МСК\nЦена: 100 EUR\nВиза: нужна\nПро визу: https://visa.example/'
        p['post'] = ('School\nОбновлённый проект.\nНужны CV и постер.\n\u23f0 Приём ещё 16 дней, до 7 января 2027\n'
                     '\U0001f4b0 Стоимость\n100 EUR (≈9 000 ₽)\n#лето\nЗнаете школу, которой здесь нет? Предложка: https://forms.example/')
        d = describe(p)
        self.assertEqual(d['timing'], '03:00 МСК')
        self.assertEqual(d['intro'], 'Обновлённый проект.')
        self.assertEqual(d['application'], 'Нужны CV и постер.')
        self.assertEqual(d['price'], '100 EUR (≈9 000 ₽)')
        self.assertEqual(d['visa_url'], 'https://visa.example/')
        self.assertNotRegex(str(d), '16 дней|7 января|Предложка')
