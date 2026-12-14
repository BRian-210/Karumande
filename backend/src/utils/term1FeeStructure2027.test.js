const assert = require('node:assert/strict');
const test = require('node:test');

const {
  DEFAULT_FEE_SCHEDULE,
  getFeeBreakdown,
  normalizeFeeSchedule,
  parseFeeSchedule,
} = require('./term1FeeStructure2027');

test('returns the fee components and total for each fee group', () => {
  const cases = [
    ['Playgroup', 9800],
    ['PP1', 10000],
    ['PP2', 10000],
    ['Grade 1', 10900],
    ['Grade 2', 10900],
    ['Grade 3', 10900],
    ['Grade 4', 11100],
    ['Grade 6', 11100],
    ['Grade 7', 13950],
    ['Grade 9', 13950],
  ];

  for (const [classLevel, expectedTotal] of cases) {
    assert.equal(getFeeBreakdown(classLevel).total, expectedTotal, classLevel);
  }
});

test('keeps the Grades 1–3 fee amount shared when the published schedule changes', () => {
  const schedule = structuredClone(DEFAULT_FEE_SCHEDULE);
  schedule.groups.grade1To3.tuition = 4500;

  const totals = ['Grade 1', 'Grade 2', 'Grade 3']
    .map((classLevel) => getFeeBreakdown(classLevel, schedule).total);

  assert.deepEqual(totals, [11300, 11300, 11300]);
});

test('shares each configured group amount across its 2027 grade levels', () => {
  const schedule = structuredClone(DEFAULT_FEE_SCHEDULE);
  schedule.groups.grade1To3.tuition = 4500;
  schedule.groups.grade4To6.tuition = 4700;
  schedule.groups.jss.tuition = 7000;

  const totals = [
    ['Grade 1', 11300], ['Grade 2', 11300], ['Grade 3', 11300],
    ['Grade 4', 11500], ['Grade 5', 11500], ['Grade 6', 11500],
    ['Grade 7', 14450], ['Grade 8', 14450], ['Grade 9', 14450],
  ];

  for (const [classLevel, expectedTotal] of totals) {
    assert.equal(getFeeBreakdown(classLevel, schedule).total, expectedTotal, classLevel);
  }
});

test('recognizes junior secondary aliases and rejects unknown classes', () => {
  assert.equal(getFeeBreakdown('Play Group').total, 9800);
  assert.equal(getFeeBreakdown('J.S.S.').total, 13950);
  assert.equal(getFeeBreakdown('Junior Secondary').total, 13950);
  assert.equal(getFeeBreakdown('Grade 10'), null);
});

test('includes the published JSS itemization and payment details', () => {
  const breakdown = getFeeBreakdown('Grade 7');

  assert.deepEqual(breakdown.items, [
    { label: 'Tuition fee', amount: 6500 },
    { label: 'Meals', amount: 2500 },
    { label: 'Transport', amount: 3750 },
    { label: 'REAM paper', amount: 400 },
    { label: 'Activity fee', amount: 500 },
    { label: 'Assessment book', amount: 300 },
  ]);
  assert.deepEqual(breakdown.paymentMethods.map(({ provider, paybill }) => [provider, paybill]), [
    ['Fortune', '852648'],
    ['KCB', '522522'],
    ['Equity', '676554'],
  ]);
});

test('uses edited schedule amounts and daily rates for fee breakdowns', () => {
  const editedSchedule = structuredClone(DEFAULT_FEE_SCHEDULE);
  editedSchedule.groups.playgroup.tuition = 4500;
  editedSchedule.groups.playgroup.transport = 4000;
  editedSchedule.dailyRates.meals = 60;

  const breakdown = getFeeBreakdown('Playgroup', editedSchedule);

  assert.equal(breakdown.total, 11550);
  assert.equal(breakdown.items.find((item) => item.label === 'Tuition fee').amount, 4500);
  assert.equal(breakdown.items.find((item) => item.label === 'Transport').amount, 4000);
  assert.deepEqual(breakdown.dailyRates, { meals: 60, transport: 63 });
  assert.deepEqual(parseFeeSchedule(JSON.stringify(editedSchedule)), normalizeFeeSchedule(editedSchedule));
});

test('rejects invalid published fee schedule amounts', () => {
  const invalidSchedule = structuredClone(DEFAULT_FEE_SCHEDULE);
  invalidSchedule.groups.pp1.meals = -1;

  assert.throws(() => normalizeFeeSchedule(invalidSchedule), /non-negative whole number/);
});
