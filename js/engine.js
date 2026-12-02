/* engine.js — 胜率引擎
 *
 * 统一入口 Engine.createTask(players, board)：内部完成模式选择与调度策略，
 * UI 只需按 runSlice 分片驱动、按 result() 的形状渲染：
 *   - 任一玩家手牌缺失 → 蒙特卡洛（时间预算/标准误提前停止）
 *   - 全已知且较轻 → 直接精确枚举（含翻牌前，结果精确）
 *   - 全已知且较重（翻牌前等）→ 先跑 100ms 蒙特卡洛预览（result 带
 *     provisional 标记），完成后无缝切换到精确枚举
 *
 * 任务对象接口（供主线程分块驱动，未来可平移到 Worker）：
 *   task.runSlice(deadlineTs) → true 已完成 / false 未完成（状态保留，可续跑）
 *   task.progress()           → 0..1 粗略进度（仅 result() 为 null 时有意义）
 *   task.result()             → 运行中返回部分结果（蒙特卡洛/预览），
 *                               完成后返回最终结果；未开始返回 null
 */
(function (global) {
  "use strict";

  var ev = global.Evaluator.evaluate7;

  /* 精确枚举的评估次数保险丝：实测最坏约 440 万次（4-5 人翻牌前），
   * 超过该预算降级为蒙特卡洛。 */
  var EXACT_BUDGET = 6000000;
  /* 精确枚举评估次数超过该值时，先跑蒙特卡洛预览再切换精确值 */
  var PREVIEW_EVALS = 500000;

  /* ---------- 内部工具 ---------- */

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function nCk(n, k) {
    if (k < 0 || k > n) return 0;
    if (k > n - k) k = n - k;
    var r = 1;
    for (var i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
    return r;
  }

  /* 就地推进到下一个组合（字典序）。返回最低变化位的下标，已到末尾返回 -1。 */
  function nextCombination(idx, n) {
    var k = idx.length, i = k - 1;
    while (i >= 0 && idx[i] === n - k + i) i--;
    if (i < 0) return -1;
    var v = ++idx[i];
    for (var j = i + 1; j < k; j++) idx[j] = v + (j - i);
    return i;
  }

  /* 校验并展开输入：
   * holes: Int32Array(2P) 玩家手牌（-1 = 未知）
   * b:     Int32Array(5) 公牌（-1 = 未知；board 不足 5 张的部分视为未知）
   * deadCards: 可选，死牌（不参与计算的玩家已亮出的牌）——标记为已知，从牌堆移除
   * holeUnknown/boardUnknown: 待填槽位下标；avail: 未见过的牌 */
  function prepare(players, board, deadCards) {
    global.Cards.validateInputs(players, board, deadCards);
    var P = players.length;
    var holes = new Int32Array(2 * P);
    var b = new Int32Array(5);
    var known = new Array(52);
    var holeUnknown = [], boardUnknown = [];
    for (var p = 0; p < P; p++) {
      for (var s = 0; s < 2; s++) {
        var c = players[p][s];
        if (c === null || c === undefined) {
          holes[2 * p + s] = -1;
          holeUnknown.push(2 * p + s);
        } else {
          holes[2 * p + s] = c;
          known[c] = true;
        }
      }
    }
    for (var i = 0; i < 5; i++) {
      var bc = board[i];
      if (bc === null || bc === undefined) {
        b[i] = -1;
        boardUnknown.push(i);
      } else {
        b[i] = bc;
        known[bc] = true;
      }
    }
    if (deadCards) {
      for (var d = 0; d < deadCards.length; d++) known[deadCards[d]] = true;
    }
    var avail = [];
    for (var c2 = 0; c2 < 52; c2++) if (!known[c2]) avail.push(c2);
    return { P: P, holes: holes, b: b, holeUnknown: holeUnknown, boardUnknown: boardUnknown, avail: avail };
  }

  function optsDead(opts) {
    return opts && opts.deadCards ? opts.deadCards : undefined;
  }

  /* 1/w 查表：w ∈ 1..10，免去每局面一次除法 */
  var INV = new Float64Array(11);
  (function () { for (var w = 1; w <= 10; w++) INV[w] = 1 / w; })();

  /* 单局结算：更新累计量（exact 与 MC 共用逻辑） */
  function tally(scores, P, eq, eq2, win, tie) {
    var best = -1, w = 0;
    for (var i = 0; i < P; i++) {
      var s = scores[i];
      if (s > best) { best = s; w = 1; }
      else if (s === best) w++;
    }
    var share = INV[w];
    for (i = 0; i < P; i++) {
      if (scores[i] === best) {
        eq[i] += share;
        if (eq2) eq2[i] += share * share;
        if (w === 1) win[i]++; else tie[i]++;
      }
    }
  }

  /* ---------- 模式选择 ---------- */

  function classify(players, board, opts) {
    var p = prepare(players, board, optsDead(opts));
    var unknownHoles = p.holeUnknown.length;
    var exactBoards = nCk(p.avail.length, p.boardUnknown.length);
    var exactEvals = exactBoards * p.P;
    var mode = unknownHoles === 0 && exactEvals <= EXACT_BUDGET ? "exact" : "mc";
    return {
      mode: mode,
      unknownHoles: unknownHoles,
      exactBoards: exactBoards,
      exactEvals: exactEvals,
    };
  }

  /* ---------- 精确枚举任务 ---------- */

  function createExactTask(players, board, opts) {
    var p = prepare(players, board, optsDead(opts));
    if (p.holeUnknown.length !== 0) throw new Error("精确枚举要求所有玩家手牌已知");
    var P = p.P, holes = p.holes, b = p.b;
    var avail = p.avail, slots = p.boardUnknown;
    var n = avail.length, k = slots.length;
    var total = nCk(n, k);
    var eq = new Float64Array(P), win = new Float64Array(P), tie = new Float64Array(P);
    var scores = new Int32Array(P);
    var done = 0;
    var idx = new Int32Array(k);
    for (var i = 0; i < k; i++) idx[i] = i;

    function evalBoard(b0, b1, b2, b3, b4) {
      for (var q = 0; q < P; q++) {
        scores[q] = ev(holes[2 * q], holes[2 * q + 1], b0, b1, b2, b3, b4);
      }
      tally(scores, P, eq, null, win, tie);
    }

    /* 里程计式枚举：状态即 idx，天然可暂停恢复。
     * 不变量：进入外层循环时 b[slots[0..k-2]] 与 idx[0..k-2] 同步；
     * 最末轮（变化最快的位）走快路径——每步仅 1 次牌槽写入 + 1 次评估，
     * 耗尽后进位重置并重写高位变化的槽位。 */
    function runSlice(deadlineTs) {
      if (k === 0) {
        if (done === 0) { evalBoard(b[0], b[1], b[2], b[3], b[4]); done = 1; }
        return true;
      }
      if (done === 0) {
        for (var j0 = 0; j0 < k - 1; j0++) b[slots[j0]] = avail[idx[j0]];
      }
      var last = slots[k - 1];
      for (;;) {
        while (idx[k - 1] < n) {
          b[last] = avail[idx[k - 1]];
          evalBoard(b[0], b[1], b[2], b[3], b[4]);
          done++;
          idx[k - 1]++;
          if ((done & 2047) === 0 && performance.now() >= deadlineTs) return false;
        }
        // 最末轮耗尽 → 高位进位；全部组合完成则返回 true
        var i = k - 2;
        while (i >= 0 && idx[i] === n - k + i) i--;
        if (i < 0) return true;
        idx[i]++;
        var v = idx[i];
        for (var j = i + 1; j < k; j++) idx[j] = v + (j - i);
        for (j = i; j < k - 1; j++) b[slots[j]] = avail[idx[j]]; // 重写变化的高位槽
      }
    }

    return {
      runSlice: runSlice,
      progress: function () { return total === 0 ? 1 : done / total; },
      result: function () {
        if (done !== total) return null;
        var out = [];
        for (var q = 0; q < P; q++) {
          out.push({ equity: eq[q] / total, win: win[q] / total, tie: tie[q] / total });
        }
        return { mode: "exact", totalBoards: total, players: out };
      },
    };
  }

  /* ---------- 蒙特卡洛任务 ---------- */

  function mcIntOpt(opts, name, def) {
    var v = opts[name] != null ? opts[name] : def;
    if (typeof v !== "number" || !isFinite(v) || v < 1 || v !== Math.floor(v)) {
      throw new Error(name + " 必须是不小于 1 的整数");
    }
    return v;
  }

  /* seed 显式校验：null/undefined 表示自动随机，固定值必须是 uint32 整数 */
  function mcSeedOpt(seed) {
    if (seed == null) return null;
    if (typeof seed !== "number" || !isFinite(seed) || seed < 0 ||
        seed > 0xFFFFFFFF || seed !== Math.floor(seed)) {
      throw new Error("seed 必须是 0..4294967295 的整数");
    }
    return seed;
  }

  /* 校验并规范化 MC 选项；非法值直接抛错（中文信息，与 Cards.validateInputs 一致） */
  function normalizeMcOptions(opts) {
    opts = opts || {};
    var o = {
      seed: mcSeedOpt(opts.seed),
      minIters: mcIntOpt(opts, "minIters", 10000),
      maxIters: mcIntOpt(opts, "maxIters", 400000),
    };
    if (o.minIters > o.maxIters) {
      throw new Error("minIters 不能大于 maxIters");
    }
    var budget = opts.budgetMs != null ? opts.budgetMs : 650;
    if (typeof budget !== "number" || (budget !== Infinity && (!(budget > 0) || !isFinite(budget)))) {
      throw new Error("budgetMs 必须是正数或 Infinity");
    }
    o.budgetMs = budget;
    var se = opts.seTarget != null ? opts.seTarget : 0.0015;
    if (typeof se !== "number" || !isFinite(se) || se < 0) {
      throw new Error("seTarget 必须是非负有限数");
    }
    o.seTarget = se;
    var sampling = opts.sampling != null ? opts.sampling : "auto";
    if (sampling !== "auto" && sampling !== "joint" && sampling !== "hybrid") {
      throw new Error('sampling 必须是 "auto"、"joint" 或 "hybrid"');
    }
    o.sampling = sampling;
    return o;
  }

  function createMcTask(players, board, opts) {
    var o = normalizeMcOptions(opts);
    var p = prepare(players, board, optsDead(opts));
    var P = p.P, holes = p.holes, b = p.b;
    var avail = p.avail, holeSlots = p.holeUnknown, boardSlots = p.boardUnknown;
    var L = avail.length;
    var H = holeSlots.length, K = boardSlots.length;
    var need = H + K;

    /* 全部玩家手牌未指定 ⇒ 玩家间完全可交换，胜率精确等于 1/P，
     * 与公牌无关。win/tie 仍由模拟估计（对玩家取平均以降噪）。 */
    var fullyRandom = H === 2 * P;
    /* 完全确定输入（无任何未知槽位）：评估一次即完成，不重复模拟同一局面 */
    var deterministic = H === 0 && K === 0;

    var sampling = o.sampling;
    if (sampling === "hybrid" && (H === 0 || K === 0)) {
      throw new Error('sampling="hybrid" 要求同时存在未知手牌与未知公牌');
    }
    /* auto 恒为 joint：基准（test/bench.js）显示等评估成本下 joint 的方差
     * 优于 hybrid——条件公牌枚举把外层样本数压缩了 B 倍，而公牌条件方差
     * 很少超过 (B−1)×手牌条件方差。hybrid 保留为显式 opt-in：外层样本
     * 方差更低，适合调用方自行限定外层样本数或需要条件估计的场景。 */
    if (sampling === "auto") sampling = "joint";
    var boardsPerSample = sampling === "hybrid" ? nCk(L - H, K) : 1;

    var seed = o.seed != null ? o.seed : (Date.now() ^ (Math.random() * 0xFFFFFFFF)) >>> 0;
    var rng = mulberry32(seed);
    var minIters = o.minIters, maxIters = o.maxIters;
    var budgetMs = o.budgetMs, seTarget = o.seTarget;
    /* SE 检查点的确定性节奏：joint 每 64 个外层样本，hybrid 每个外层边界。
     * 与自适应时钟批次无关——分片方式不影响固定工作量下的停止位置。 */
    var seEvery = sampling === "hybrid" ? 1 : 64;

    var eq = new Float64Array(P), eq2 = new Float64Array(P);
    var win = new Float64Array(P), tie = new Float64Array(P);
    var sampleEq = new Float64Array(P);
    var sampleWin = new Float64Array(P), sampleTie = new Float64Array(P);
    var scores = new Int32Array(P);
    var idx = new Int32Array(Math.max(K, 1));

    var iterations = 0;      // 已完成的外层样本数
    var stopReason = null;
    var done = false;
    var activeMs = 0;        // 仅累计 runSlice 内的实际计算时间（扣除分片间空闲）
    var outerActive = false; // hybrid：存在未提交的外层样本
    var boardsDone = 0;      // hybrid：当前外层已枚举的公牌数
    var clockEvery = 64;     // 自适应时钟检查间隔（joint 迭代 / hybrid 公牌步）
    var sliceStart = 0;

    function seOf(q) {
      var n = iterations;
      if (n < 2) return Infinity;
      var mean = eq[q] / n;
      var variance = (eq2[q] - eq[q] * mean) / (n - 1);
      if (variance < 0) variance = 0;
      return Math.sqrt(variance / n);
    }

    function maxSe() {
      var m = 0;
      for (var q = 0; q < P; q++) {
        var s = seOf(q);
        if (s > m) m = s;
      }
      return m;
    }

    function finish(reason) {
      done = true;
      stopReason = reason;
    }

    /* ---- joint：一次外层样本 = 一次完整随机发牌（B=1，直接进全局累计） ---- */

    function jointOuter() {
      var i, j, t;
      for (i = 0; i < need; i++) {
        j = i + ((rng() * (L - i)) | 0);
        t = avail[i]; avail[i] = avail[j]; avail[j] = t;
      }
      var d = 0;
      for (i = 0; i < H; i++) holes[holeSlots[i]] = avail[d++];
      for (i = 0; i < K; i++) b[boardSlots[i]] = avail[d++];
      var b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3], b4 = b[4];
      for (var q = 0; q < P; q++) {
        scores[q] = ev(holes[2 * q], holes[2 * q + 1], b0, b1, b2, b3, b4);
      }
      tally(scores, P, eq, eq2, win, tie); // B=1：X 即单局 share，X² 即 share²
      iterations++;
    }

    /* ---- hybrid：抽样未知手牌，条件精确枚举全部公牌组合 ---- */

    function hybridBegin() {
      var i, j, t;
      for (i = 0; i < H; i++) {
        j = i + ((rng() * (L - i)) | 0);
        t = avail[i]; avail[i] = avail[j]; avail[j] = t;
      }
      for (i = 0; i < H; i++) holes[holeSlots[i]] = avail[i];
      for (i = 0; i < K; i++) idx[i] = i;
      for (i = 0; i < K; i++) b[boardSlots[i]] = avail[H + idx[i]];
      for (i = 0; i < P; i++) { sampleEq[i] = 0; sampleWin[i] = 0; sampleTie[i] = 0; }
      boardsDone = 0;
      outerActive = true;
    }

    function hybridEvalBoard() {
      var b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3], b4 = b[4];
      for (var q = 0; q < P; q++) {
        scores[q] = ev(holes[2 * q], holes[2 * q + 1], b0, b1, b2, b3, b4);
      }
      tally(scores, P, sampleEq, null, sampleWin, sampleTie);
      boardsDone++;
    }

    /* 推进到下一个公牌组合并同步公牌槽；耗尽返回 false */
    function hybridAdvance() {
      if (nextCombination(idx, L - H) < 0) return false;
      for (var i = 0; i < K; i++) b[boardSlots[i]] = avail[H + idx[i]];
      return true;
    }

    /* 提交一个完整外层样本：X = 条件均值（除以 B），eq2 累加 X² 而非逐公牌 share² */
    function hybridCommit() {
      var B = boardsPerSample;
      for (var q = 0; q < P; q++) {
        var x = sampleEq[q] / B;
        eq[q] += x;
        eq2[q] += x * x;
        win[q] += sampleWin[q] / B;
        tie[q] += sampleTie[q] / B;
        sampleEq[q] = 0; sampleWin[q] = 0; sampleTie[q] = 0;
      }
      iterations++;
      outerActive = false;
      boardsDone = 0;
    }

    function adaptClock(elapsedMs) {
      /* 目标约 1ms 检查一次时钟；只影响让出节奏，不影响 RNG 序列
       * 与固定工作量下的停止位置。 */
      if (elapsedMs < 0.5) clockEvery = Math.min(2048, clockEvery * 2);
      else if (elapsedMs > 2) clockEvery = Math.max(16, clockEvery >> 1);
    }

    /* 外层边界的停止检查。返回停止原因或 null。
     * 优先级：deterministic → maxIters → budgetMs → uniform → seTarget。 */
    function boundaryStops(nowMs) {
      if (deterministic && iterations >= 1) return "deterministic";
      if (iterations >= maxIters) return "maxIters";
      var active = activeMs + (nowMs - sliceStart);
      if (iterations >= 1 && active >= budgetMs) {
        activeMs = active;
        return "budgetMs";
      }
      if (fullyRandom && iterations >= minIters) return "uniform";
      if (seTarget > 0 && iterations >= minIters &&
          (iterations === minIters || (iterations - minIters) % seEvery === 0) &&
          maxSe() < seTarget) {
        return "seTarget";
      }
      return null;
    }

    function runSlice(deadlineTs) {
      if (done) return true; // 完成闩锁：不再消耗 RNG 或修改任何状态
      sliceStart = performance.now();
      for (;;) {
        var t0 = performance.now();
        var stop = boundaryStops(t0);
        if (stop) {
          activeMs += t0 - sliceStart;
          finish(stop);
          return true;
        }

        if (sampling === "joint") {
          /* 批量跑外层样本；maxIters/uniform/SE 在批内逐样本精确检查，
           * budget/deadline 在批边界检查（自适应批量控制时钟开销）。 */
          var u = 0;
          while (u < clockEvery) {
            jointOuter();
            u++;
            if (deterministic || iterations >= maxIters) break;
            if (fullyRandom && iterations >= minIters) break;
            if (seTarget > 0 && iterations >= minIters &&
                (iterations === minIters || (iterations - minIters) % seEvery === 0)) break;
          }
          var t1 = performance.now();
          adaptClock(t1 - t0);
          if (t1 >= deadlineTs) {
            activeMs += t1 - sliceStart;
            return false;
          }
        } else {
          /* hybrid：推进当前外层样本（可从公牌枚举中间恢复） */
          if (!outerActive) hybridBegin();
          var worked = 0;
          while (worked < clockEvery && boardsDone < boardsPerSample) {
            hybridEvalBoard();
            if (!hybridAdvance()) break; // 组合耗尽 → 外层完成
            worked++;
          }
          if (boardsDone >= boardsPerSample) {
            hybridCommit(); // 只有完整枚举 B 个公牌才提交外层样本
          }
          var t2 = performance.now();
          adaptClock(t2 - t0);
          if (t2 >= deadlineTs) {
            activeMs += t2 - sliceStart;
            return false; // 保存现场（holes/idx/局部累计量），下片继续
          }
        }
      }
    }

    function progress() {
      if (done) return 1;
      if (iterations === 0 && !outerActive) return 0;
      var frac = iterations / maxIters;
      if (outerActive && boardsPerSample > 1) {
        frac = Math.max(frac, (iterations + boardsDone / boardsPerSample) / maxIters);
      }
      if (isFinite(budgetMs) && budgetMs > 0) {
        frac = Math.max(frac, activeMs / budgetMs);
      }
      return Math.min(0.999, frac); // 运行中钳制在 1 以下，完成时跳到 1
    }

    function result() {
      if (!done && iterations === 0) return null; // 无完整外层样本 → 无结果
      var out = [];
      var q;
      if (fullyRandom) {
        // 胜率精确均分 1/P（无模拟误差 → se=0）；win/tie 取玩家间平均降噪
        var sumWin = 0, sumTie = 0;
        for (q = 0; q < P; q++) { sumWin += win[q]; sumTie += tie[q]; }
        for (q = 0; q < P; q++) {
          out.push({
            equity: 1 / P,
            win: sumWin / (P * iterations),
            tie: sumTie / (P * iterations),
            se: 0,
          });
        }
      } else {
        for (q = 0; q < P; q++) {
          out.push({
            equity: eq[q] / iterations,
            win: win[q] / iterations,
            tie: tie[q] / iterations,
            se: deterministic ? 0 : seOf(q),
          });
        }
      }
      var r = {
        mode: "mc",
        sampling: sampling,
        seed: seed,
        iterations: iterations,
        boardsPerSample: boardsPerSample,
        boardsEvaluated: iterations * boardsPerSample,
        evaluations: iterations * boardsPerSample * P,
        stopReason: stopReason,
        activeMs: activeMs,
        players: out,
      };
      if (fullyRandom) r.uniform = true;
      return r;
    }

    return {
      runSlice: runSlice,
      progress: progress,
      result: result,
    };
  }

  /* ---------- 组合任务（对外的统一入口） ---------- */

  function createTask(players, board, opts) {
    var cls = classify(players, board, opts);
    if (cls.mode === "mc") return createMcTask(players, board, opts);
    if (cls.exactEvals < PREVIEW_EVALS) return createExactTask(players, board, opts);
    // 重枚举：先出 100ms 蒙特卡洛预览，随后无缝切换到精确枚举
    // 预览固定走轻量 joint 采样；透传调用方 seed 以支持确定性复现
    var preview = createMcTask(players, board, {
      budgetMs: 100, minIters: 5000, maxIters: 60000, seTarget: 0,
      sampling: "joint",
      seed: opts && opts.seed != null ? opts.seed : undefined,
      deadCards: optsDead(opts),
    });
    var main = null;
    return {
      runSlice: function (deadlineTs) {
        if (!main) {
          if (!preview.runSlice(deadlineTs)) return false;
          main = createExactTask(players, board, opts);
          return false; // 本片收手：让 UI 先渲染预览结果，下一片再开始枚举
        }
        return main.runSlice(deadlineTs);
      },
      progress: function () { return main ? main.progress() : 0; },
      /* 精确枚举期间持续返回预览结果（provisional）——数字全程可见，
       * 枚举完成后被精确值无缝替换 */
      result: function () {
        if (!main) {
          var rp = preview.result();
          if (rp) rp.provisional = true;
          return rp;
        }
        var r = main.result();
        if (r) return r;
        var pp = preview.result();
        if (pp) pp.provisional = true;
        return pp;
      },
    };
  }

  var Engine = {
    classify: classify,
    createTask: createTask,
    createExactTask: createExactTask,
    createMcTask: createMcTask,
    nCk: nCk,
    nextCombination: nextCombination,
  };

  global.Engine = Engine;
  if (typeof module !== "undefined" && module.exports) module.exports = Engine;
})(typeof window !== "undefined" ? window : globalThis);
