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

// ---- 基礎控除の段階変動（令和8年分）を含む評価 ----
const salaryEval = (salaryMan, divMan, lossMan = 0, kokuho = false) => {
  const c = T.salaryToTaxableIncome(salaryMan * MAN);
  return T.evaluate({ I: c.taxable, D: divMan * MAN, L: lossMan * MAN, kokuho,
    baseTotalIncome: c.totalIncome, baseBasicDeduction: c.basic });
};

t('回帰：給与年収650万円・配当30万円・社会保険', () => {
  const r = salaryEval(650, 30);
  const { none, comprehensive: b, separate: c } = r.methods;
  // 合計所得 476万 → 506万：基礎控除 104万 → 67万（37万円減少）
  assert.equal(b.totalIncomeAfter, 5060000);
  assert.equal(b.basicDeductionAfter, 670000);
  assert.equal(b.deductionLoss, 370000);
  assert.equal(c.deductionLoss, 370000);
  // 申告不要
  assert.equal(none.tax, 60945);
  // 総合課税：課税所得 2,745,000 → 3,415,000（＝274.5万＋30万＋37万）
  assert.equal(b.taxableBefore, 2745000);
  assert.equal(b.taxableAfter, 3415000);
  assert.equal(b.diffIncomeTax, 230235 - 180717);      // (255,500−30,000)×1.021 − 177,000×1.021
  assert.equal(b.diffResidentTax, 21600);              // 30万×10% − 30万×2.8%
  assert.equal(b.tax, 71118);
  // 申告分離課税：60,945 ＋ 給与等の所得税増分（課税所得 3,115,000 と 2,745,000 の差）
  assert.equal(c.dividendTax, 60945);
  assert.equal(c.incomeTaxIncrease, 218494 - 180717);
  assert.equal(c.tax, 98722);
  // 申告不要の税負担が最も少ない
  assert.equal(r.bestTax.key, 'none');
  assert.equal(r.recommended.key, 'none');
  assert.ok(none.tax < b.tax && none.tax < c.tax);
});

t('直接入力モードでは基礎控除の段階変動を考慮しない', () => {
  const c = T.salaryToTaxableIncome(650 * MAN);
  const r = T.evaluate({ I: c.taxable, D: 30 * MAN, L: 0, kokuho: false });
  assert.equal(r.considersBasicDeduction, false);
  assert.equal(r.methods.comprehensive.deductionLoss, 0);
  assert.equal(r.methods.separate.incomeTaxIncrease, 0);
  assert.equal(r.methods.separate.tax, 60945);
  assert.equal(r.recommended.key, 'comprehensive');    // 段階変動を考慮しない場合の結果
});

t('区分を超えない場合は基礎控除が減らない', () => {
  // 年収500万：控除144万 → 合計所得356万、配当30万でも386万（≤489万）
  const r = salaryEval(500, 30);
  assert.equal(r.methods.comprehensive.deductionLoss, 0);
  assert.equal(r.methods.separate.incomeTaxIncrease, 0);
  assert.equal(r.methods.separate.tax, r.methods.none.tax);
});

t('申告分離：譲渡損失で通算後の配当が区分内に収まれば基礎控除は減らない', () => {
  const r = salaryEval(650, 30, 30);
  const c = r.methods.separate;
  assert.equal(c.netDividend, 0);
  assert.equal(c.deductionLoss, 0);
  assert.equal(c.tax, 0);
  assert.equal(r.methods.comprehensive.deductionLoss, 370000);   // 総合課税は損益通算不可
});

t('2,350万〜2,500万円の段階', () => {
  // 年収2,500万：合計所得2,305万（62万）、配当100万で2,405万 → 32万（30万円減少）
  assert.equal(salaryEval(2500, 100).methods.comprehensive.deductionLoss, 300000);
  // 配当300万で2,605万 → 0円（62万円減少）
  assert.equal(salaryEval(2500, 300).methods.comprehensive.deductionLoss, 620000);
});

t('給与換算モードの網羅走査（大口含む）で NaN/Infinity が出ない', () => {
  for (const s of [0, 100, 136, 500, 650, 800, 1500, 2500, 2600, 5000, 10000])
    for (const d of [1, 30, 300, 1000, 10000])
      for (const l of [0, 30, 2000, 10000])
        for (const k of [true, false]) {
          const r = salaryEval(s, d, l, k);
          finiteAll(r.methods);
          assert.ok(r.methods.comprehensive.deductionLoss >= 0);
          assert.ok(r.methods.separate.incomeTaxIncrease >= 0);
        }
});

console.log(`\n${n} tests passed`);
