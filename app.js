/*!
 * 配当控除（総合課税）vs 申告分離課税・申告不要 自動判定シミュレーター
 * 令和5年分所得（令和6年度住民税）以降（令和4年度税制改正）の「所得税・住民税の課税方式一致」準拠
 * 令和8年分の基礎控除の段階制（申告による合計所得金額の増加で基礎控除が減る影響）に対応
 * 給与年収からの簡易換算は令和8年（2026年）分の給与所得控除・基礎控除に対応
 * 金額はすべて円（1円未満切り捨て）
 */
(function () {
  'use strict';

  /* =========================================================
   * 税制計算ロジック（DOM非依存・Node からもテスト可能）
   * ======================================================= */

  var CREDIT_BORDER = 10000000;    // 配当控除率が変わる課税総所得金額の境界
  var KOKUHO_RATE = 0.10;          // 国保料増加の簡易目安
  var INPUT_MAX_MAN = 10000;        // 直接入力の上限（万円）＝1億円

  /** 所得税の基本税額（速算表）。復興特別所得税は含まない。 */
  function calcBaseIncomeTax(taxableIncome) {
    var t = taxableIncome;
    if (!(t > 0)) return 0;
    // 浮動小数の誤差を避けるため整数演算（t×税率%÷100）で計算する
    if (t <= 1950000) return t * 5 / 100;
    if (t <= 3300000) return t * 10 / 100 - 97500;
    if (t <= 6950000) return t * 20 / 100 - 427500;
    if (t <= 9000000) return t * 23 / 100 - 636000;
    if (t <= 18000000) return t * 33 / 100 - 1536000;
    if (t <= 40000000) return t * 40 / 100 - 2796000;
    return t * 45 / 100 - 4796000;
  }

  /** 給与所得控除（令和8年分・簡易式）。220万円以下は最低保障額74万円（収入額が上限）。 */
  function calcSalaryDeduction(salary) {
    if (!(salary > 0)) return 0;
    if (salary <= 2200000) return Math.min(salary, 740000);
    if (salary <= 3600000) return salary * 0.30 + 80000;
    if (salary <= 6600000) return salary * 0.20 + 440000;
    if (salary <= 8500000) return salary * 0.10 + 1100000;
    return 1950000;
  }

  /** 所得税の基礎控除（令和8年分・合計所得金額に応じた段階制） */
  function calcBasicDeduction(totalIncome) {
    var t = totalIncome;
    if (t <= 4890000) return 1040000;
    if (t <= 6550000) return 670000;
    if (t <= 23500000) return 620000;
    if (t <= 24000000) return 480000;
    if (t <= 24500000) return 320000;
    if (t <= 25000000) return 160000;
    return 0;
  }

  /** 給与年収 → 課税所得の簡易換算（令和8年分） */
  function salaryToTaxableIncome(salary) {
    salary = Math.max(0, salary);
    var salaryDeduction = Math.floor(calcSalaryDeduction(salary));
    var totalIncome = Math.max(0, salary - salaryDeduction);   // 合計所得金額（目安）
    var basic = calcBasicDeduction(totalIncome);
    var social = Math.floor(Math.min(salary * 0.15, 1800000));
    var taxable = Math.floor(Math.max(0, totalIncome - social - basic));
    return { salaryDeduction: salaryDeduction, totalIncome: totalIncome, basic: basic, social: social, taxable: taxable };
  }

  /** 20.315%の源泉（分離）税額。誤差対策で整数演算。 */
  function separateTax(amount) { return Math.floor(amount * 20315 / 100000 + 1e-6); }

  /** パターンA：申告不要 */
  function calcNoFiling(D) {
    var tax = separateTax(D);
    return { key: 'none', name: '申告不要', tax: tax, net: D - tax, rate: D > 0 ? tax / D * 100 : 0 };
  }

  /** 復興特別所得税（2.1%）を加算して1円未満切り捨て（誤差対策で整数演算） */
  function withReconstruction(baseTax) {
    return Math.floor(Math.max(0, baseTax) * 1021 / 1000 + 1e-6);
  }

  /** 1,000円未満切り捨て（課税総所得金額） */
  function floor1000(n) { return Math.floor(Math.max(0, n) / 1000) * 1000; }

  /** 所得税額（復興特別所得税2.1%込み・1円未満切り捨て） */
  function incomeTaxWithReconstruction(taxable) {
    return withReconstruction(calcBaseIncomeTax(taxable));
  }

  /**
   * 申告により合計所得金額が増えたときの所得税の基礎控除の減少額（令和8年分の段階制）。
   * ctx が null（課税所得の直接入力モード）の場合は合計所得金額が不明なため 0 とする。
   */
  function calcDeductionLoss(ctx, addedIncome) {
    if (!ctx) return { totalIncomeAfter: null, basicDeductionAfter: null, deductionLoss: 0 };
    var totalIncomeAfter = ctx.baseTotalIncome + Math.max(0, addedIncome);
    var basicDeductionAfter = calcBasicDeduction(totalIncomeAfter);
    return {
      totalIncomeAfter: totalIncomeAfter,
      basicDeductionAfter: basicDeductionAfter,
      deductionLoss: Math.max(0, ctx.baseBasicDeduction - basicDeductionAfter)
    };
  }

  /**
   * パターンB：総合課税（配当控除あり・所得税／住民税とも総合課税）
   * 住民税の基礎控除（43万円）は段階制改正の対象外のため、住民税は配当×10%−配当控除で計算する。
   */
  function calcComprehensive(I, D, ctx) {
    var dc = calcDeductionLoss(ctx, D);
    var deductionLoss = dc.deductionLoss;
    var taxableBefore = floor1000(I);
    var taxableAfter = floor1000(I + D + deductionLoss);

    // 課税総所得金額のうち配当以外の部分（基礎控除の減少分を含む）を除いた残りで配当控除率を判定
    var dLow = Math.max(0, Math.min(D, CREDIT_BORDER - (I + deductionLoss)));
    var dHigh = D - dLow;
    var creditIncome = (dLow * 100 + dHigh * 50) / 1000;       // 所得税10%・5%
    var creditResident = (dLow * 28 + dHigh * 14) / 1000;      // 住民税2.8%・1.4%

    var taxBefore = incomeTaxWithReconstruction(taxableBefore);
    var taxAfter = withReconstruction(calcBaseIncomeTax(taxableAfter) - creditIncome);
    var diffIncomeTax = taxAfter - taxBefore;
    var diffResidentTax = Math.floor((D * 100 - (dLow * 28 + dHigh * 14)) / 1000 + 1e-6);

    var tax = diffIncomeTax + diffResidentTax;
    return {
      key: 'comprehensive', name: '総合課税（配当控除）',
      tax: tax, net: D - tax, rate: D > 0 ? tax / D * 100 : 0,
      dLow: dLow, dHigh: dHigh,
      creditIncome: Math.floor(creditIncome), creditResident: Math.floor(creditResident),
      diffIncomeTax: diffIncomeTax, diffResidentTax: diffResidentTax,
      taxableBefore: taxableBefore, taxableAfter: taxableAfter,
      totalIncomeAfter: dc.totalIncomeAfter, basicDeductionAfter: dc.basicDeductionAfter,
      deductionLoss: deductionLoss
    };
  }

  /**
   * パターンC：申告分離課税（当年の譲渡損失と損益通算）
   * 通算後の配当が合計所得金額に加算され基礎控除が減る場合、給与等にかかる所得税の増分も加算する。
   */
  function calcSeparate(I, D, L, ctx) {
    var netDividend = Math.max(0, D - L);
    var dc = calcDeductionLoss(ctx, netDividend);
    var deductionLoss = dc.deductionLoss;
    var dividendTax = separateTax(netDividend);
    var incomeTaxIncrease = incomeTaxWithReconstruction(floor1000(I + deductionLoss)) -
      incomeTaxWithReconstruction(floor1000(I));
    var tax = dividendTax + incomeTaxIncrease;
    return {
      key: 'separate', name: '申告分離課税',
      tax: tax, net: D - tax, rate: D > 0 ? tax / D * 100 : 0,
      netDividend: netDividend,
      taxableDividend: netDividend,
      dividendTax: dividendTax,
      incomeTaxIncrease: incomeTaxIncrease,
      lossUsed: Math.min(D, L),
      lossCarry: Math.max(0, L - D),
      noMerit: L === 0 && incomeTaxIncrease === 0,
      totalIncomeAfter: dc.totalIncomeAfter, basicDeductionAfter: dc.basicDeductionAfter,
      deductionLoss: deductionLoss
    };
  }

  /**
   * 3方式を計算して判定する。
   * @param {{I:number, D:number, L:number, kokuho:boolean,
   *          baseTotalIncome?:number, baseBasicDeduction?:number}} p
   *   baseTotalIncome / baseBasicDeduction は「給与年収から自動換算」モードでのみ渡す
   *   （配当を含まない元の合計所得金額と、それに対する基礎控除）。
   */
  function evaluate(p) {
    var I = Math.max(0, Math.floor(p.I));
    var D = Math.max(0, Math.floor(p.D));
    var L = Math.max(0, Math.floor(p.L));
    var ctx = null;
    if (typeof p.baseTotalIncome === 'number' && isFinite(p.baseTotalIncome)) {
      var bti = Math.max(0, Math.floor(p.baseTotalIncome));
      ctx = {
        baseTotalIncome: bti,
        baseBasicDeduction: typeof p.baseBasicDeduction === 'number' && isFinite(p.baseBasicDeduction)
          ? p.baseBasicDeduction : calcBasicDeduction(bti)
      };
    }
    var a = calcNoFiling(D);
    var b = calcComprehensive(I, D, ctx);
    var c = calcSeparate(I, D, L, ctx);

    // 国保料増加目安（申告で合計所得金額に算入される配当 × 10%）
    a.kokuhoUp = 0;
    b.kokuhoUp = Math.floor(D * KOKUHO_RATE);
    c.kokuhoUp = Math.floor(c.netDividend * KOKUHO_RATE);

    // 同額なら手間の少ない順（申告不要 → 申告分離 → 総合課税）を優先
    var order = [a, c, b];
    order.forEach(function (m) {
      m.saving = a.tax - m.tax;                                   // 申告不要との税額差（＋なら税額減）
      m.cost = m.tax + (p.kokuho ? m.kokuhoUp : 0);               // 国保考慮後の実質負担
    });
    order.forEach(function (m) { m.realSaving = a.cost - m.cost; });  // 国保考慮後の差額

    var bestTax = pickMin(order, 'tax');
    var bestReal = pickMin(order, 'cost');
    var recommended = p.kokuho ? bestReal : bestTax;

    return {
      I: I, D: D, L: L, kokuho: !!p.kokuho,
      considersBasicDeduction: !!ctx,
      methods: { none: a, comprehensive: b, separate: c },
      list: [a, b, c],
      bestTax: bestTax,
      bestReal: bestReal,
      recommended: recommended,
      // 税額は申告した方が少ないが、国保料の増加目安を含めると申告不要の負担が最も少ないケース
      kokuhoReversal: !!p.kokuho && bestTax.key !== 'none' && bestReal.key === 'none'
    };
  }

  function pickMin(list, prop) {
    var best = list[0];
    for (var i = 1; i < list.length; i++) {
      if (list[i][prop] < best[prop]) best = list[i];
    }
    return best;
  }

  var TaxLogic = {
    calcBaseIncomeTax: calcBaseIncomeTax,
    calcSalaryDeduction: calcSalaryDeduction,
    calcDeductionLoss: calcDeductionLoss,
    calcBasicDeduction: calcBasicDeduction,
    salaryToTaxableIncome: salaryToTaxableIncome,
    calcNoFiling: calcNoFiling,
    calcComprehensive: calcComprehensive,
    calcSeparate: calcSeparate,
    evaluate: evaluate
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = TaxLogic;
  if (typeof window !== 'undefined') window.TaxLogic = TaxLogic;
  if (typeof document === 'undefined') return;

  /* =========================================================
   * UI
   * ======================================================= */

  var MAN = 10000;
  var $ = function (id) { return document.getElementById(id); };
  var yen = function (n) { return Math.round(n).toLocaleString('ja-JP') + '円'; };
  /** 申告不要との税額差の表示。減少は▲、増加は＋。 */
  var diffYen = function (d) {
    if (d < 0) return '▲' + yen(-d);
    if (d > 0) return '＋' + yen(d);
    return '±0円';
  };
  var diffClass = function (d) { return d < 0 ? 'pos' : d > 0 ? 'neg' : 'zero'; };
  var man = function (n) { return (n / MAN).toLocaleString('ja-JP') + '万円'; };
  var pct = function (n) { return n.toFixed(3).replace(/\.?0+$/, '') + '%'; };

  var state = { mode: 'taxable' };
  var chart = null;

  /**
   * スライダーと数値入力の同期。万円単位で扱う。
   * スライダーは狭い範囲（操作性重視）、数値入力は最大1億円まで受け付ける。
   * スライダー範囲外の値はつまみを端に留め、計算には入力値をそのまま使う。
   */
  function bindPair(rangeId, numId) {
    var range = $(rangeId);
    var num = $(numId);
    var rMin = parseFloat(range.min), rMax = parseFloat(range.max);

    function syncRange() {
      var v = clampMan(num);
      range.value = String(Math.min(rMax, Math.max(rMin, v)));
      paint();
    }
    function paint() {
      var v = parseFloat(range.value);
      range.style.setProperty('--pct', ((v - rMin) / (rMax - rMin) * 100) + '%');
    }
    range.addEventListener('input', function () {
      num.value = range.value;
      paint();
      update();
    });
    num.addEventListener('input', function () {
      syncRange();
      update();
    });
    num.addEventListener('blur', function () {
      num.value = String(clampMan(num));
      syncRange();
      update();
    });
    syncRange();
  }

  /** 数値入力（万円）を入力欄の範囲内に収めて返す（上限は1億円） */
  function clampMan(input) {
    var v = parseFloat(input.value);
    var min = parseFloat(input.min);
    var max = parseFloat(input.max);
    if (isNaN(min)) min = 0;
    if (isNaN(max)) max = INPUT_MAX_MAN;
    if (!isFinite(v)) v = min;
    return Math.min(max, Math.max(min, v));
  }
  function manToYen(v) { return Math.floor(Math.round(v * MAN * 100) / 100); }

  function readInputs() {
    var I;
    var conv = null;
    if (state.mode === 'salary') {
      conv = salaryToTaxableIncome(manToYen(clampMan($('salary-num'))));
      I = conv.taxable;
    } else {
      I = manToYen(clampMan($('taxable-num')));
    }
    return {
      I: I,
      conv: conv,
      // 給与年収換算モードのみ：配当を含まない元の合計所得金額と基礎控除（基礎控除の段階変動の判定用）
      baseTotalIncome: conv ? conv.totalIncome : undefined,
      baseBasicDeduction: conv ? conv.basic : undefined,
      D: manToYen(clampMan($('div-num'))),
      L: manToYen(clampMan($('loss-num'))),
      kokuho: document.querySelector('input[name="insurance"]:checked').value === 'kokuho',
      dependent: $('dependent').checked
    };
  }

  function update() {
    var inp = readInputs();

    if (inp.conv) {
      $('cv-salary-ded').textContent = yen(inp.conv.salaryDeduction);
      $('cv-total').textContent = yen(inp.conv.totalIncome);
      $('cv-social').textContent = yen(inp.conv.social);
      $('cv-basic').textContent = yen(inp.conv.basic);
      $('cv-taxable').textContent = yen(inp.conv.taxable);
    }

    var r = evaluate(inp);
    renderPrintSummary(inp);
    renderBanner(r);
    renderAlerts(r, inp);
    renderMethods(r);
    renderChart(r);
  }

  /* ---------- 印刷用：入力条件サマリー・試算日時 ---------- */
  var manLabel = function (v) { return Number(v).toLocaleString('ja-JP', { maximumFractionDigits: 4 }) + '万円'; };

  function renderPrintSummary(inp) {
    var tbody = document.querySelector('#print-conditions tbody');
    if (!tbody) return;
    var rows = [];
    if (state.mode === 'salary') {
      rows.push(['入力モード', '給与年収から自動換算（令和8年分の給与所得控除・基礎控除）']);
      rows.push(['給与年収', manLabel(clampMan($('salary-num')))]);
      rows.push(['換算後の課税所得（目安）', yen(inp.conv.taxable) + '（合計所得金額 ' + yen(inp.conv.totalIncome) +
        '・基礎控除 ' + yen(inp.conv.basic) + '・社会保険料 ' + yen(inp.conv.social) + '）']);
    } else {
      rows.push(['入力モード', '課税所得を直接入力（基礎控除の段階変動は考慮しない）']);
      rows.push(['課税所得（配当を含まない）', manLabel(clampMan($('taxable-num')))]);
    }
    rows.push(['年間配当金（税引前）', manLabel(clampMan($('div-num')))]);
    rows.push(['加入している健康保険', inp.kokuho ? '国民健康保険（自営業・無職・年金等）' : '社会保険（会社員・公務員）']);
    rows.push(['当年の株式譲渡損失', manLabel(clampMan($('loss-num')))]);
    rows.push(['扶養に入っている', inp.dependent ? 'はい' : 'いいえ']);
    tbody.innerHTML = rows.map(function (r) { return '<tr><th scope="row">' + r[0] + '</th><td>' + r[1] + '</td></tr>'; }).join('');
  }

  function stampPrintDate() {
    var el = $('print-date');
    if (!el) return;
    var d = new Date();
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    el.textContent = d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  /** 印刷時はグラフをA4の印字幅に合わせて描き直し、終了後に画面サイズへ戻す */
  var PRINT_CHART_W = 660, PRINT_CHART_H = 190;
  function onPrintStart() {
    stampPrintDate();
    if (chart) chart.resize(PRINT_CHART_W, PRINT_CHART_H);
  }
  function onPrintEnd() {
    if (chart) chart.resize();
  }

  /* ---------- 試算結果バナー ---------- */
  function renderBanner(r) {
    var el = $('banner');
    var bt = r.bestTax;
    var html;
    var mod;

    if (r.kokuhoReversal) {
      mod = 'warn';
      html =
        '<p class="banner-kicker">試算結果（国民健康保険料の増加目安を含めた比較）</p>' +
        '<h3 class="banner-title">国保料の増加目安を含めると「申告不要」の負担が最も少ない試算です</h3>' +
        '<p class="banner-body">税額のみで比較すると「' + bt.name + '」が最も少なく、申告不要との税額差は <strong class="plus">' + diffYen(-bt.saving) + '</strong>（還付目安）です。' +
        '一方、申告した配当が合計所得金額に加算されることで翌年度の国民健康保険料が約 <strong class="warn">' + yen(bt.kokuhoUp) + '</strong> 増加する目安となり、' +
        '税額と保険料を合わせた申告不要との差は <strong class="warn">' + diffYen(-bt.realSaving) + '</strong> です。</p>';
    } else if (r.recommended.key === 'none') {
      mod = 'neutral';
      html =
        '<p class="banner-kicker">試算結果</p>' +
        '<h3 class="banner-title">「申告不要」（確定申告をしない）の税負担が最も少ない試算です</h3>' +
        '<p class="banner-body">総合課税・申告分離課税で申告した場合の税額は、申告不要（源泉徴収20.315%で課税完結）の税額を下回りません。</p>';
    } else {
      var rec = r.recommended;
      mod = 'good';
      html =
        '<p class="banner-kicker">試算結果</p>' +
        '<h3 class="banner-title">「' + rec.name + '」の税負担が最も少ない試算です</h3>' +
        '<p class="banner-body">申告不要との税額差：<strong class="plus">' + diffYen(-rec.saving) + '</strong>（還付目安）</p>';
      if (r.kokuho && rec.kokuhoUp > 0) {
        html += '<p class="banner-note">国民健康保険料の増加目安（約' + yen(rec.kokuhoUp) + '）を含めた申告不要との差：<strong>' +
          diffYen(-rec.realSaving) + '</strong></p>';
      }
      if (r.kokuho && r.bestTax.key !== rec.key) {
        html += '<p class="banner-note">※税額のみでは「' + r.bestTax.name + '」が最小です。ここでは国民健康保険料の増加目安を含めた負担額で比較しています。</p>';
      }
    }
    el.className = 'banner banner--' + mod;
    el.innerHTML = html;
  }

  /* ---------- 確定申告を行う際の確認事項 ---------- */
  function renderAlerts(r, inp) {
    var out = [];
    var b = r.methods.comprehensive;
    var c = r.methods.separate;

    if (r.kokuho) {
      var parts = ['総合課税で約<b>' + yen(b.kokuhoUp) + '</b>'];
      if (c.kokuhoUp > 0) parts.push('申告分離課税で約<b>' + yen(c.kokuhoUp) + '</b>');
      else parts.push('申告分離課税は損益通算後の配当が0円のため増加なし');
      out.push(alertBox('amber', '国民健康保険料への影響',
        '総合課税・申告分離課税で申告した配当は合計所得金額に加算されるため、翌年度の保険料が増加する場合があります。' +
        '本ツールでは申告に含めた配当の約10%を増加の目安としています（' + parts.join('、') + '）。申告不要を選択した配当は保険料の算定に含まれません。' +
        '<br><small>※すでに賦課限度額（上限）に達している場合は保険料が増えないことがあります。また、軽減判定の基準を超える場合は10%以上の増加となる場合があります。</small>'));
    }

    if (inp.dependent) {
      out.push(alertBox('red', '扶養控除・配偶者控除の判定への影響',
        '確定申告（総合課税・申告分離課税）を行うと、配当所得が合計所得金額に加算され、控除の所得要件に影響する場合があります。' +
        '令和8年分以降の扶養控除・配偶者控除の所得要件は<b>合計所得金額62万円以下</b>（給与収入のみの場合は給与収入136万円以下）です。' +
        '申告不要を選択した配当は合計所得金額に含まれません。扶養者側の税額も変わる場合があるため、あわせてご確認ください。' +
        '<br><small>※配偶者控除の対象を外れても、所得に応じて配偶者特別控除が適用される場合があります。</small>'));
    }

    // 基礎控除の段階変動（令和8年分）：申告で合計所得金額が区分を超える場合
    var dl = [];
    if (b.deductionLoss > 0) dl.push({ name: '総合課税', loss: b.deductionLoss });
    if (c.deductionLoss > 0) dl.push({ name: '申告分離課税', loss: c.deductionLoss });
    if (dl.length) {
      var same = dl.length === 2 && dl[0].loss === dl[1].loss;
      var body = same
        ? '総合課税・申告分離課税のいずれで申告しても、配当を申告することで合計所得金額が区分を超え、所得税の基礎控除が<b>' + man(dl[0].loss) + '減少</b>するため、税額に反映しています。'
        : dl.map(function (x) {
            return x.name + 'で申告すると、配当を申告することで合計所得金額が区分を超え、所得税の基礎控除が<b>' + man(x.loss) + '減少</b>するため、税額に反映しています。';
          }).join('<br>');
      body += '<br><small>※令和8年分の所得税の基礎控除は合計所得金額489万円・655万円・2,350万円などを境に段階的に変わります。住民税の基礎控除はこの段階制の対象外です。</small>';
      out.push(alertBox('info', '所得税の基礎控除の減少', body));
    }

    if (b.dHigh > 0) {
      out.push(alertBox('info', '配当控除率が半分になる部分があります',
        '課税総所得金額（所得＋配当）が1,000万円を超える部分（' + yen(b.dHigh) + '）は、配当控除が所得税5%・住民税1.4%になります。'));
    }

    $('alerts').innerHTML = out.join('');
  }

  function alertBox(kind, title, body) {
    return '<div class="alert alert--' + kind + '" role="note"><span class="alert-title">' + title + '</span>' + body + '</div>';
  }

  /* ---------- 3方式カード ---------- */
  function renderMethods(r) {
    var html = r.list.map(function (m) {
      var isRec = r.recommended.key === m.key;
      var badges = '';
      if (isRec) badges += '<span class="badge badge--best">' + (r.kokuho ? '負担最小（国保料含む）' : '税負担最小') + '</span>';
      if (r.kokuho && !isRec && r.bestTax.key === m.key) {
        badges += '<span class="badge badge--sub">税額最小</span>';
      }

      var d = -m.saving;
      var rows =
        row('税額', yen(m.tax)) +
        row('手取り配当金', yen(m.net), 'net') +
        row('実質税率', pct(m.rate)) +
        row('申告不要との税額差', '<span class="' + diffClass(d) + '">' + diffYen(d) + '</span>');

      return '<article class="method' + (isRec ? ' is-best' : '') + '">' +
        '<div class="method-head"><span class="method-name">' + m.name + '</span>' + badges + '</div>' +
        '<dl>' + rows + '</dl>' + detail(m, r) + '</article>';
    }).join('');
    $('method-grid').innerHTML = html;
  }

  function row(label, value, cls) {
    return '<div class="method-row' + (cls ? ' ' + cls : '') + '"><dt>' + label + '</dt><dd>' + value + '</dd></div>';
  }

  function detail(m, r) {
    var lines = [];
    if (m.key === 'none') {
      lines.push('源泉徴収（所得税15.315%＋住民税5%）で課税完結。確定申告は不要です。');
    } else if (m.key === 'comprehensive') {
      lines.push('所得税の増分 <b>' + diffYen(m.diffIncomeTax) + '</b>（配当控除 ' + yen(m.creditIncome) + '）');
      lines.push('住民税の増分 <b>' + diffYen(m.diffResidentTax) + '</b>（配当控除 ' + yen(m.creditResident) + '）');
      if (m.deductionLoss > 0) lines.push('所得税の増分には基礎控除の減少（' + man(m.deductionLoss) + '）の影響を含みます');
    } else {
      if (m.noMerit) {
        lines.push('譲渡損失の入力がないため、税額は申告不要と同額です。');
      } else {
        if (m.lossUsed > 0) lines.push('損益通算 <b>' + yen(m.lossUsed) + '</b> → 課税対象配当 <b>' + yen(m.netDividend) + '</b>');
        lines.push('配当にかかる税額（20.315%） <b>' + yen(m.dividendTax) + '</b>');
        if (m.incomeTaxIncrease > 0) {
          lines.push('基礎控除の減少（' + man(m.deductionLoss) + '）による給与等の所得税の増分 <b>' + diffYen(m.incomeTaxIncrease) + '</b>');
        }
        if (m.lossCarry > 0) lines.push('通算しきれない損失 ' + yen(m.lossCarry) + ' は確定申告により翌年以降3年間繰越可能');
      }
    }
    if (r.kokuho && m.kokuhoUp > 0) {
      lines.push('<span class="amber">国保料増加目安 約' + yen(m.kokuhoUp) + '（保険料を含めた申告不要との差 ' + diffYen(-m.realSaving) + '）</span>');
    }
    return '<p class="method-detail">' + lines.join('<br>') + '</p>';
  }

  /* ---------- グラフ ---------- */
  function renderChart(r) {
    if (typeof Chart === 'undefined') return;
    var labels = r.list.map(function (m) { return m.key === 'comprehensive' ? '総合課税' : m.name; });
    var net = r.list.map(function (m) { return m.net; });
    var tax = r.list.map(function (m) { return m.tax; });
    var kokuho = r.list.map(function (m) { return r.kokuho ? m.kokuhoUp : 0; });

    if (!chart) {
      chart = new Chart($('chart'), {
        type: 'bar',
        data: {
          labels: labels,
          datasets: [
            { label: '手取り配当金', data: net, backgroundColor: '#10b981', borderRadius: 4, stack: 's' },
            { label: '税額', data: tax, backgroundColor: '#1e3a8a', borderRadius: 4, stack: 's' },
            { label: '国保料増加目安', data: kokuho, backgroundColor: '#f59e0b', borderRadius: 4, stack: 'k' }
          ]
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          animation: { duration: 250 },
          scales: {
            x: {
              stacked: true,
              beginAtZero: true,
              ticks: { callback: function (v) { return (v / MAN).toLocaleString('ja-JP') + '万'; }, color: '#64748b', maxRotation: 0, autoSkip: true },
              grid: { color: '#f1f5f9' }
            },
            y: { stacked: true, ticks: { color: '#0f172a', font: { weight: '600' } }, grid: { display: false } }
          },
          plugins: {
            legend: {
              position: 'bottom',
              labels: {
                boxWidth: 12, boxHeight: 12, color: '#334155',
                filter: function (item, data) {
                  return item.datasetIndex !== 2 || data.datasets[2].data.some(function (v) { return v > 0; });
                }
              }
            },
            tooltip: {
              callbacks: {
                label: function (ctx) { return ctx.dataset.label + '：' + yen(ctx.parsed.x); }
              }
            }
          }
        }
      });
    } else {
      chart.data.labels = labels;
      chart.data.datasets[0].data = net;
      chart.data.datasets[1].data = tax;
      chart.data.datasets[2].data = kokuho;
      chart.update();
    }
  }

  /* ---------- 初期化 ---------- */
  function init() {
    bindPair('taxable-range', 'taxable-num');
    bindPair('salary-range', 'salary-num');
    bindPair('div-range', 'div-num');

    var loss = $('loss-num');
    loss.addEventListener('input', update);
    loss.addEventListener('blur', function () { loss.value = String(clampMan(loss)); update(); });

    document.querySelectorAll('input[name="insurance"]').forEach(function (el) {
      el.addEventListener('change', update);
    });
    $('dependent').addEventListener('change', update);

    $('print-btn').addEventListener('click', function () {
      stampPrintDate();
      window.print();
    });
    window.addEventListener('beforeprint', onPrintStart);
    window.addEventListener('afterprint', onPrintEnd);
    if (window.matchMedia) {
      var mq = window.matchMedia('print');
      var onMq = function (e) { if (e.matches) onPrintStart(); else onPrintEnd(); };
      if (mq.addEventListener) mq.addEventListener('change', onMq);
      else if (mq.addListener) mq.addListener(onMq);
    }
    stampPrintDate();

    document.querySelectorAll('.tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        state.mode = tab.dataset.mode;
        document.querySelectorAll('.tab').forEach(function (t) {
          var on = t === tab;
          t.classList.toggle('is-active', on);
          t.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        document.querySelectorAll('.tab-panel').forEach(function (p) {
          p.hidden = p.dataset.panel !== state.mode;
        });
        update();
      });
    });

    update();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
