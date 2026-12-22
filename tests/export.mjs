// Offline tests. Run with node --test tests/export.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatHistory, formatTime } from '../extension/export.js';

test('display clocks use whole seconds and allow long videos', () => {
  for (const [value, expected] of [
    [0, '00:00'], [8.99, '00:08'], [60, '01:00'], [3599.9, '59:59'],
    [3600.5, '1:00:00'], [370861, '103:01:01'],
    [Infinity, '00:00'], [-1, '00:00'], [undefined, '00:00']
  ]) assert.equal(formatTime(value), expected);
});

test('bilingual SRT sorts and renumbers without changing input, overlaps or simultaneous cues', () => {
  const rows = Object.freeze([
    Object.freeze({ start: 2.4, end: 3.5, original: 'Second', translation: '第二' }),
    Object.freeze({ start: .001, end: 4.8, original: 'First', translation: '第一' }),
    Object.freeze({ start: 2.4, end: 3, original: 'Third', translation: '第三' })
  ]);
  assert.equal(formatHistory(rows, 'srt'), [
    '1', '00:00:00,001 --> 00:00:04,800', 'First', '第一', '',
    '2', '00:00:02,400 --> 00:00:03,500', 'Second', '第二', '',
    '3', '00:00:02,400 --> 00:00:03,000', 'Third', '第三', ''
  ].join('\n'));
});

test('translated SRT preserves untranslated dialogue, and TXT suppresses duplicate lines', () => {
  const rows = [
    { start: 0, end: 2, original: 'Come in.', translation: '请进。' },
    { start: 3, end: 8, original: 'Music', translation: '' },
    { start: 3602, end: 3603, original: 'OK', translation: ' OK ' }
  ];
  assert.equal(formatHistory(rows, 'translated'), [
    '1', '00:00:00,000 --> 00:00:02,000', '请进。', '',
    '2', '00:00:03,000 --> 00:00:08,000', 'Music', '',
    '3', '01:00:02,000 --> 01:00:03,000', 'OK', ''
  ].join('\n'));
  assert.equal(formatHistory(rows, 'txt'), '[00:00] Come in.\n请进。\n\n[00:03] Music\n\n[1:00:02] OK\n');
});

test('invalid starts and blank entries vanish, only missing or invalid ends get bounded defaults', () => {
  const rows = [
    null, { start: NaN, original: 'bad' }, { start: -1, original: 'bad' },
    { start: Infinity, original: 'bad' }, { start: 2.1, original: ' \t' },
    { start: 2, end: 1, original: 'A' }, { start: 2, end: Infinity, original: 'B' },
    { start: 2.55, original: 'C' }, { start: 9, end: 9, translation: 'D' }
  ];
  assert.equal(formatHistory(rows, 'srt'), [
    '1', '00:00:02,000 --> 00:00:02,550', 'A', '',
    '2', '00:00:02,000 --> 00:00:02,550', 'B', '',
    '3', '00:00:02,550 --> 00:00:04,550', 'C', '',
    '4', '00:00:09,000 --> 00:00:11,000', 'D', ''
  ].join('\n'));
});

test('rounding carries to the next hour and a short valid cue lasts at least 1 ms', () => {
  const rows = [{ start: 3599.9998, end: 3600.0002, original: 'Now' }];
  assert.equal(formatHistory(rows, 'srt'), '1\n01:00:00,000 --> 01:00:00,001\nNow\n');
});

test('blank lines and controls cannot create accidental SRT blocks, multiline text stays readable', () => {
  const rows = [{ start: 0, original: '\ufeffOne\r\n \r\nTwo\0\t3\u202e', translation: ' 一\u2028二 ' }];
  assert.equal(formatHistory(rows, 'srt'), '1\n00:00:00,000 --> 00:00:02,000\nOne\nTwo 3\n一\n二\n');
});

test('empty history and unsupported formats', () => {
  for (const format of ['txt', 'srt', 'translated']) assert.equal(formatHistory([], format), '');
  assert.throws(() => formatHistory([], 'ssa'), RangeError);
});
