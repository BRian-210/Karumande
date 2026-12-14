const test = require('node:test');
const assert = require('node:assert/strict');
const { csvValue } = require('./csv');

test('csvValue protects spreadsheet formula-like values', () => {
  for (const value of ['=1+1', '+1+1', '-1+1', '@SUM(A1:A2)', '\t=1+1']) {
    assert.equal(csvValue(value), `'${value}`);
  }
});

test('csvValue preserves ordinary values and escapes CSV delimiters', () => {
  assert.equal(csvValue('Grade 3'), 'Grade 3');
  assert.equal(csvValue('Learner, "One"'), '"Learner, ""One"""');
  assert.equal(csvValue('first\nsecond'), '"first\nsecond"');
  assert.equal(csvValue(null), '');
});
