/* engine.test.js — 胜率引擎测试
 *
 * 精确向量 V1–V6 为 Node/Python 双实现逐位对拍得出的精确枚举值（非记忆值），
 * 由 test/oracle.py 可独立复核。
 */
"use strict";

module.exports = function (ctx) {
  var test = ctx.test, assert = ctx.assert, assertEq = ctx.assertEq, assertClose = ctx.assertClose;
  var Cards = global.Cards, Engine = global.Engine;
  function C(s) { return Cards.parse(s); }

  // 公共测试向量（多次使用，钉死花色）
  var AA_KK = [[C("As"), C("Ah")], [C("Kd"), C("Kc")]];
  var FLOP_279 = [C("2c"), C("7h"), C("9d")];

  /* 把任务跑完（支持分片），返回 result */
  function finish(task, sliceMs) {
    var guard = 1000000;
    while (!task.runSlice(performance.now() + (sliceMs || 5000))) {
      if (--guard === 0) throw new Error("任务未能在 guard 预算内完成");
    }
    var r = task.result();
    if (!r) throw new Error("任务完成后 result() 为 null");
    return r;
  }

  function sumEquity(r) {
    var s = 0;
    for (var i = 0; i < r.players.length; i++) s += r.players[i].equity;
    return s;
  }

  test("nCk 组合数", function () {
    assertEq(Engine.nCk(48, 5), 1712304, "C(48,5)");
    assertEq(Engine.nCk(45, 2), 990, "C(45,2)");
    assertEq(Engine.nCk(44, 1), 44, "C(44,1)");
    assertEq(Engine.nCk(44, 0), 1, "C(44,0)");
  });

  test("nextCombination：字典序推进与末尾返回 -1", function () {
    var idx = [0, 1, 2];
    assertEq(Engine.nextCombination(idx, 5), 2, "首次推进最低位"); // → [0,1,3]
    assertEq(idx.join(","), "0,1,3", "[0,1,3]");
    assertEq(Engine.nextCombination(idx, 5), 2, "[0,1,4]");
    assertEq(Engine.nextCombination(idx, 5), 1, "进位到 [0,2,3]");
    assertEq(idx.join(","), "0,2,3", "[0,2,3]");
    var last = [2, 3, 4], steps = 0;
    while (Engine.nextCombination(last, 5) >= 0) steps++;
    assertEq(steps, 0, "已是最后一个组合，立即耗尽");
  });

  test("模式选择：全已知→exact（含翻牌前），缺牌→mc", function () {
    var c1 = Engine.classify(AA_KK, []); // 翻牌前
    assertEq(c1.mode, "exact", "翻牌前全已知");
    assertEq(c1.exactBoards, 1712304, "翻牌前局面数");
    var c2 = Engine.classify(AA_KK, FLOP_279); // 翻牌
    assertEq(c2.mode, "exact", "翻牌全已知");
    assertEq(c2.exactBoards, 990, "翻牌局面数 C(45,2)");
    var c3 = Engine.classify(AA_KK, [C("2c"), C("7h"), C("9d"), C("Js")]); // 转牌
    assertEq(c3.exactBoards, 44, "转牌局面数 C(44,1)");
    var c4 = Engine.classify([[C("As"), null], [C("Kd"), C("Kc")]], []);
    assertEq(c4.mode, "mc", "半填手牌→mc");
    var c5 = Engine.classify([[null, null], [C("Kd"), C("Kc")]], []);
    assertEq(c5.mode, "mc", "空手牌→mc");
    assertEq(c5.unknownHoles, 2, "空手牌未知张数");
  });

  test("V1 河牌：AsAh vs KdKc，公牌 2c 7h 9d Js → AA = 95.4545%", function () {
    var r = finish(Engine.createExactTask(AA_KK, [C("2c"), C("7h"), C("9d"), C("Js")]));
    assertEq(r.totalBoards, 44, "局面数");
    assertClose(r.players[0].equity, 42 / 44, 1e-6, "AA equity");
    assertClose(r.players[1].equity, 2 / 44, 1e-6, "KK equity");
    assertClose(sumEquity(r), 1, 1e-9, "equity 总和");
  });

  test("V2 翻牌：AsAh vs KdKc，公牌 2c 7h 9d → AA = 91.6162%", function () {
    var r = finish(Engine.createExactTask(AA_KK, FLOP_279));
    assertEq(r.totalBoards, 990, "局面数");
    assertClose(r.players[0].equity, 0.916162, 1e-6, "AA equity");
    assertClose(r.players[1].equity, 0.083838, 1e-6, "KK equity");
  });

  test("V2 精确枚举分片恢复与一次性结果一致", function () {
    var one = finish(Engine.createExactTask(AA_KK, FLOP_279));
    var sliced = finish(Engine.createExactTask(AA_KK, FLOP_279), 0); // deadline 已过期 → 每 2048 局面让出
    for (var i = 0; i < 2; i++) {
      assertClose(sliced.players[i].equity, one.players[i].equity, 1e-12, "玩家 " + (i + 1));
    }
  });

  test("V3 翻牌前：AsAh vs KdKc → AA = 81.2555%（胜 81.0646% 平 0.3818%）", function () {
    var r = finish(Engine.createExactTask(AA_KK, []));
    assertEq(r.totalBoards, 1712304, "局面数");
    assertClose(r.players[0].equity, 0.812555, 1e-6, "AA equity");
    assertClose(r.players[0].win, 0.810646, 1e-6, "AA 胜率");
    assertClose(r.players[0].tie, 0.003818, 1e-6, "AA 平局率");
  });

  test("V4 翻牌前：AsAh vs KsKh（花色全重叠）→ AA = 82.6366%", function () {
    var r = finish(Engine.createExactTask([[C("As"), C("Ah")], [C("Ks"), C("Kh")]], []));
    assertClose(r.players[0].equity, 0.826366, 1e-6, "AA equity");
  });

  test("V5 翻牌前：AsKs vs QdQc → AKs = 46.2145%", function () {
    var r = finish(Engine.createExactTask([[C("As"), C("Ks")], [C("Qd"), C("Qc")]], []));
    assertClose(r.players[0].equity, 0.462145, 1e-6, "AKs equity");
    assertClose(r.players[1].equity, 0.537855, 1e-6, "QQ equity");
  });

  test("V6 三人翻牌前：AsAh / KdKc / QsQh → 66.5054% / 18.8755% / 14.6191%", function () {
    var r = finish(Engine.createExactTask(
      [[C("As"), C("Ah")], [C("Kd"), C("Kc")], [C("Qs"), C("Qh")]], []
    ));
    assertClose(r.players[0].equity, 0.665054, 1e-6, "AA");
    assertClose(r.players[1].equity, 0.188755, 1e-6, "KK");
    assertClose(r.players[2].equity, 0.146191, 1e-6, "QQ");
    assertClose(sumEquity(r), 1, 1e-9, "equity 总和");
  });

  test("MC 确定性：同种子分片与一次性逐位一致（固定工作量：joint + 无时间预算）", function () {
    var players = [[C("As"), C("Ah")], [C("Kd"), null]];
    var opts = { seed: 42, minIters: 50000, maxIters: 50000, sampling: "joint", budgetMs: Infinity, seTarget: 0 };
    var one = Engine.createMcTask(players, FLOP_279, opts);
    var a = finish(one);
    var two = Engine.createMcTask(players, FLOP_279, opts);
    var b = finish(two, 0); // 极小分片强制多次让出
    assertEq(b.iterations, a.iterations, "迭代次数");
    for (var i = 0; i < a.players.length; i++) {
      assertEq(b.players[i].equity, a.players[i].equity, "玩家 " + (i + 1) + " equity 逐位一致");
    }
  });

  test("页面固定模式：createTask 同种子 + 固定 5 万次逐位可复现", function () {
    var players = [[C("As"), null], [C("Ks"), null]];
    var opts = { seed: 1025, minIters: 50000, maxIters: 50000, budgetMs: Infinity, seTarget: 0 };
    var a = finish(Engine.createTask(players, [], opts));
    var b = finish(Engine.createTask(players, [], opts), 0);
    assertEq(a.mode, "mc", "模式");
    assertEq(a.seed, 1025, "记录的种子");
    assertEq(a.iterations, 50000, "迭代次数");
    assertEq(a.stopReason, "maxIters", "按固定次数停止");
    assertEq(b.iterations, a.iterations, "两次迭代次数一致");
    for (var i = 0; i < a.players.length; i++) {
      assertEq(b.players[i].equity, a.players[i].equity, "玩家 " + (i + 1) + " equity 逐位一致");
      assertEq(b.players[i].win, a.players[i].win, "玩家 " + (i + 1) + " win 逐位一致");
      assertEq(b.players[i].tie, a.players[i].tie, "玩家 " + (i + 1) + " tie 逐位一致");
    }
  });

  test("MC 统计：固定种子 20 万次，AA vs KK 落在精确值 ±4SE 内", function () {
    var r = finish(Engine.createMcTask(AA_KK, [], { seed: 12345, minIters: 200000, maxIters: 200000, budgetMs: Infinity }));
    assertEq(r.iterations, 200000, "迭代次数");
    var p0 = r.players[0];
    var se = p0.se || 1;
    assertClose(p0.equity, 0.812555, 4 * se, "AA equity 偏差超出 4SE");
  });

  test("MC 半填手牌：已知 1 张 + 随机 1 张可计算且 equity 总和为 1", function () {
    var r = finish(Engine.createMcTask(
      [[C("As"), null], [C("Kd"), C("Kc")]], FLOP_279,
      { seed: 7, minIters: 20000, maxIters: 20000, sampling: "joint", budgetMs: Infinity, seTarget: 0 }
    ));
    assertClose(sumEquity(r), 1, 1e-9, "equity 总和");
    assert(r.players[0].equity > 0 && r.players[0].equity < 1, "A 半填 equity 在 (0,1) 内");
  });

  test("随机对随机：10 个玩家全随机可计算且 equity 总和为 1", function () {
    var players = [];
    for (var i = 0; i < 10; i++) players.push([null, null]);
    var task = Engine.createMcTask(players, [], { seed: 99, minIters: 20000, maxIters: 20000, budgetMs: Infinity });
    var r = finish(task);
    assertClose(sumEquity(r), 1, 1e-9, "equity 总和");
  });

  test("全随机精确均分：equity 严格等于 1/P（与模拟噪声无关）", function () {
    // 2 人
    var r2 = finish(Engine.createMcTask([[null, null], [null, null]], [],
      { seed: 1, minIters: 20000, maxIters: 20000, budgetMs: Infinity }));
    assert(r2.uniform === true, "应标记 uniform");
    assertEq(r2.players[0].equity, 0.5, "2 人 equity 精确 50%");
    assertEq(r2.players[1].equity, 0.5, "2 人 equity 精确 50%");
    // 3 人（带部分公牌——可交换性与公牌无关）
    var r3 = finish(Engine.createMcTask(
      [[null, null], [null, null], [null, null]], FLOP_279,
      { seed: 2, minIters: 20000, maxIters: 20000, budgetMs: Infinity }
    ));
    assert(r3.uniform === true, "带公牌仍应标记 uniform");
    for (var i = 0; i < 3; i++) {
      assertClose(r3.players[i].equity, 1 / 3, 1e-12, "3 人 equity 精确 1/3");
    }
    // win/tie 在玩家间应一致（取平均后）
    assertEq(r3.players[0].win, r3.players[1].win, "win 一致");
    assertEq(r3.players[0].tie, r3.players[2].tie, "tie 一致");
    assertClose(r3.players[0].win + r3.players[0].tie, 1 / 3, 0.01, "win+tie 接近 equity");
  });

  test("半随机不受均分影响：指定手牌与随机手牌 equity 不等", function () {
    var r = finish(Engine.createMcTask([[C("As"), C("Ah")], [null, null]], [],
      { seed: 3, minIters: 20000, maxIters: 20000, budgetMs: Infinity }));
    assert(!r.uniform, "AA 对随机不应标记 uniform");
    assert(r.players[0].equity > 0.75, "AA 对随机 equity 应约 85%，实得 " + r.players[0].equity);
    assert(Math.abs(r.players[0].equity - r.players[1].equity) > 0.1, "双方 equity 应明显不等");
  });

  test("全已知河牌零未知：k=0 走通用枚举路径（V1 的退化情形）", function () {
    var r = finish(Engine.createExactTask(
      AA_KK, [C("2c"), C("7h"), C("9d"), C("Js"), C("4d")]
    ));
    assertEq(r.totalBoards, 1, "唯一局面");
    assertClose(r.players[0].equity, 1, 1e-12, "AA 胜 99 对 77");
  });

  test("createTask：缺牌时直接蒙特卡洛", function () {
    var r = finish(Engine.createTask(
      [[C("As"), null], [C("Kd"), C("Kc")]], [],
      { seed: 5, minIters: 5000, maxIters: 5000, budgetMs: Infinity }
    ));
    assertEq(r.mode, "mc", "模式");
    assert(!r.provisional, "非预览");
    assertEq(r.iterations, 5000, "迭代次数");
  });

  test("createTask：轻量精确枚举直接完成（无预览）", function () {
    var r = finish(Engine.createTask(AA_KK, [C("2c"), C("7h"), C("9d"), C("Js")]));
    assertEq(r.mode, "exact", "模式");
    assertEq(r.totalBoards, 44, "局面数");
    assertClose(r.players[0].equity, 42 / 44, 1e-6, "AA equity");
  });

  test("createTask：重枚举先出预览再切换精确，终值即精确值", function () {
    var task = Engine.createTask(AA_KK, []); // 翻牌前全已知 → 3.4M 次评估
    var sawProvisional = false, guard = 100000;
    while (!task.runSlice(performance.now() + 12)) {
      if (guard-- === 0) throw new Error("超时");
      var r = task.result();
      if (r && r.provisional) sawProvisional = true;
    }
    assert(sawProvisional, "应先出现预览结果");
    var res = task.result();
    assertEq(res.mode, "exact", "终值模式");
    assert(!res.provisional, "终值无预览标记");
    assertClose(res.players[0].equity, 0.812555, 1e-6, "AA 精确值");
  });

  test("死牌：从牌堆移除，枚举规模与概率随之改变", function () {
    // V1 河牌场景 + 死牌 Kh：剩余 44 张变 43，KK 只剩 Ks 一张救命牌
    var r = finish(Engine.createExactTask(
      AA_KK, [C("2c"), C("7h"), C("9d"), C("Js")], { deadCards: [C("Kh")] }
    ));
    assertEq(r.totalBoards, 43, "局面数（44 − 1 死牌）");
    assertClose(r.players[0].equity, 42 / 43, 1e-6, "AA equity");
    assertClose(r.players[1].equity, 1 / 43, 1e-6, "KK equity（仅剩 Ks 一张）");
    // 对照：无死牌时 AA = 42/44 ≈ 0.9545，死牌使 AA 升至 42/43 ≈ 0.9767
  });

  test("死牌校验：与已知牌重复或非法编码抛错", function () {
    var threw = 0;
    try { Engine.createExactTask(AA_KK, [], { deadCards: [C("As")] }); } catch (e) { threw++; }
    assertEq(threw, 1, "死牌与手牌重复应抛错");
    try { Engine.createExactTask(AA_KK, [], { deadCards: [C("2c"), C("2c")] }); } catch (e) { threw++; }
    assertEq(threw, 2, "死牌自身重复应抛错");
    try { Engine.createExactTask(AA_KK, [], { deadCards: [99] }); } catch (e) { threw++; }
    assertEq(threw, 3, "死牌非法编码应抛错");
  });

  test("createTask 透传死牌（MC 路径，引擎 API 保留）", function () {
    var r = finish(Engine.createTask(
      [[C("As"), null], [C("Kd"), C("Kc")]], [],
      { seed: 11, minIters: 20000, maxIters: 20000, budgetMs: Infinity, deadCards: [C("Qs"), C("Qh")] }
    ));
    assertEq(r.mode, "mc", "模式");
    assertClose(sumEquity(r), 1, 1e-9, "equity 总和");
  });

  /* ---------- MC 重建：选项 / 生命周期 / 停止 / 混合采样 ---------- */

  var ev7 = global.Evaluator.evaluate7;
  var TURN_279J = [C("2c"), C("7h"), C("9d"), C("Js")];

  test("选项校验：非法 seed / min/max/预算/SE/采样模式抛错", function () {
    function expectThrow(fn, name) {
      try { fn(); } catch (e) { return; }
      throw new Error(name + " 未按预期抛错");
    }
    var bad = [
      { minIters: 0 }, { minIters: 1.5 }, { minIters: NaN },
      { maxIters: 0 }, { minIters: 100, maxIters: 50 },
      { budgetMs: 0 }, { budgetMs: -1 }, { budgetMs: NaN },
      { seTarget: -0.1 }, { seTarget: NaN },
      { sampling: "bogus" },
      { seed: -1 }, { seed: 4294967296 }, { seed: 1.5 }, { seed: NaN }, { seed: "42" },
    ];
    for (var i = 0; i < bad.length; i++) {
      expectThrow(function (o) {
        return function () { Engine.createMcTask(AA_KK, [], o); };
      }(bad[i]), "opts #" + i);
    }
    // 显式 hybrid 要求同时存在未知手牌与未知公牌
    expectThrow(function () {
      Engine.createMcTask(AA_KK, TURN_279J, { sampling: "hybrid" });
    }, "hybrid 无未知手牌");
    expectThrow(function () {
      Engine.createMcTask(AA_KK, [], { sampling: "hybrid" });
    }, "hybrid 无未知公牌");
  });

  test("seed 校验：0 与 uint32 最大值有效并记录在结果中", function () {
    [0, 4294967295].forEach(function (seed) {
      var r = finish(Engine.createMcTask(AA_KK, [],
        { seed: seed, minIters: 5, maxIters: 5, budgetMs: Infinity, seTarget: 0 }));
      assertEq(r.seed, seed, "结果 seed");
      assertClose(sumEquity(r), 1, 1e-9, "equity 守恒");
    });
  });

  test("createTask 一张已知手牌即启动 MC，所有玩家都有结果", function () {
    var r = finish(Engine.createTask([[C("As"), null], [null, null]], [],
      { seed: 9, minIters: 500, maxIters: 500, budgetMs: Infinity, seTarget: 0 }));
    assertEq(r.mode, "mc", "模式");
    assertEq(r.players.length, 2, "全部玩家参与");
    assertClose(sumEquity(r), 1, 1e-9, "equity 守恒");
  });

  test("停止原因：maxIters 精确命中", function () {
    var r = finish(Engine.createMcTask(AA_KK, [],
      { seed: 1, minIters: 5, maxIters: 5, budgetMs: Infinity, seTarget: 0 }));
    assertEq(r.iterations, 5, "iterations");
    assertEq(r.stopReason, "maxIters", "stopReason");
  });

  test("停止原因：deterministic 一次评估完成，se=0", function () {
    var r = finish(Engine.createMcTask(AA_KK, [C("2c"), C("7h"), C("9d"), C("Js"), C("4d")]));
    assertEq(r.iterations, 1, "iterations");
    assertEq(r.stopReason, "deterministic", "stopReason");
    assertEq(r.evaluations, 2, "evaluations");
    assertEq(r.players[0].equity, 1, "AA 全胜");
    assertEq(r.players[0].se, 0, "确定性 se=0");
  });

  test("停止原因：uniform 在 minIters 停止且 se=0", function () {
    var r = finish(Engine.createMcTask([[null, null], [null, null]], [],
      { seed: 2, minIters: 100, maxIters: 1000, budgetMs: Infinity, seTarget: 0 }));
    assertEq(r.iterations, 100, "iterations 精确停在 minIters");
    assertEq(r.stopReason, "uniform", "stopReason");
    assert(r.uniform === true, "uniform 标记");
    assertEq(r.players[0].equity, 0.5, "equity 精确 1/P");
    assertEq(r.players[0].se, 0, "uniform se=0（equity 是精确值）");
  });

  test("停止原因：budgetMs 先于 minIters", function () {
    var r = finish(Engine.createMcTask(AA_KK, [],
      { seed: 3, minIters: 100000, maxIters: 200000, budgetMs: 0.001, seTarget: 0 }));
    assertEq(r.stopReason, "budgetMs", "stopReason");
    assert(r.iterations >= 1 && r.iterations < 100000,
      "至少 1 个完整样本且未达 minIters，实得 " + r.iterations);
  });

  test("停止原因：seTarget 在确定性检查点停止", function () {
    var r = finish(Engine.createMcTask(AA_KK, [],
      { seed: 4, minIters: 1000, maxIters: 400000, budgetMs: Infinity, seTarget: 0.05 }));
    assertEq(r.stopReason, "seTarget", "stopReason");
    assertEq(r.iterations, 1000, "iterations 在 minIters 检查点停止");
    assert(r.players[0].se < 0.05, "SE 低于目标");
  });

  test("progress：0 → (0,1) → 1", function () {
    var task = Engine.createMcTask(AA_KK, [],
      { seed: 5, minIters: 200000, maxIters: 200000, budgetMs: Infinity, seTarget: 0 });
    assertEq(task.progress(), 0, "未开始 progress=0");
    var sawMid = false;
    while (!task.runSlice(performance.now() + 12)) {
      var pr = task.progress();
      if (pr > 0 && pr < 1) sawMid = true;
    }
    assert(sawMid, "运行中应出现 (0,1) 的进度");
    assertEq(task.progress(), 1, "完成 progress=1");
  });

  test("完成闩锁：完成后 runSlice 幂等且结果不变", function () {
    var task = Engine.createMcTask(AA_KK, [],
      { seed: 6, minIters: 10, maxIters: 10, budgetMs: Infinity, seTarget: 0 });
    finish(task);
    var before = JSON.stringify(task.result());
    for (var i = 0; i < 5; i++) {
      assert(task.runSlice(performance.now() + 12) === true, "重复 runSlice 返回 true");
    }
    assertEq(JSON.stringify(task.result()), before, "结果逐字不变");
  });

  test("运行中结果：stopReason 为 null，boardsEvaluated 不含半个外层样本", function () {
    var task = Engine.createMcTask(
      [[C("As"), null], [C("Kd"), C("Kc")]], FLOP_279,
      { seed: 13, minIters: 2000, maxIters: 2000, budgetMs: Infinity, seTarget: 0, sampling: "hybrid" }
    );
    task.runSlice(performance.now() + 12); // 一片跑不完 2000×990
    var r = task.result();
    assert(r !== null, "运行中有部分结果");
    assertEq(r.stopReason, null, "stopReason 未定");
    assert(r.iterations >= 0 && r.iterations < 2000, "未完成，实得 " + r.iterations);
    assertEq(r.boardsEvaluated, r.iterations * r.boardsPerSample, "只计完整外层");
  });

  test("模式选择：auto 恒为 joint，显式 hybrid/joint 覆盖生效", function () {
    var turnAuto = finish(Engine.createMcTask(
      [[C("As"), null], [C("Kd"), C("Kc")]], TURN_279J,
      { seed: 7, minIters: 5, maxIters: 5, budgetMs: Infinity, seTarget: 0 }));
    assertEq(turnAuto.sampling, "joint", "auto → joint（等成本基准结论）");
    var preAuto = finish(Engine.createMcTask(
      [[C("As"), null], [C("Kd"), C("Kc")]], [],
      { seed: 8, minIters: 5, maxIters: 5, budgetMs: Infinity, seTarget: 0 }));
    assertEq(preAuto.sampling, "joint", "preflop auto → joint");
    var uni = finish(Engine.createMcTask(
      [[null, null], [null, null]], FLOP_279,
      { seed: 9, minIters: 5, maxIters: 5, budgetMs: Infinity, seTarget: 0 }));
    assertEq(uni.sampling, "joint", "全随机保持轻量 joint");
    var hybrid = finish(Engine.createMcTask(
      [[C("As"), null], [C("Kd"), C("Kc")]], TURN_279J,
      { seed: 10, minIters: 5, maxIters: 5, budgetMs: Infinity, seTarget: 0, sampling: "hybrid" }));
    assertEq(hybrid.sampling, "hybrid", "显式 hybrid 生效");
    var forced = finish(Engine.createMcTask(
      [[C("As"), null], [C("Kd"), C("Kc")]], TURN_279J,
      { seed: 10, minIters: 5, maxIters: 5, budgetMs: Infinity, seTarget: 0, sampling: "joint" }));
    assertEq(forced.sampling, "joint", "显式 joint 生效");
  });

  test("混合元数据：boardsPerSample/boardsEvaluated/evaluations 与守恒", function () {
    var r = finish(Engine.createMcTask(
      [[C("As"), null], [C("Kd"), C("Kc")]], TURN_279J,
      { seed: 11, minIters: 10, maxIters: 10, budgetMs: Infinity, seTarget: 0, sampling: "hybrid" }));
    assertEq(r.sampling, "hybrid", "hybrid");
    assertEq(r.boardsPerSample, 44, "B = C(44,1)");
    assertEq(r.boardsEvaluated, 440, "10×44");
    assertEq(r.evaluations, 880, "×2 玩家");
    assertClose(sumEquity(r), 1, 1e-9, "equity 总和");
  });

  test("混合确定性：跨分片（含公牌枚举中间让出）逐位一致", function () {
    var players = [[C("As"), null], [C("Kd"), C("Kc")]];
    var opts = { seed: 12, minIters: 3, maxIters: 3, budgetMs: Infinity, seTarget: 0, sampling: "hybrid" };
    var one = finish(Engine.createMcTask(players, FLOP_279, opts)); // B=990，一次性跑完
    var sliced = finish(Engine.createMcTask(players, FLOP_279, opts), 0); // deadline 已过期 → 公牌枚举中间让出
    assertEq(sliced.iterations, one.iterations, "外层样本数");
    assertEq(sliced.evaluations, one.evaluations, "评估次数");
    for (var i = 0; i < 2; i++) {
      assertEq(sliced.players[i].equity, one.players[i].equity, "玩家 " + (i + 1) + " equity 逐位一致");
      assertEq(sliced.players[i].win, one.players[i].win, "玩家 " + (i + 1) + " win 逐位一致");
      assertEq(sliced.players[i].tie, one.players[i].tie, "玩家 " + (i + 1) + " tie 逐位一致");
      assertEq(sliced.players[i].se, one.players[i].se, "玩家 " + (i + 1) + " se 逐位一致");
    }
  });

  test("混合估计：手动重放固定 seed 手牌序列，逐项核对均值与 SE", function () {
    var players = [[C("As"), null], [C("Kd"), C("Kc")]];
    var seed = 42, N = 3;
    var r = finish(Engine.createMcTask(players, FLOP_279,
      { seed: seed, minIters: N, maxIters: N, budgetMs: Infinity, seTarget: 0, sampling: "hybrid" }));

    // 与 prepare 相同口径的可用牌堆（升序）
    var known = {};
    [[C("As"), null], [C("Kd"), C("Kc")]].forEach(function (h) {
      h.forEach(function (c) { if (c !== null) known[c] = true; });
    });
    FLOP_279.forEach(function (c) { known[c] = true; });
    var avail = [];
    for (var c = 0; c < 52; c++) if (!known[c]) avail.push(c);

    function mulberry(seedV) {
      var a = seedV >>> 0;
      return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        var t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    var rng = mulberry(seed);
    var p0 = [C("As"), 0], p1 = [C("Kd"), C("Kc")];
    var eq = [0, 0], eq2 = [0, 0], wn = [0, 0], tn = [0, 0];
    var M = avail.length - 1;           // 抽完 1 张手牌后剩余牌数
    var B = (M * (M - 1)) / 2;          // C(45,2) = 990
    for (var n = 0; n < N; n++) {
      var j = (rng() * avail.length) | 0; // H=1：只洗 1 张
      var t = avail[0]; avail[0] = avail[j]; avail[j] = t;
      p0[1] = avail[0];
      var s = [0, 0], w = [0, 0], ti = [0, 0];
      for (var i = 1; i < avail.length; i++) {
        for (var k = i + 1; k < avail.length; k++) {
          var b0 = C("2c"), b1 = C("7h"), b2 = C("9d"), b3 = avail[i], b4 = avail[k];
          var sc0 = ev7(p0[0], p0[1], b0, b1, b2, b3, b4);
          var sc1 = ev7(p1[0], p1[1], b0, b1, b2, b3, b4);
          var best = sc0 > sc1 ? sc0 : sc1;
          var winners = (sc0 === best ? 1 : 0) + (sc1 === best ? 1 : 0);
          var share = 1 / winners;
          if (sc0 === best) { s[0] += share; if (winners === 1) w[0]++; else ti[0]++; }
          if (sc1 === best) { s[1] += share; if (winners === 1) w[1]++; else ti[1]++; }
        }
      }
      for (var q = 0; q < 2; q++) {
        var x = s[q] / B;
        eq[q] += x; eq2[q] += x * x; wn[q] += w[q] / B; tn[q] += ti[q] / B;
      }
    }
    assertEq(r.boardsEvaluated, N * B, "评估公牌数");
    for (q = 0; q < 2; q++) {
      var mean = eq[q] / N;
      var variance = Math.max(0, (eq2[q] - eq[q] * mean) / (N - 1));
      var se = Math.sqrt(variance / N);
      assertClose(r.players[q].equity, mean, 1e-12, "玩家 " + (q + 1) + " equity");
      assertClose(r.players[q].win, wn[q] / N, 1e-12, "玩家 " + (q + 1) + " win");
      assertClose(r.players[q].tie, tn[q] / N, 1e-12, "玩家 " + (q + 1) + " tie");
      assertClose(r.players[q].se, se, 1e-12, "玩家 " + (q + 1) + " se");
    }
  });

  test("混合无偏：小型 mixed 向量落在穷举精确值 ±4SE 内（含平局）", function () {
    // 牌堆缩到 3 张：{Kc, 2c, 2d}；玩家 2 = Ah + 1 随机，转牌 Qd Jc Tc 2h
    // 6 个等概率手牌/公牌组合，混合路径每外层样本精确枚举 2 个公牌
    var keep = {};
    [C("As"), C("Ks"), C("Ah"), C("Qd"), C("Jc"), C("Tc"), C("2h"), C("Kc"), C("2c"), C("2d")]
      .forEach(function (c) { keep[c] = true; });
    var dead = [];
    for (var c = 0; c < 52; c++) if (!keep[c]) dead.push(c);
    var board4 = [C("Qd"), C("Jc"), C("Tc"), C("2h")];
    var rem = [C("Kc"), C("2c"), C("2d")];
    var pA = [C("As"), C("Ks")], pB = [C("Ah"), 0];

    // 穷举全部 6 个组合得精确参考（独立于引擎采样路径）
    var expEq = [0, 0], expWin = [0, 0], expTie = [0, 0], deals = 0;
    for (var hi = 0; hi < 3; hi++) {
      pB[1] = rem[hi];
      for (var bi = 0; bi < 3; bi++) {
        if (bi === hi) continue;
        var bd = [C("Qd"), C("Jc"), C("Tc"), C("2h"), rem[bi]];
        var sc0 = ev7(pA[0], pA[1], bd[0], bd[1], bd[2], bd[3], bd[4]);
        var sc1 = ev7(pB[0], pB[1], bd[0], bd[1], bd[2], bd[3], bd[4]);
        var best = sc0 > sc1 ? sc0 : sc1;
        var winners = (sc0 === best ? 1 : 0) + (sc1 === best ? 1 : 0);
        if (sc0 === best) {
          expEq[0] += 1 / winners;
          if (winners === 1) expWin[0]++; else expTie[0]++;
        }
        if (sc1 === best) {
          expEq[1] += 1 / winners;
          if (winners === 1) expWin[1]++; else expTie[1]++;
        }
        deals++;
      }
    }
    assertEq(deals, 6, "组合总数");
    for (var q = 0; q < 2; q++) { expEq[q] /= deals; expWin[q] /= deals; expTie[q] /= deals; }

    var r = finish(Engine.createMcTask(
      [[C("As"), C("Ks")], [C("Ah"), null]], board4,
      { seed: 99, minIters: 20000, maxIters: 20000, budgetMs: Infinity, seTarget: 0, sampling: "hybrid", deadCards: dead }
    ));
    assertEq(r.sampling, "hybrid", "hybrid");
    assertEq(r.boardsPerSample, 2, "B = C(2,1)");
    assertClose(r.players[0].equity, expEq[0], 4 * r.players[0].se, "P1 equity ±4SE");
    assertClose(r.players[1].equity, expEq[1], 4 * r.players[1].se, "P2 equity ±4SE");
    assertClose(r.players[0].win, expWin[0], 0.01, "P1 win");
    assertClose(r.players[1].win, expWin[1], 0.01, "P2 win");
    assertClose(r.players[0].tie, expTie[0], 0.01, "P1 tie");
    assertClose(r.players[1].tie, expTie[1], 0.01, "P2 tie");
    assertClose(sumEquity(r), 1, 1e-9, "equity 总和");
  });

  test("createTask 预览透传 seed 且固定 joint", function () {
    var t1 = Engine.createTask(AA_KK, [], { seed: 42 });
    t1.runSlice(performance.now() + 12);
    var r1 = t1.result();
    assert(r1 && r1.provisional, "预览结果 provisional");
    assertEq(r1.seed, 42, "seed 已透传");
    assertEq(r1.sampling, "joint", "预览固定轻量 joint");
    var t2 = Engine.createTask(AA_KK, [], { seed: 43 });
    t2.runSlice(performance.now() + 12);
    assertEq(t2.result().seed, 43, "不同 seed 分别透传");
  });
};
