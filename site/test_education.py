import unittest

from education import education


class EducationTest(unittest.TestCase):
    def test_lower_bound_includes_every_later_year(self):
        for wording in ('от третьего курса', 'с 3-го курса', 'не ниже 3 курса', '3 курс и старше', '3+'):
            with self.subTest(wording=wording):
                self.assertEqual(education('Бакалавры ' + wording), ['b', 'b3', 'b4', 'b5', 'b6'])

    def test_range_is_not_a_lower_bound(self):
        for wording in ('3–4-го курса', 'с третьего по четвёртый курс', 'от 3 до 4 курса'):
            with self.subTest(wording=wording):
                self.assertEqual(education(f'Бакалавры {wording} и магистранты'), ['b', 'b3', 'b4', 'm'])
        self.assertEqual(education('Бакалавры 2-го или 4-го курса'), ['b', 'b2', 'b4'])
        self.assertEqual(education('Бакалавры третьего курса (в Англии — второго курса)'), ['b', 'b2', 'b3'])

    def test_explicit_exclusions(self):
        self.assertEqual(education('Бакалавры с 3 курса и магистры STEM. Аспиранты, студенты и выпускники KAUST не допускаются.'),
                         ['b', 'b3', 'b4', 'b5', 'b6', 'm'])
        self.assertEqual(education('Магистранты (не PhD), постдоки'), ['m'])
        self.assertEqual(education('Бакалавры, кроме первокурсников'), ['b', 'b2', 'b3', 'b4', 'b5', 'b6'])

    def test_completed_study_is_not_the_current_year(self):
        for wording in ('после минимум двух лет учёбы', 'после 2-го курса', 'к старту завершили четыре семестра'):
            with self.subTest(wording=wording):
                self.assertEqual(education(f'Бакалавры {wording}'), ['b', 'b3', 'b4', 'b5', 'b6'])
        self.assertEqual(education('Бакалавры и магистры. К лету минимум 6 семестров (3 года) очного обучения.'),
                         ['b', 'b4', 'b5', 'b6', 'm'])
        self.assertEqual(education('Бакалавры и магистранты. К старту нужен минимум год бакалавриата.'),
                         ['b', 'b2', 'b3', 'b4', 'b5', 'b6', 'm'])

    def test_exception_can_lower_minimum(self):
        self.assertEqual(education('Бакалавры: к началу закончены 2 курса. После первого курса могут рассмотреть при наличии опыта.'),
                         ['b', 'b2', 'b3', 'b4', 'b5', 'b6'])

    def test_completed_semesters_do_not_expand_explicit_range(self):
        self.assertEqual(education('Бакалавры 2–4 курса. К июню минимум 5 семестров.'), ['b', 'b3', 'b4'])

    def test_preference_does_not_exclude_junior_students(self):
        self.assertEqual(education('Остаются на бакалавриате и рассматривают дальнейшую учёбу в магистратуре или аспирантуре. '
                                   'Приоритет у тех, кто завершит не менее двух лет бакалавриата.'),
                         ['b', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6'])
        self.assertEqual(education('Бакалавры, предпочтительно на последних двух курсах, и магистры'),
                         ['b', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'm'])

    def test_degree_and_aspirations_are_not_admission(self):
        self.assertEqual(education('Магистранты с дипломом бакалавра и интересом к PhD'), ['m'])
        self.assertEqual(education('Бакалавры младших курсов с интересом к магистратуре или PhD'), ['b', 'b1', 'b2'])
        self.assertEqual(education('Студенты со всего мира, приоритет у стран, которых мало в магистратуре и аспирантуре NUS'), [])
        self.assertEqual(education('Выпускники бакалавриата и магистратуры, постдоки до 5 лет после PhD'), [])
        self.assertEqual(education('Уровень третьего курса по компьютерному зрению'), [])
        self.assertEqual(education('Уровень PhD, нужны вероятность и линейная алгебра'), [])
        self.assertEqual(education('Магистранты и выпускники, не начавшие PhD'), ['m'])
        self.assertEqual(education('Выпускники бакалавриата, не начавшие магистратуру'), [])
        self.assertEqual(education('Postgraduate: минимум бакалавр'), ['m', 'p'])

    def test_relative_year_is_not_a_specific_program_length(self):
        self.assertEqual(education('Предпоследний год бакалавриата или магистратуры STEM'), ['b', 'm'])
        self.assertEqual(education('Магистранты старших курсов и начинающие докторанты'), ['m', 'p'])
        self.assertEqual(education('Последние два курса бакалавриата'), ['b'])
