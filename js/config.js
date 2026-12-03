/* config.js — 页面运行配置（经典脚本，file:// 兼容）
 *
 * fixedSeedDefault：页面「固定种子」开关的初始状态。
 * randomSeed：种子输入框的初始值，必须是 0..4294967295 的整数。
 *
 * 开关开启时每次计算固定跑 5 万次模拟（种子 + 次数都固定），
 * 相同输入的结果逐位可复现；关闭时按时间/SE 停止，种子每次随机。
 * 这两个值只提供页面默认值，运行时可在标题栏修改；刷新后恢复默认值。
 */
(function (global) {
  "use strict";

  var PokerConfig = {
    fixedSeedDefault: true,
    randomSeed: 1025,
  };

  global.PokerConfig = PokerConfig;
  if (typeof module !== "undefined" && module.exports) module.exports = PokerConfig;
})(typeof window !== "undefined" ? window : globalThis);
