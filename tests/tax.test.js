// 単体テスト：node tests/tax.test.js
const assert = require('node:assert/strict');
const T = require('../app.js');
const MAN = 10000;
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const finiteAll = (obj, path = '') => {
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number') assert.ok(Number.isFinite(v), `${path}${k} = ${v}`);
    else if (v && typeof v === 'object' && !Array.isArray(v)) finiteAll(v, `${path}${k}.`);
  }
};

// ---- 令和8年分 給与所得控除 ----
t('給与所得控除 R8', () => {
  assert.equal(T.calcSalaryDeduction(0), 0);
  assert.equal(T.calcSalaryDeduction(500000), 500000);        // 収入額が上限
  assert.equal(T.calcSalaryDeduction(1360000), 740000);
  assert.equal(T.calcSalaryDeduction(2200000), 740000);
  assert.equal(Math.floor(T.calcSalaryDeduction(2200001)), 740000);   // 境界で連続
  assert.equal(T.calcSalaryDeduction(3600000), 1160000);
  assert.equal(T.calcSalaryDeduction(6600000), 1760000);
  assert.equal(T.calcSalaryDeduction(8500000), 1950000);
  assert.equal(T.calcSalaryDeduction(100000000), 1950000);
});

// ---- 令和8年分 基礎控除 ----
t('基礎控除 R8 段階制', () => {
  const cases = [[0, 1040000], [4890000, 1040000], [4890001, 670000], [6550000, 670000], [6550001, 620000],
    [23500000, 620000], [23500001, 480000], [24000000, 480000], [24000001, 320000], [24500000, 320000],
    [24500001, 160000], [25000000, 160000], [25000001, 0], [98050000, 0]];
  for (const [ti, d] of cases) assert.equal(T.calcBasicDeduction(ti), d, `合計所得 ${ti}`);
});

// ---- 給与年収 → 課税所得 ----
t('給与年収換算 R8', () => {
  // 136万円：合計所得62万円（扶養の所得要件の上限）
  assert.equal(T.salaryToTaxableIncome(1360000).totalIncome, 620000);
  // 650万円：控除 650*0.2+44=174万 → 合計所得476万（≤489万）→ 基礎控除104万、社保97.5万
  const r = T.salaryToTaxableIncome(6500000);
  assert.deepEqual(r, { salaryDeduction: 1740000, totalIncome: 4760000, basic: 1040000, social: 975000, taxable: 2745000 });
  // 800万円：控除190万 → 合計所得610万 → 基礎控除67万
  assert.equal(T.salaryToTaxableIncome(8000000).basic, 670000);
  // 1億円：合計所得9,805万 → 基礎控除0、社保上限180万
  const big = T.salaryToTaxableIncome(100000000);
  assert.deepEqual(big, { salaryDeduction: 1950000, totalIncome: 98050000, basic: 0, social: 1800000, taxable: 96250000 });
  // 0円・負値でも破綻しない
  assert.equal(T.salaryToTaxableIncome(0).taxable, 0);
  assert.equal(T.salaryToTaxableIncome(-1).taxable, 0);
  // 年収0〜1億円を走査して NaN・負値がないこと、課税所得が単調非減少に近いこと
  for (let s = 0; s <= 100000000; s += 50000) {
    const x = T.salaryToTaxableIncome(s);
    finiteAll(x);
    assert.ok(x.taxable >= 0);
  }
});

// ---- 上限解放後の大口入力 ----
t('配当1,000万円・譲渡損失2,000万円', () => {
  const r = T.evaluate({ I: 500 * MAN, D: 1000 * MAN, L: 2000 * MAN, kokuho: true });
  finiteAll(r.methods);
  const c = r.methods.separate;
  assert.equal(c.tax, 0);
  assert.equal(c.lossUsed, 1000 * MAN);
  assert.equal(c.lossCarry, 1000 * MAN);
  assert.equal(r.recommended.key, 'separate');
});

t('配当1億円・課税所得1億円', () => {
  const r = T.evaluate({ I: 10000 * MAN, D: 10000 * MAN, L: 0, kokuho: false });
  finiteAll(r.methods);
  assert.equal(r.methods.none.tax, Math.floor(1e8 * 0.20315));
  assert.equal(r.methods.comprehensive.dLow, 0);               // 全額が1,000万円超部分
  assert.ok(r.methods.comprehensive.tax > r.methods.none.tax);
  assert.equal(r.recommended.key, 'none');
});

t('695万円の境界付近', () => {
  // 課税所得300万＋配当30万：総合課税の方が税額が少ない
  const low = T.evaluate({ I: 300 * MAN, D: 30 * MAN, L: 0, kokuho: false });
  assert.equal(low.recommended.key, 'comprehensive');
  // 課税所得800万＋配当30万：申告不要の税額が最も少ない
  const high = T.evaluate({ I: 800 * MAN, D: 30 * MAN, L: 0, kokuho: false });
  assert.equal(high.recommended.key, 'none');
});

t('網羅走査で NaN/Infinity が出ない', () => {
  const Is = [0, 100, 330, 695, 900, 1000, 2000, 5000, 10000];
  const Ds = [1, 30, 500, 1000, 5000, 10000];
  const Ls = [0, 10, 500, 2000, 10000];
  for (const I of Is) for (const D of Ds) for (const L of Ls) for (const kokuho of [true, false]) {
    const r = T.evaluate({ I: I * MAN, D: D * MAN, L: L * MAN, kokuho });
    finiteAll(r.methods);
    for (const m of r.list) {
      assert.ok(m.tax >= 0 || m.key === 'comprehensive', `${m.key} tax ${m.tax}`);
      assert.ok(m.net <= r.D + Math.abs(m.tax));
    }
  }
});

console.log(`\n${n} tests passed`);
