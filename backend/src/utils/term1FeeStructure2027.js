const YEAR = 2027;
const TERM = 'Term 1';

const DEFAULT_FEE_SCHEDULE = {
  year: YEAR,
  term: TERM,
  groups: {
    playgroup: {
      classLabel: 'Playgroup',
      tuition: 3000,
      meals: 2500,
      transport: 3750,
      reamPaper: 200,
      activityFee: 350,
      assessmentBook: 0,
    },
    pp1: {
      classLabel: 'PP1',
      tuition: 3200,
      meals: 2500,
      transport: 3750,
      reamPaper: 200,
      activityFee: 350,
      assessmentBook: 0,
    },
    pp2: {
      classLabel: 'PP2',
      tuition: 3200,
      meals: 2500,
      transport: 3750,
      reamPaper: 200,
      activityFee: 350,
      assessmentBook: 0,
    },
    grade1To3: {
      classLabel: 'Grades 1–3',
      tuition: 4100,
      meals: 2500,
      transport: 3750,
      reamPaper: 200,
      activityFee: 350,
      assessmentBook: 0,
    },
    grade4To6: {
      classLabel: 'Grades 4–6',
      tuition: 4300,
      meals: 2500,
      transport: 3750,
      reamPaper: 200,
      activityFee: 350,
      assessmentBook: 0,
    },
    jss: {
      classLabel: 'JSS (Grades 7–9)',
      tuition: 6500,
      meals: 2500,
      transport: 3750,
      reamPaper: 400,
      activityFee: 500,
      assessmentBook: 300,
    },
  },
  dailyRates: {
    meals: 50,
    transport: 63,
  },
};

const paymentMethods = [
  { provider: 'Fortune', paybill: '852648', account: '70643#child’s name and class' },
  { provider: 'KCB', paybill: '522522', account: '6351744#child’s name and class (without spaces)' },
  { provider: 'Equity', paybill: '676554', account: 'Child’s name and class' },
];

function getPaymentMethods() {
  return paymentMethods.map((method) => ({ ...method }));
}

const FEE_COMPONENTS = ['tuition', 'meals', 'transport', 'reamPaper', 'activityFee', 'assessmentBook'];
const DAILY_RATE_KEYS = ['meals', 'transport'];
const FEE_GROUP_KEYS = Object.keys(DEFAULT_FEE_SCHEDULE.groups);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeFeeSchedule(schedule) {
  if (!isRecord(schedule) || !isRecord(schedule.groups) || !isRecord(schedule.dailyRates)) {
    throw new TypeError('Fee schedule must include groups and daily rates.');
  }
  if (Object.keys(schedule.groups).length !== FEE_GROUP_KEYS.length
      || FEE_GROUP_KEYS.some((key) => !isRecord(schedule.groups[key]))) {
    throw new TypeError('Fee schedule must include every configured class group.');
  }

  const groups = {};
  for (const key of FEE_GROUP_KEYS) {
    const source = schedule.groups[key];
    const defaults = DEFAULT_FEE_SCHEDULE.groups[key];
    groups[key] = { classLabel: defaults.classLabel };
    for (const component of FEE_COMPONENTS) {
      const amount = source[component];
      if (!Number.isSafeInteger(amount) || amount < 0) {
        throw new TypeError(`Fee amount "${component}" for ${defaults.classLabel} must be a non-negative whole number.`);
      }
      groups[key][component] = amount;
    }
  }

  const dailyRates = {};
  for (const key of DAILY_RATE_KEYS) {
    const amount = schedule.dailyRates[key];
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new TypeError(`Daily ${key} rate must be a non-negative whole number.`);
    }
    dailyRates[key] = amount;
  }

  return { year: YEAR, term: TERM, groups, dailyRates };
}

function parseFeeSchedule(value) {
  if (value === undefined || value === null || value === '') {
    return normalizeFeeSchedule(DEFAULT_FEE_SCHEDULE);
  }
  return normalizeFeeSchedule(typeof value === 'string' ? JSON.parse(value) : value);
}

function resolveFeeGroupKey(classLevel) {
  const normalized = String(classLevel || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  if (/^(play\s*group|pg)\b/.test(normalized)) return 'playgroup';
  if (/^pp\s*1\b/.test(normalized)) return 'pp1';
  if (/^pp\s*2\b/.test(normalized)) return 'pp2';
  if (/\b(j\s*s\s*s|junior secondary)\b/.test(normalized)) return 'jss';

  const gradeMatch = normalized.match(/\b(?:grade|class)?\s*([1-9])\b/);
  if (!gradeMatch) return null;

  const grade = Number(gradeMatch[1]);
  if (grade <= 3) return 'grade1To3';
  if (grade <= 6) return 'grade4To6';
  return 'jss';
}

function getFeeBreakdown(classLevel, schedule = DEFAULT_FEE_SCHEDULE) {
  const groupKey = resolveFeeGroupKey(classLevel);
  if (!groupKey) return null;

  const activeSchedule = normalizeFeeSchedule(schedule);
  const group = activeSchedule.groups[groupKey];

  const items = [
    { label: 'Tuition fee', amount: group.tuition },
    { label: 'Meals', amount: group.meals },
    { label: 'Transport', amount: group.transport },
    { label: 'REAM paper', amount: group.reamPaper },
    { label: 'Activity fee', amount: group.activityFee },
    ...(group.assessmentBook
      ? [{ label: 'Assessment book', amount: group.assessmentBook }]
      : []),
  ];

  return {
    year: YEAR,
    term: TERM,
    classLabel: group.classLabel,
    items,
    total: items.reduce((total, item) => total + item.amount, 0),
    dailyRates: { ...activeSchedule.dailyRates },
    paymentMethods: paymentMethods.map((method) => ({ ...method })),
  };
}

module.exports = {
  DEFAULT_FEE_SCHEDULE,
  getFeeBreakdown,
  getPaymentMethods,
  normalizeFeeSchedule,
  parseFeeSchedule,
};
