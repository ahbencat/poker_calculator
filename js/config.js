/* config.js — 页面运行配置（经典脚本，file:// 兼容）
 *
 * randomSeed：
 *   null — 每个新任务自动生成随机种子（默认）；
 *   0..4294967295 的整数 — 固定随机序列。修改本文件并刷新页面后生效。
 *
 * 固定 seed 只固定随机序列；MC 仍按时间/SE/迭代上限停止，
 * 不同设备或负载下的最终迭代数与数值仍可能略有差异。
 */
(function (global) {
  "use strict";

  var PokerConfig = {
    randomSeed: null,
  };

  global.PokerConfig = PokerConfig;
  if (typeof module !== "undefined" && module.exports) module.exports = PokerConfig;
})(typeof window !== "undefined" ? window : globalThis);
