/*!
 * 配当控除（総合課税）vs 申告分離課税・申告不要 自動判定シミュレーター
 * 令和6年（2024年分）以降の「所得税・住民税の課税方式一致」準拠
 * 給与年収からの簡易換算は令和8年（2026年）分の給与所得控除・基礎控除に対応
 * 金額はすべて円（1円未満切り捨て）
 */
(function () {
  'use strict';

  /* =========================================================
   * 税制計算ロジック（DOM非依存・Node からもテスト可能）
   * ======================================================= */

  var SEPARATE_RATE = 0.20315;     // 所得税15.315% + 住民税5%
  var CREDIT_BORDER = 10000000;    // 配当控除率が変わる課税総所得金額の境界
  var KOKUHO_RATE = 0.10;          // 国保料増加の簡易目安
  var INPUT_MAX_MAN = 10000;        // 直接入力の上限（万円）＝1億円

  /** 所得税の基本税額（速算表）。復興特別所得税は含まない。 */
  function calcBaseIncomeTax(taxableIncome) {
    var t = taxableIncome;
    if (!(t > 0)) return 0;
    if (t <= 1950000) return t * 0.05;
    if (t <= 3300000) return t * 0.10 - 97500;
    if (t <= 6950000) return t * 0.20 - 427500;
    if (t <= 9000000) return t * 0.23 - 636000;
    if (t <= 18000000) return t * 0.33 - 1536000;
    if (t <= 40000000) return t * 0.40 - 2796000;
    return t * 0.45 - 4796000;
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

  /** パターンA：申告不要 */
  function calcNoFiling(D) {
    var tax = Math.floor(D * SEPARATE_RATE);
    return { key: 'none', name: '申告不要', tax: tax, net: D - tax, rate: D > 0 ? tax / D * 100 : 0 };
  }

  /** パターンB：総合課税（配当控除あり・所得税／住民税とも総合課税） */
  function calcComprehensive(I, D) {
    var dLow = Math.max(0, Math.min(D, CREDIT_BORDER - I));
    var dHigh = D - dLow;
    var creditIncome = dLow * 0.10 + dHigh * 0.05;
    var creditResident = dLow * 0.028 + dHigh * 0.014;

    var taxBefore = Math.floor(calcBaseIncomeTax(I) * 1.021);
    var taxAfter = Math.floor(Math.max(0, calcBaseIncomeTax(I + D) - creditIncome) * 1.021);
    var diffIncomeTax = taxAfter - taxBefore;
    var diffResidentTax = Math.floor(D * 0.10 - creditResident);

    var tax = diffIncomeTax + diffResidentTax;
    return {
      key: 'comprehensive', name: '総合課税（配当控除）',
      tax: tax, net: D - tax, rate: D > 0 ? tax / D * 100 : 0,
      dLow: dLow, dHigh: dHigh,
      creditIncome: Math.floor(creditIncome), creditResident: Math.floor(creditResident),
      diffIncomeTax: diffIncomeTax, diffResidentTax: diffResidentTax
    };
  }

  /** パターンC：申告分離課税（譲渡損失と損益通算） */
  function calcSeparate(D, L) {
    var taxableDividend = Math.max(0, D - L);
    var tax = Math.floor(taxableDividend * SEPARATE_RATE);
    return {
      key: 'separate', name: '申告分離課税',
      tax: tax, net: D - tax, rate: D > 0 ? tax / D * 100 : 0,
      taxableDividend: taxableDividend,
      lossUsed: Math.min(D, L),
      lossCarry: Math.max(0, L - D),
      noMerit: L === 0
    };
  }

  /**
   * 3方式を計算して判定する。
   * @param {{I:number, D:number, L:number, kokuho:boolean}} p
   */
  function evaluate(p) {
    var I = Math.max(0, Math.floor(p.I));
    var D = Math.max(0, Math.floor(p.D));
    var L = Math.max(0, Math.floor(p.L));
    var a = calcNoFiling(D);
    var b = calcComprehensive(I, D);
    var c = calcSeparate(D, L);

    // 国保料増加目安（申告で合計所得金額に算入される配当 × 10%）
    a.kokuhoUp = 0;
    b.kokuhoUp = Math.floor(D * KOKUHO_RATE);
    c.kokuhoUp = Math.floor(c.taxableDividend * KOKUHO_RATE);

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
    renderBanner(r);
    renderAlerts(r, inp);
    renderMethods(r);
    renderChart(r);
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
        '本ツールでは申告に含めた配当の約10%を増加の目安としています（' + parts.join('、') + '）。申告不要を選択した配当は保険料の算定に含まれません。'));
    }

    if (inp.dependent) {
      out.push(alertBox('red', '扶養控除・配偶者控除の判定への影響',
        '確定申告（総合課税・申告分離課税）を行うと、配当所得が合計所得金額に加算され、控除の所得要件に影響する場合があります。' +
        '令和8年分以降の扶養控除・配偶者控除の所得要件は<b>合計所得金額62万円以下</b>（給与収入のみの場合は給与収入136万円以下）です。' +
        '申告不要を選択した配当は合計所得金額に含まれません。扶養者側の税額も変わる場合があるため、あわせてご確認ください。'));
    }

    if (r.I + r.D > CREDIT_BORDER && b.dHigh > 0) {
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
    } else {
      if (m.noMerit) {
        lines.push('譲渡損失の入力がないため、税額は申告不要と同額です。');
      } else {
        lines.push('損益通算 <b>' + yen(m.lossUsed) + '</b> → 課税対象配当 <b>' + yen(m.taxableDividend) + '</b>');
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
