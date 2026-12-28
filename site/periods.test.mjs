import assert from 'node:assert/strict';
import test from 'node:test';
import { fitsDates, programPeriods } from '../docs/periods.mjs';

const summer = (text, kind = '') => fitsDates(programPeriods(text), '2027-07-01', '2027-08-31', kind);

test('July and August include both boundaries, not partial overlaps', () => {
  assert.ok(summer('С 1 июля по 31 августа 2027'));
  assert.ok(summer('19-30 июля 2027, Хильдесхайм'));
  assert.ok(summer('26 июля — 6 августа 2027, отъезд 7 августа'));
  assert.ok(summer('31 августа 2027'));
  assert.ok(!summer('28 июня – 9 июля 2027'));
  assert.ok(!summer('30 августа – 3 сентября 2027'));
  assert.ok(!summer('11–16 июля 2026'));
});

test('independent sessions match the selected type and can share a month or year', () => {
  const combined = 'Стажировка 8 июня – 5 августа, школа 5–9 июля 2027';
  assert.ok(summer(combined, 'Школа'));
  assert.ok(!summer(combined, 'Стажировка'));
  const sessions = programPeriods('3–4 и 10–11 июня 2027 онлайн; 10–12 августа Biomedical AI');
  assert.ok(fitsDates(sessions, '2027-06-03', '2027-06-04'));
  assert.ok(fitsDates(sessions, '2027-08-10', '2027-08-12'));
  assert.ok(!fitsDates(sessions, '2027-06-05', '2027-06-09'));
});

test('month precision requires the whole window, not just lectures', () => {
  assert.ok(summer('Июль–август 2027'));
  assert.ok(!summer('8 недель в июле – сентябре 2027, обязательное присутствие с 26 июля по 27 августа'));
  assert.ok(!fitsDates(programPeriods('Февраль 2028'), '', '2028-02-28'));
});

test('one-sided ranges and New Year use calendar dates', () => {
  const periods = programPeriods('29 декабря – 3 января 2028');
  assert.ok(fitsDates(periods, '2027-12-29', ''));
  assert.ok(!fitsDates(periods, '2028-01-01', ''));
  assert.ok(fitsDates(periods, '', '2028-01-03'));
  assert.ok(!fitsDates(periods, '', '2027-12-31'));
});

test('no guessed dates from vague, missing or invalid schedules', () => {
  for (const text of ['', 'Лето 2027', '5–9 июля', '31–32 июля 2027', 'С 28 июня 2027, 4 недели']) {
    assert.ok(!summer(text), text);
  }
});
