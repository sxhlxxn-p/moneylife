const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const context = vm.createContext({mlFormatAmount: value => value.toLocaleString('ko-KR')});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../Client/src/dashboard-screen.js'), 'utf8'), context);

test('금액을 조·억·만 단위로 읽되 남은 원까지 보존한다', () => {
  for (const [value, expected] of [
    [0, '0원'], [1, '1원'], [9999, '9,999원'],
    [10000, '1만 원'], [10001, '1만 1원'],
    [10000000, '1,000만 원'], [100000000, '1억 원'],
    [134021014, '1억 3,402만 1,014원'],
    [1000100010001, '1조 1억 1만 1원'],
    [-134021014, '−1억 3,402만 1,014원'], [-0.1, '0원'],
  ]) assert.equal(context.mlFormatKoreanWon(value), expected, String(value));
  assert.equal(context.mlFormatKoreanWon(NaN), '—');
});
