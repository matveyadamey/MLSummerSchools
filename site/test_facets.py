import unittest

from facets import facets


def classify(**fields):
    row = dict(title="", topics="", draft="", dates_place="", format="", cost="", cost_details="")
    return facets(**(row | fields))


class LocationTests(unittest.TestCase):
    def test_multiple_cities_per_country(self):
        self.assertEqual(classify(dates_place="Бохум, Дортмунд или Дуйсбург-Эссен")["countries"], ["Германия"])
        self.assertEqual(
            classify(dates_place="Беркли или Лондон (плюс офис в Вашингтоне)")["countries"],
            ["США", "Великобритания"],
        )

    def test_canadian_london(self):
        self.assertEqual(classify(dates_place="Торонто или Лондон (Онтарио)")["countries"], ["Канада"])

    def test_location_line_not_visa_or_eligibility(self):
        result = classify(title="Из РФ — только СПбГУ", dates_place="4–6 месяцев",
                          draft="Где: Окинава, Япония\nВиза: гражданам России нужна виза.")
        self.assertEqual(result["countries"], ["Япония"])
        remote = classify(dates_place="январь 2027, онлайн", draft="Виза: гражданам РФ не нужна")
        self.assertEqual(remote["countries"], [])
        self.assertEqual(remote["mode"], "Онлайн")

    def test_explicit_mode_and_missing_format(self):
        for source, expected in [
            ("Очно, на английском", "Очно"), ("оба", "Гибрид"), ("очно или онлайн", "Гибрид"),
            ("Гибридный: офис и работа из дома", "Гибрид"), ("удалённо", "Онлайн"), ("", ""),
        ]:
            with self.subTest(source=source):
                self.assertEqual(classify(format=source, dates_place="Санта-Клара, США")["mode"], expected)


class ProgramTests(unittest.TestCase):
    def test_international_is_not_intern(self):
        result = classify(title="International AI & Robotics Summer School", topics="ИИ и робототехника")
        self.assertEqual(result["kind"], "Школа")
        self.assertIn("Робототехника", result["subjects"])

    def test_research_categories(self):
        for title in ["International Research Internship", "ML Intern", "Summer Research Fellowship"]:
            with self.subTest(title=title):
                self.assertEqual(classify(title=title, draft="NUS School of Computing")["kind"], "Стажировка")
        self.assertEqual(classify(draft="Исследования\n\nОписание\n\n#мир #стажировка")["kind"], "Стажировка")

    def test_both_tracks(self):
        result = classify(title="Summer Program", topics="ML, стажировка, другое",
                          dates_place="стажировка 8 июня – 5 августа; школа 5–9 июля, Япония")
        self.assertEqual(result["kind"], "Школа и стажировка")
        self.assertEqual(result["subjects"], ["ML"])

    def test_canonical_topics_not_application_keywords(self):
        result = classify(topics="LLM, большие языковые модели, обучение с подкреплением, NLP",
                          draft="Лабораторный проект\nНужно подать CV и письмо.")
        self.assertCountEqual(result["subjects"], ["LLM", "NLP", "RL"])
        self.assertCountEqual(classify(topics="CV, DL, deep learning")["subjects"], ["CV", "DL"])
        safety = classify(topics="AI safety, trustworthy ML, стажировка")
        self.assertIn("AI Safety", safety["subjects"])


class FundingTests(unittest.TestCase):
    def test_salary_and_free_are_not_tuition(self):
        for cost, expected in [
            ("Обучение бесплатно", "Бесплатно"), ("Зарплата", "Оплачиваемая стажировка"),
            ("Оплачиваемая стажировка", "Оплачиваемая стажировка"), ("Платно", "Платно"),
            ("Полное финансирование участия", "Полное финансирование"), ("есть поддержка", "Поддержка"),
        ]:
            with self.subTest(cost=cost):
                self.assertEqual(classify(cost=cost)["funding"], [expected])

    def test_price_from_summary_not_incidental_costs(self):
        self.assertEqual(classify(cost="платно", cost_details="Заявка бесплатна. Обучение 300 EUR.")["funding"], ["Платно"])
        self.assertEqual(classify(cost="есть стипендия", cost_details="Подача бесплатна, жильё платное.")["funding"], ["Стипендия"])

    def test_negated_and_unconfirmed_offers(self):
        for details in [
            "Финансовой поддержки нет.", "Грантов на дорогу и жильё нет.",
            "Стипендии ISS на бакалаврские курсы не предоставляются.",
            "Сбор за заявку, стипендии и компенсации не объявлены.",
            "Приём заявок на финансовую помощь закрыт.", "Участие в конкурсе Scholarship пока не подтверждено.",
            "Ни зарплаты, ни стипендии не предусмотрено.", "Неоплачиваемая стажировка.",
        ]:
            with self.subTest(details=details):
                self.assertEqual(classify(cost_details=details)["funding"], [])

    def test_additional_aid_is_independent_of_price(self):
        result = classify(cost="платно", cost_details="Есть конкурсные стипендии на взнос, без дороги. Компенсации нет.")
        self.assertCountEqual(result["funding"], ["Платно", "Стипендия"])
        result = classify(cost="бесплатно", cost_details="Стипендий нет, но возможна компенсация проезда.")
        self.assertCountEqual(result["funding"], ["Бесплатно", "Поддержка"])
        result = classify(cost_details="Сбор за заявку не объявлен. Грант может полностью покрыть взнос.")
        self.assertEqual(result["funding"], ["Поддержка"])
