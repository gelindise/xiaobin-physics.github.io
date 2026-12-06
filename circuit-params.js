/*!
 * circuit-params.js —— 参数面板规格 + 读数显示格式（2D / 3D 沙盒共用）
 *
 * 从「电路实验沙盒.html」原样抽出（内联 → 独立模块），内容与行为一字未改：
 *   PARAM_UI  每类元件能调什么，面板由它生成
 *   TYPE_LABEL 元件类型 → 中文名
 *   POLAR      哪些元件的电流/电压要带符号显示
 *   num1        器材参数（R、温度、设定值）一位小数
 *   numSig      I / U / P 三列共用的 3 位有效数字（能互相验算）
 *   num2        电流表表盘的两位小数（画布刻度用）
 *   dispI / dispU / dispP / fmtR  表格与浮层的 I / U / P / R 显示
 *   pval       取参数当前值（含电压表「模拟微弱电流」这种派生量的换算）
 *
 * 抽出来的唯一目的：让 3D 沙盒与 2D 沙盒读【同一份】真值 —— 2D 改了面板
 * 规格，3D 自动跟着变，不会两边各写一套、迟早对不上。
 *
 * 依赖：circuit-core.js（pval 要 C.defaultParams）。调用时现取，不要求加载顺序。
 *
 *   Node:    const P = require('./circuit-params.js')
 *   浏览器:  <script src="circuit-params.js"></script>  → window.CircuitParams
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CircuitParams = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var G = (typeof self !== 'undefined') ? self
        : (typeof global !== 'undefined') ? global : this;
  function core() { return G.CircuitCore; }

  // ── 参数面板 ──────────────────────────────────────────────
  // 每类元件能调什么，写在这里；面板由它生成，不写死 HTML。
  // 电表「调零」那一行：两只表共用同一份，改一处两处一起变。
  // dflt = 'on'：老存档里没写 zeroMode 的（或者离屏工具手搓的 comp），
  // 面板上要亮「已调零」—— 判据是 params.zeroed 的真值，不是这个键存不存在。
  var ZERO_ROW = {k:'zeroMode', t:'pick', label:'调零', dflt:'on',
                  options:[{v:'on', label:'已调零'}, {v:'off', label:'未调零'},
                           {v:'rand', label:'随机'}]};

  // ── 恒温箱的 4 档设定温度（2026-11-08 用户指定范围 700～1385℃）──
  // 【唯一一份真值】：参数面板的四个按钮、画布上点数码屏换档、验收脚本
  // 都从这里取档位值，别在别处再抄一份数字。
  // 四档把 700～1385 ℃ 近似四等分：(1385−700)/3 ≈ 228，取整到 25 的倍数
  // ⇒ 700 / 925 / 1150 / 1385，相邻间隔 225 / 225 / 235 ℃。
  // 对应的 R ≈ 4.40 / 5.64 / 6.94 / 8.33 Ω，每档差 1.2～1.4Ω 很均匀 ——
  // 摆在同一张 I–U 图上四条直线斜率一眼分得开。
  // ⚠️ 下限 700℃ 时灯丝只是暗红（亮度系数 0.34），不是不亮：断电才不亮，
  //    这一档恰好能讲「灯丝温度低 ⇒ 辐射弱、电阻也小」。
  // 🔴 1385 这一档就是【额定温度】，也是默认档。内核按 ±0.5℃ 把它吸附到
  //    精确标定点（1385.16℃），所以这一档 R 严格等于 U额²/P额 = 8.3333 Ω。
  //    改动这个数必须同步改 circuit-core.js 的 thermoBoxTempC()。
  var BOX_T_STEPS = [
    {v:700,  label:'700℃',  title:'灯丝恒温 700 ℃ · 暗红，电阻约 4.4 Ω'},
    {v:925,  label:'925℃',  title:'灯丝恒温 925 ℃ · 电阻约 5.6 Ω'},
    {v:1150, label:'1150℃', title:'灯丝恒温 1150 ℃ · 电阻约 6.9 Ω'},
    {v:1385, label:'1385℃', title:'额定工作温度 · 电阻恰好等于 U额²/P额 = 8.3 Ω'},
  ];
  // 敏感电阻此刻是哪一档探头。真值在内核 SENSOR_KINDS / sensorKindOf ——
  // 这里只转发，读到内核不可用时才退回参数原值（离屏出图、单文件测试）。
  function sensorKind(c) {
    var C = core();
    if (C && typeof C.sensorKindOf === 'function') return C.sensorKindOf(c);
    var k = c && c.params && c.params.kind;
    return k || 'ldr';
  }

  var PARAM_UI = {
    // 定值电阻：滑条之外再给一个【数字输入框】（num:1）。
    // 用户第 6 点：阻值要能手动输入、而且可以是小数。
    //   · 滑条 min/step 一起收到 0.1 —— 以前是 1Ω 一档，8.5Ω 这种值根本拧不出来；
    //   · 数字框的上下限放宽到 0.1 ~ 9999（滑条只有 0.1~100）：课堂上用得到的
    //     大电阻（几百欧）也填得进去，而滑条够不着时它就停在那一端，不回写
    //     数字框（见页面 wireParamInputs 里那段）。
    // ★ 2026-10-27 用户：「想调一个 5Ω 的电阻太难调了，滑条打几个点，直接调到」
    //   ⇒ 最上面加一行【常用阻值】一键预设（5/10/15/20/25Ω，都是初中实验室
    //   发得出来的规格）。滑条一根不动地留着（要细调还是它）。
    //   ⚠️ 预设按钮只写一个键 R，所以「亮着」的判据就是 R 正好等于那个值；
    //     学生自己拧过滑条之后五个都不亮 —— 这是对的（当前值不在预设里，
    //     硬点亮一个就是在说假话）。
    // ── 敏感电阻（一件器材、六种探头）────────────────────────────
    // 第一行就是【换探头】—— 这是这件器材唯一的「调用各种各样」的入口。
    // 往下每一行对应一种【条件】，用 when 过滤：选光敏就只出现「光照」，
    // 选热敏就只出现「温度」。不留一行「用不上的条件」是有意的 —— 学生看到
    // 「光照」那一行在自己的热敏电阻上是灰的 / 根本不在，才不会以为
    // 「我这个热敏电阻也要调光照」。
    // 🔴 这六行【都没有「阻值」滑条】：阻值由条件算出来（见内核 sensorR）。
    //    给一根滑条就等于告诉学生「电阻是你拧出来的」，而这一节要教的
    //    恰恰是「电阻是被条件决定的」。
    // 常用档按钮（预设）只给光敏和热敏：这两档的条件在课堂上有明确的
    // 参照物（教室 300 lx、冰水 0℃、沸水 100℃），学生照着按就能复现
    // 课本上的那张表；气敏 / 湿敏没有这种「课堂标准值」，给滑条自己拧。
    sensor: [
                {k:'kind', t:'select', label:'种类',
                 options:['ldr','ntc','ptc','varistor','gas','humid'],
                 labels:{ldr:'光敏（LDR）', ntc:'热敏 NTC', ptc:'热敏 PTC',
                         varistor:'压敏（MOV）', gas:'气敏（酒精）', humid:'湿敏'}},
                {k:'preset', t:'preset', label:'常用照度',
                 when: function(c){ return sensorKind(c) === 'ldr'; },
                 options:[
                  {label:'10 lx', sub:'月夜', title:'10 lx —— 器件规格书上标称亮电阻的那一档（6kΩ）',
                   set:{lux:10}},
                  {label:'100 lx', sub:'走廊', title:'100 lx —— 走廊 / 楼梯间（1.4kΩ）', set:{lux:100}},
                  {label:'300 lx', sub:'教室', title:'300 lx —— 标准教室照度（0.7kΩ）', set:{lux:300}},
                  {label:'5000 lx', sub:'晴天', title:'5000 lx —— 晴天室外（0.13kΩ）', set:{lux:5000}}]},
                {k:'lux', t:'range', label:'光照', unit:'lx', min:0, max:5000, step:5,
                 num:1, nmin:0, nmax:5000, nstep:5,
                 when: function(c){ return sensorKind(c) === 'ldr'; }},
                {k:'preset', t:'preset', label:'常用温度',
                 when: function(c){ var k = sensorKind(c); return k === 'ntc' || k === 'ptc'; },
                 options:[
                  {label:'0℃', sub:'冰水', title:'0℃ —— 冰水混合物（NTC 32kΩ）', set:{temp:0}},
                  {label:'25℃', sub:'室温', title:'25℃ —— 标准室温，也是 NTC 的标称点（10kΩ）', set:{temp:25}},
                  {label:'60℃', sub:'热水', title:'60℃ —— 热水（NTC 2.5kΩ）', set:{temp:60}},
                  {label:'100℃', sub:'沸水', title:'100℃ —— 沸水（NTC 0.67kΩ）', set:{temp:100}}]},
                {k:'temp', t:'range', label:'温度', unit:'℃', min:-20, max:120, step:1,
                 num:1, nmin:-20, nmax:120, nstep:1,
                 when: function(c){ var k = sensorKind(c); return k === 'ntc' || k === 'ptc'; }},
                {k:'ppm', t:'range', label:'酒精浓度', unit:'ppm', min:0, max:1000, step:10,
                 num:1, nmin:0, nmax:1000, nstep:10,
                 when: function(c){ return sensorKind(c) === 'gas'; }},
                {k:'rh', t:'range', label:'相对湿度', unit:'%RH', min:10, max:95, step:5,
                 num:1, nmin:10, nmax:95, nstep:5,
                 when: function(c){ return sensorKind(c) === 'humid'; }},
                {k:'Uc', t:'select', label:'压敏电压', unit:'V',
                 options:[3, 6, 12, 30],
                 when: function(c){ return sensorKind(c) === 'varistor'; }}],
    resistor:  [{k:'preset', t:'preset', label:'常用阻值', options:[
                  {label:'5Ω', title:'5Ω —— 定值电阻的常用规格', set:{R:5}},
                  {label:'10Ω', title:'10Ω', set:{R:10}},
                  {label:'15Ω', title:'15Ω', set:{R:15}},
                  {label:'20Ω', title:'20Ω', set:{R:20}},
                  {label:'25Ω', title:'25Ω', set:{R:25}}]},
                {k:'R', t:'range', label:'阻值', unit:'Ω', min:0.1, max:100, step:0.1,
                 num:1, nmin:0.1, nmax:9999, nstep:0.1}],
    // 导体板：三个旋钮正好是课本那三个因素 —— 材料（ρ）、长度 L、横截面积 S，
    // R = ρ·L/S 由求解器现算（读数表 R 列直接读它）。这里只给输入，
    // 不给「阻值」滑条：那个数是算出来的，再给人拧一遍就和公式对不上了。
    plate:     [{k:'material', t:'select', label:'材料',
                 options:['copper','manganin','constantan','nichrome'],
                 labels:{copper:'铜', manganin:'锰铜', constantan:'康铜', nichrome:'镍铬合金'}},
                {k:'length', t:'range', label:'长度', unit:'m', min:0.2, max:2, step:0.1},
                {k:'section', t:'range', label:'横截面积', unit:'mm²', min:0.1, max:2, step:0.05}],
    // ── 电阻示教板（四根现成的丝）────────────────────────────
    // 这块板【没有可调的物理量】：四根丝的规格是固定的，做对照实验靠
    // 「把导线挪到另一对柱子上」，不靠拖滑条。所以面板上只有一行开关 ——
    // 板面上印不印规格。关掉只留序号 ①②③④，可以拿来做盲测
    // （让学生自己按电流大小判断哪根阻值大）。
    rheoboard: [{k:'showSpec', t:'check', wide:1, label:'在板面印出每根丝的规格'}],
    // ── 铅笔芯（课本图 16.4-1「用铅笔芯控制小灯泡的亮度」）───────
    // 两个旋钮正好是这个实验的两个自变量：
    //   len   = 夹子移到哪儿 —— 课本问的「灯泡亮度怎样变化」全靠它；
    //   grade = 换一根芯（材料变了，电阻率跟着变）。
    // 长度和画布上的移动夹【双向联动】：拖夹子改的是同一个 params.len，
    // 拖这根滑条夹子也跟着走（面板每次重绘都从参数取值）。
    // 下限 10mm 不是随手给的：再短就接近把电源短路，灯丝会烧断。
    // 上限 120mm = 长款铅笔芯全长（内核 PENCIL.LEN_MAX 必须跟着改）：
    // 行程翻倍，夹子同样拖一格，电阻变的是原来的 2 倍。
    pencil:    [{k:'len', t:'range', label:'接入长度', unit:'mm', min:10, max:120, step:1},
                {k:'grade', t:'select', label:'铅笔芯型号',
                 options:['HB','2B','6B'],
                 labels:{HB:'HB（硬）', '2B':'2B（中软）', '6B':'6B（软）'}}],
    // 标签写「电源电压」不写「电动势」：画布和电路图上现在都标 U（用户第 2 点），
    // 面板上再写 E 就是两套记号。键仍是 emf —— 内核语义，不动。
    battery:   [{k:'emf', t:'range', label:'电源电压', unit:'V', min:1.5, max:7.5, step:1.5},
                {k:'rInt', t:'range', label:'内阻', unit:'Ω', min:0, max:2, step:0.1},
                // 「对调」不是一条能拧的数，是【把元件原地调个头】——所以它和
                // 量程一样走按钮（t:'flip'），走的是 editor.flipComp()，
                // 由它同时翻 params.flip 和交换挂在元件上的导线端点。
                {k:'flip', t:'flip', label:'极性'}],
    switch:    [{k:'closed', t:'check', label:'闭合'}],
    // ── 单刀双掷开关 ──────────────────────────────────────────
    // 它没有「断开」这一档：刀片永远搭在某一侧，面板上就是「掷 1 / 掷 2」
    // 两个互斥的档位（t:'pick' —— 点一下换档，不动导线）。
    // 和电表量程的 t:'tap' 分开：量程那几个按钮点下去是【把导线挪到另一个
    // 柱子上】，会改接线；这里只改一个参数，线一根都不动。
    spdt:      [{k:'throw', t:'pick', label:'刀片',
                 options:[{v:1, label:'掷 1'}, {v:2, label:'掷 2'}]}],
    // ── 学生电源 ──────────────────────────────────────────────
    // 一台【输出电压可调】的直流稳压源。键仍叫 emf（内核 describeComponent
    // 读的就是它，学生电源和干电池共用同一条电压源支路），但标签写「输出电压」
    // —— 面板上印的是给人看的字，键是内核语义，两者不必同名。
    //   范围 3~36V / 步进 0.5：面板旋钮上印的 12 档（3 / 6 / 9 … 36）都在里面，
    //   0.5V 的步进够把灯泡从暗调到亮；再细没有意义（真旋钮也拧不出 0.1V 的
    //   重复精度）。⚠️ 改这里的 min/max 必须同步改 circuit-draw 的
    //   PSU.VMIN / PSU.VMAX —— 刻度盘上的数字和旋钮能拧到的范围是同一条线。
    //   内阻默认 0（稳压源），但这一格留着：把它调大，就能看见「接上负载以后
    //   输出电压掉下去」——「电源有内阻」这个概念的实物入口。
    power:     [{k:'emf', t:'range', label:'输出电压', unit:'V', min:3, max:36, step:0.5},
                {k:'rInt', t:'range', label:'内阻', unit:'Ω', min:0, max:2, step:0.1},
                // 面板上那颗方形电源开关的第二个入口。勾选态直接读 params.on
                // （默认 true，见 circuit-core 的 TYPES.power.defaults）——
                // 画布上点一下开关和在这里勾一下，改的是同一个键。
                {k:'on', t:'check', wide:1, label:'电源开关（面板上那颗）'},
                {k:'flip', t:'flip', label:'极性'}],
    // 量程不是拧出来的参数，是「线接在哪个量程柱上」——所以这两个表的量程
    // 走 t:'tap'（点一下把导线挪到那个柱子上），选项和柱号都取自内核的 TYPES，
    // 页面这边不再抄一份量程数值。
    ammeter:   [{k:'range', t:'tap', label:'量程', unit:'A'},
                // 调零三选一（用户 2026-10-17 第 3 点）：默认【已调零】，
                // 老师想讲「不调零读数不可信」就切到「未调零」，也可以选
                // 「随机」—— 每台表建出来的时候掷一次硬币（结果冻在
                // params.zeroed 里，不会一帧一个样）。
                // 键是 zeroMode，真正生效的仍是 zeroed（见内核 TYPES 注释）。
                ZERO_ROW,
                // 数字示数【默认不显示】：真实的指针表就是靠读刻度盘的，
                // 一上来就把数字印在表上，学生练的就不是「读数」而是「抄数字」。
                // 参数面板里可以打开，开了以后表盘下方多一行数字 —— 用来
                // 对照自己读得对不对，或者做练习模式时把答案显出来。
                {k:'showValue', t:'check', wide:1, label:'在表盘上显示读数'}],
    voltmeter: [{k:'range', t:'tap', label:'量程', unit:'V'},
                ZERO_ROW,
                {k:'showValue', t:'check', wide:1, label:'在表盘上显示读数'},
                // 「理想电压表不分流」是课本给初中生的简化模型，但它【不是真的】：
                // 真实电压表有一份很大的内阻，接进电路就会偷走一点点电流。
                // 勾上这一项，表就按 3kΩ 的真实内阻参与求解 —— 接它的两根导线上
                // 会真的流过约 1mA，画成淡红空心箭头（见 drawWire 的 opts.weak），
                // 和主回路的实心红箭头一眼分得开。默认不勾 = 课本的理想模型。
                {k:'weakI', t:'check', wide:1, label:'模拟微弱电流（真实表内阻）'}],
    // ── 灵敏电流计 ────────────────────────────────────────────
    // 满偏【不是】「线接在哪根柱子上」—— 它只有两根柱子（− / +），所以这里
    // 走 t:'pick'（只改参数、一根线都不动），不是电流表那种 t:'tap'。
    // 三档都是实验室里印得出来的规格，刻度数字跟着满偏等比走：
    //   30mA → 印 −30…30（默认，这个沙盒的电源/负载正好用得到）
    //   3mA  → 印 −3…3
    //   30μA → 印 −30…30，单位改成 μA（真表 J0409 就是这一档）
    // 单位由绘制层按满偏自动选（见 circuit-draw 的 galUnitOf），面板这里
    // 只负责把三档摆出来 —— 两处各写一份「多少以下算 μA」迟早差 1000 倍。
    galvanometer: [
                {k:'range', t:'pick', label:'满偏', options:[
                  // 标签写成紧凑的「±30mA」而不是「±30 mA」：参数面板那三个
                  // 按钮是 flex:1，中间加空格在窄面板上会把 μA 那一档折成两行。
                  {v:0.03, label:'±30mA'}, {v:0.003, label:'±3mA'},
                  {v:0.00003, label:'±30μA'}]},
                ZERO_ROW,
                // 内阻：真表几十~上百欧。默认 2Ω 是「看得见但拧不走样」的那个数；
                // 要讲「电表本身也有电阻」就往大拧（最大 50Ω，够把回路电流压下去一半）。
                {k:'rInternal', t:'range', label:'内阻', unit:'Ω', min:0, max:50, step:0.5},
                {k:'showValue', t:'check', wide:1, label:'在表盘上显示读数'}],
    // 变阻器三行：最大阻值 / 滑片位置 / 额定电流。
    // 第三行（用户 2026-11-21）是【规格】，不是工作状态 —— 真实的学生变阻器
    // 铭牌上印的就是「20Ω 2A」，2A 是允许通过的最大电流。把它做成可调的，
    // 老师就能拿一台 0.5A 的变阻器在 3V 电路里当场演示「超过额定电流就烧」，
    // 不用真去烧一台 2A 的（那要 6V 以上、电流才够得着 2A）。
    // 用下拉而不是滑条：规格是【印在牌子上的档位】（1A / 1.5A / 2A…），
    // 没人会把变阻器「拧」成 2.37A；档位还让画布上那块铭牌写得下。
    rheostat:  [{k:'Rmax', t:'range', label:'最大阻值', unit:'Ω', min:5, max:50, step:5},
                {k:'slide', t:'range', label:'滑片位置', unit:'', min:0, max:1, step:0.01},
                // 档位取实验室真发得出来的几个规格（0.5A 那档最少见，但它是
                // 「一节课就能烧给你看」的那一档，所以留着）。
                {k:'Imax', t:'select', label:'额定电流', unit:'A',
                 options:[0.5, 1, 1.5, 2, 3]}],
    // ── 电位器 ────────────────────────────────────────────────
    // 两个旋钮和变阻器是同一对（总阻值 + 滑片位置），但「滑片位置」在画布上
    // 是【转角】而不是横向位移 —— 学生也可以直接拖画面上那根滑片臂。
    // 两条路改的是同一个 params.pos（画布拖动走 editor，滑条走这里）。
    // 步进 0.01 和变阻器一致：面板上的数与画布上臂的角度必须对得上，
    // 一边给 0.42、另一边停在 0.4237 就会被当成两个状态（撤销栈也会多一条）。
    potentiometer: [
                {k:'Rmax', t:'range', label:'最大阻值', unit:'Ω', min:5, max:50, step:5},
                {k:'pos', t:'range', label:'滑片位置', unit:'', min:0, max:1, step:0.01}],
    // ── 电阻箱（人教版 图16-6）────────────────────────────────
    // 四个盘各一行，滑条 0~9 —— 和面板上的四个转盘是同一件事的两个入口
    // （画布上拖转盘 / 这里拖滑条，改的都是同一个 params）。
    // 排列按【千 / 百 / 十 / 个】从上到下，读起来就是一个四位数；面板上那
    // 2×2 的物理位置是照教材摆的，两处顺序不同不要紧 —— 每行都标着倍数。
    // 🔴 别把它做成一根 0~9999 的总阻值滑条：那样「拨盘」这件事就没了，
    //    而学生要练的正是「把四个盘分别拨到 1、2、3、4」。
    resistancebox: [
                {k:'d1000', t:'range', label:'×1k',  unit:'', min:0, max:9, step:1},
                {k:'d100',  t:'range', label:'×100', unit:'', min:0, max:9, step:1},
                {k:'d10',   t:'range', label:'×10',  unit:'', min:0, max:9, step:1},
                {k:'d1',    t:'range', label:'×1',   unit:'', min:0, max:9, step:1}],
    // ── 插入式电阻箱（插塞式，J2360）──────────────────────────
    // 五个插塞各一行，两档互斥：【插着】= 这段丝被短接、【拔出】= 这段丝接入。
    // 走 t:'pick' 而不是 t:'check'：勾选框说不清「勾上到底是插着还是拔着」，
    // 而这件器材的全部操作就是这两档 —— 把两档都写出来，学生不用猜。
    // 画布上直接拔插头是同一个参数（见 circuit-editor 的 plugDrag），两条路
    // 改的是同一个键，不存在两份真值。
    // 🔴 别做成一根「总阻值」滑条：那样「拔哪个插头」这件事就没了，而学生
    //    要练的正是「拔出 4Ω 和 2Ω 两个插头 = 6Ω」这种组合。
    plugbox: [
                {k:'p1', t:'pick', label:'① 6Ω', options:[
                  {v:0, label:'插着'}, {v:1, label:'拔出'}]},
                {k:'p2', t:'pick', label:'② 6Ω', options:[
                  {v:0, label:'插着'}, {v:1, label:'拔出'}]},
                {k:'p3', t:'pick', label:'③ 4Ω', options:[
                  {v:0, label:'插着'}, {v:1, label:'拔出'}]},
                {k:'p4', t:'pick', label:'④ 4Ω', options:[
                  {v:0, label:'插着'}, {v:1, label:'拔出'}]},
                {k:'p5', t:'pick', label:'⑤ 2Ω', options:[
                  {v:0, label:'插着'}, {v:1, label:'拔出'}]}],
    // ── 焦耳定律演示器（图18.4-2 / 18.4-3）────────────────────
    // 只有两个阻值可调，而且是【下拉】不是滑条：课本上做的是「5Ω 与 10Ω 比」
    // （同电流、比电阻）和「5Ω 与 5Ω 比」（同电阻、比电流），给滑条反而让
    // 学生以为「想让哪边热就把哪边调大」—— 那就不是焦耳定律了。
    // 两个容器各自独立，画布上各自两根接线柱（甲 = 端子 0/1，乙 = 2/3）。
    // 第 3 项是乙容器【盒外并联丝】：两条支路分别显示电流，盒外丝只分流，
    // 它的产热不进入乙盒。五档与内核 JOULE_R_CHOICES 保持一致；0 = 不装。
    // 用 labels 而不是 unit：0 那一项要写「不装」，不能印成「不装Ω」。
    joule: [
                {k:'R1', t:'select', label:'甲 电阻', unit:'Ω',
                 options:[5, 10, 15, 20, 25]},
                {k:'R2', t:'select', label:'乙 电阻', unit:'Ω',
                 options:[5, 10, 15, 20, 25]},
                {k:'R2b', t:'select', label:'乙 盒外并丝',
                 options:[0, 5, 10, 15, 20, 25],
                 labels:{0:'不装', 5:'5Ω', 10:'10Ω', 15:'15Ω', 20:'20Ω', 25:'25Ω'}}],
    // ── 焦耳定律演示器（量热瓶，图18.4-1）────────────────────
    // 只有一个可调量：瓶里那段电阻丝的阻值。给【滑条】而不是下拉，
    // 因为这里要的是「换一段不同阻值的丝，看温度升到几度」—— 连续可调
    // 才看得出「阻值越大升得越高」是一条单调关系，而不是三个孤立的数据点。
    calorimeter: [{k:'R', t:'range', label:'电阻丝', unit:'Ω',
                   min:1, max:50, step:1}],
    // ── 磁场对通电导线的作用（图17.4-1）────────────────────
    // 三个可调量，正好对上课本那句话里的三个自变量：
    //   · 磁极：对调 N / S ——「受力的方向跟磁场的方向有关」；
    //   · 磁场：弱 / 中 / 强 ——「磁场越强，力越大」；
    //   · 电阻：导体棒自身的阻值 —— 串上滑动变阻器以外，这里也能直接改
    //     「棒里有多大电流」，「电流越大，力越大」。
    // 磁极给【下拉】而不是一个「对调」按钮：按钮只表达「变了一下」，
    // 下拉能同时告诉学生【现在是哪一极在上】—— 学生对调完最想确认的就是这个。
    ampforce: [
      {k:'poles', t:'select', label:'磁极', options:['NS','SN'],
       labels:{NS:'N 在上 · S 在下', SN:'S 在上 · N 在下'}},
      {k:'B', t:'select', label:'磁场', options:['weak','mid','strong'],
       labels:{weak:'弱（0.1T）', mid:'中（0.2T）', strong:'强（0.4T）'}},
      {k:'R', t:'range', label:'导体棒', unit:'Ω', min:0.5, max:10, step:0.5}],
    // 电磁感应：同一副磁铁硬件，但多两个【驱动棒运动】的操作量。
    //   motion = 停 / 向左 / 向右：棒不动就没有感应电流，这是本实验的对照态；
    //   speed  = 切割速率 m/s：越快 E=B·L·v 越大，指针偏得越多。
    // 磁极 / 磁场 / 棒阻与 ampforce 共用同一组旋钮，口径一致。
    induction: [
      {k:'poles', t:'select', label:'磁极', options:['NS','SN'],
       labels:{NS:'N 在上 · S 在下', SN:'S 在上 · N 在下'}},
      {k:'B', t:'select', label:'磁场', options:['weak','mid','strong'],
       labels:{weak:'弱（0.1T）', mid:'中（0.2T）', strong:'强（0.4T）'}},
      {k:'motion', t:'select', label:'棒运动', options:['stop','left','right','up','down'],
       labels:{stop:'静止（不切割）', left:'向左（切割）', right:'向右（切割）',
               up:'向上（顺磁感线）', down:'向下（顺磁感线）'}},
      {k:'speed', t:'range', label:'速率', unit:'m/s', min:0.2, max:2, step:0.1},
      {k:'R', t:'range', label:'导体棒', unit:'Ω', min:0.5, max:10, step:0.5}],
    // 灯泡多一个【单独的选项】：灯丝电阻随温度升高而增大。
    //   勾上（默认）= 真灯泡，R 随自身功率变，小电压下 R 掉到 1Ω 出头；
    //   取消 = 当定值电阻，R 恒为额定电阻 U额²/P额（课本「不计温度影响」那一步）。
    // 这一行是整句话的标签，比「额定电压」长得多，68px 的标签栏装不下（会挤成
    // 两行把勾选框顶偏），所以走 wide：标签占满剩余宽度，勾选框贴右边。
    //
    // ★ 2026-10-16 用户第 5 点：滑条「不太方便」—— 所以最上面加一行
    //   【常用规格】按钮（t:'preset'，点一下同时写 ratedV + ratedW），
    //   滑条一根不动地留着（要细调还是它）。
    //   三个规格都是初中实验室里真的发得出来的小灯泡：
    //     2.5V 0.75W（0.3A）—— 最常见的那只，测小灯泡电功率就用它
    //     3.8V 1.1W（0.3A）—— 手电筒灯泡
    //     1.5V 0.3W（0.2A）—— 一节干电池就能点亮的小电珠
    //   ⚠️ 按钮上只印「电压 / 功率」两行，不写电流：面板宽度只够三个按钮
    //      各占 58px，再塞一个数就挤成一团。电流写在 title 里（悬停可见）。
    //   ⚠️ ratedV 的滑条步进从 0.5 收到 0.1：3.8V 不是 0.5 的整数倍，步进
    //      还留 0.5 的话，按下 3.8V 那个按钮之后滑条会停在 4.0，和旁边的
    //      数字自相矛盾。
    bulb:      [{k:'preset', t:'preset', label:'常用规格', options:[
                  {label:'2.5V', sub:'0.75W', title:'2.5V 0.75W（0.3A）—— 实验室最常见的小灯泡',
                   set:{ratedV:2.5, ratedW:0.75}},
                  {label:'3.8V', sub:'1.1W', title:'3.8V 1.1W（0.3A）—— 手电筒灯泡',
                   set:{ratedV:3.8, ratedW:1.1}},
                  {label:'1.5V', sub:'0.3W', title:'1.5V 0.3W（0.2A）—— 一节干电池就能点亮的小电珠',
                   set:{ratedV:1.5, ratedW:0.3}}]},
                {k:'ratedV', t:'range', label:'额定电压', unit:'V', min:1.5, max:6, step:0.1},
                {k:'ratedW', t:'range', label:'额定功率', unit:'W', min:0.2, max:3, step:0.1},
                {k:'tempDependent', t:'check', wide:1, label:'灯丝电阻随温度升高而增大'},
                // 2026-10-29 用户加的一项：把灯丝温度【显示在灯泡上方】。
                // 放在「电阻随温度变」下面是有意的 —— 两个勾一起打，画面上就是
                // 「温度涨 → 电阻涨」这一对因果；只勾上面那个，学生只看到 R 变了
                // 却不知道为什么；只勾这个，能看到温度却看不到电阻跟着动。
                {k:'showTemp', t:'check', wide:1, label:'显示灯丝温度（灯泡上方）'}],
    // ── 恒温箱（灯丝温度被箱体钳住的小灯泡）────────────────────
    // 第一行就是【设定温度 4 档】（用户 2026-11-07）：这是这件器材唯一
    // 真正要动手调的量，排在铭牌前面。用互斥按钮而不是滑条 —— 4 个
    // 离散档位才方便「同一档里扫电压、换一档再扫一遍」，拧滑条出来的
    // 连续值反而没法把两组数据摆在一起比。
    //   · 每一档内部：温度不动 ⇒ R 不动 ⇒ I 与 U 成正比；
    //   · 档与档之间：R 按钨丝那条 R ∝ T^1.2 变，温度越高电阻越大。
    // 两层结论分得开，正是控制变量法要的样子。
    // 🔴 不给 tempDependent 那个勾选框：这箱子凭什么不变，是它的定义，
    //    不是给学生来回勾的开关。
    thermobox: [{k:'boxT', t:'pick', label:'设定温度（4 档）',
                 dflt:1385, options:BOX_T_STEPS},
                {k:'preset', t:'preset', label:'常用规格', options:[
                  {label:'2.5V', sub:'0.75W', title:'2.5V 0.75W（0.3A）—— 实验室最常见的小灯泡',
                   set:{ratedV:2.5, ratedW:0.75}},
                  {label:'3.8V', sub:'1.1W', title:'3.8V 1.1W（0.3A）—— 手电筒灯泡',
                   set:{ratedV:3.8, ratedW:1.1}},
                  {label:'1.5V', sub:'0.3W', title:'1.5V 0.3W（0.2A）—— 一节干电池就能点亮的小电珠',
                   set:{ratedV:1.5, ratedW:0.3}}]},
                {k:'ratedV', t:'range', label:'额定电压', unit:'V', min:1.5, max:6, step:0.1},
                {k:'ratedW', t:'range', label:'额定功率', unit:'W', min:0.2, max:3, step:0.1}],
    // 二极管的「颜色」不是一个装饰参数，它就是规格本身：换一根管子等于换一个
    // 正向压降。所以下拉框里把压降一起写出来（labels），学生换到蓝管时看得见
    // 「3.1V」这个数 —— 再看一眼电源只有 3V，就知道为什么它不亮。
    led:       [{k:'color', t:'select', label:'颜色',
                 options:['red','green','blue'],
                 labels:{red:'红色 1.8V', green:'绿色 2.1V', blue:'蓝色 3.1V'}},
                {k:'flip', t:'flip', label:'极性'}],
    // 电动机的三项都是【铭牌上印得出来的数】：线圈电阻、空载电流、转速常数。
    // 空载电流单独给一格，是因为「转起来电流反而很小」这件事全看它 ——
    // 学生把它调大调小，再对照堵转那一挡，这条规律就自己浮出来了。
    motor:     [{k:'Rcoil', t:'range', label:'线圈电阻', unit:'Ω', min:1, max:12, step:0.5},
                {k:'noLoadI', t:'range', label:'空载电流', unit:'A', min:0.02, max:0.1, step:0.01},
                {k:'rpmPerV', t:'range', label:'转速常数', unit:'转/V', min:300, max:1400, step:100},
                {k:'stall', t:'check', wide:1, label:'卡住转子（堵转）'},
                {k:'flip', t:'flip', label:'极性'}],
    // 电铃只有两个旋钮，但它们正好就是「电磁铁磁性强弱跟什么有关」的两个答案：
    // 电流（由线圈电阻和电压定）与匝数。调小任何一个，磁动势掉到吸合线以下，
    // 衔铁就吸不动、铃不响了。
    bell:      [{k:'Rcoil', t:'range', label:'线圈电阻', unit:'Ω', min:5, max:60, step:5},
                {k:'turns', t:'range', label:'线圈匝数', unit:'匝', min:200, max:1200, step:100}],
  };
  // 器材盒卡片上的名字。**只有卡片放不下的才需要在这里给一个短的**：
  // 卡片宽度 = 图示宽度 76px，11px 的字一行最多 6 个汉字 ——
  // 「焦耳定律（量热瓶）」这种 9 个字的会向两边溢出到卡片外面。
  // 其余器材照旧用 TYPE_LABEL（两处各写一份会漂移，所以这里只列例外）。
  var PAL_NAME = {
    joule: 'U形管演示器',
    calorimeter: '量热瓶演示器',
    // 磁场对通电导线的作用：卡片上放不下全名，缩成「磁场对电流」+
    // 悬停 title 带全名（和恒温箱同一个办法）。
    ampforce: '通电导线·磁场',
    // 电磁感应：卡片短名「磁生电·导体棒」，悬停 title 带全名。
    induction: '磁生电·导体棒',
    // 恒温箱：卡片上只放得下「恒温箱」三个字，全名（含「内置小灯泡」）
    // 在 TYPE_LABEL 里，卡片悬停时的 title 会把它带出来。
    thermobox: '恒温箱',
  };
  var TYPE_LABEL = {battery:'电源', resistor:'定值电阻', switch:'开关',
    // 敏感电阻：教材上这一组叫「敏感电阻」（光敏 / 热敏 / 压敏 / 气敏 / 湿敏）。
    // 器材盒里只有一格，六种探头靠参数面板的「种类」换 —— 名字用【总称】，
    // 卡片上才写得下（6 个汉字的宽度上限）。
    sensor:'敏感电阻',
    ammeter:'电流表', voltmeter:'电压表', rheostat:'滑动变阻器', bulb:'小灯泡',
    led:'发光二极管', motor:'电动机', bell:'电铃', power:'学生电源',
    // 灵敏电流计：刻度零点在正中、能双向偏转的那只表（J0409）。
    // 名字照教材写全称，不缩成「电流计」——「灵敏」两个字正是它和电流表的
    // 全部区别：满偏只有几十毫安，用来测微弱电流 / 看电流方向。
    galvanometer:'灵敏电流计',
    // 单刀双掷开关：教材上它出现在「楼梯开关」那道题里（楼上楼下各一只，
    // 任何一只都能点亮 / 熄灭同一盏灯）。名字照教材写全称，不缩成「双掷开关」。
    spdt:'单刀双掷开关',
    // 导体板：探究电阻的影响因素那块实验板（R = ρ·L/S）。
    plate:'导体板',
    // 电阻示教板：四根现成的电阻丝，换一根只要挪两根导线（不用拧滑条）。
    rheoboard:'电阻示教板',
    // 电位器：三根引出线 a / b / c，转柄改滑片位置（人教版 16.4 最后一件器材）。
    // 名字就用课本上的叫法，不写成「可变电阻器」—— 课本上这两个名字指两件器材。
    potentiometer:'电位器',
    // 电阻箱：四个拨盘、两个接线柱（图16-6）。名字照课本。
    resistancebox:'电阻箱',
    // 插入式电阻箱：五个插塞、一条铜排（J2360）。名字照课本写全称 ——
    // 「插入式」三个字正是它和上面那只旋盘式电阻箱的全部区别，
    // 缩成「电阻箱」的话器材盒里会出现两张同名卡片。
    plugbox:'插入式电阻箱',
    // 焦耳定律演示器：两个密闭容器 + U 形管压力计（图18.4-2 / 18.4-3）。
    joule:'焦耳定律（U形管）',
    // 量热瓶：和上面那台是【两件不同的器材】，名字必须分开，否则器材盒里
    // 会出现两张一模一样的卡片（学生根本不知道该拖哪一张）。
    calorimeter:'焦耳定律（量热瓶）',
    // 磁场对通电导线的作用：电路图里就是一段导体（一条 R 支路），
    // 名字写全，学生一看就知道这条支路接的是哪件器材。
    ampforce:'磁场对通电导线的作用',
    induction:'电磁感应（磁生电）',
    // 铅笔芯：课本图 16.4-1 那根自动铅笔芯。名字就用课本上的叫法。
    pencil:'铅笔芯',
    // 恒温箱：灯泡装在恒温箱里，箱体把灯丝温度钳住 ⇒ 电阻不随电压变。
    // 名字里带「内置小灯泡」不是因为长，是因为器材盒里同时摆着「小灯泡」——
    // 少了这三个字，学生不知道箱子里到底有没有灯。
    thermobox:'恒温箱（内置小灯泡）'};

  // 无极性元件的电流/电压要显示大小，不能显示符号。
  // 内核里 rec.i 记的是「从 0 号端子流向 1 号端子」，而 0 号端子在元件的哪一侧
  // 只是绘制时的朝向——电阻转 180° 接进回路还是同一个电阻。直接把带符号的
  // 数印出来，串联回路里的开关就会显示 −0.1000A，学生只会以为电路接反了。
  // 只有极性本身就承载信息的元件（电表接反要报错、电源充电放电是两回事、
  // 二极管和电动机接反是「不导电」和「反转」两件不同的事）才带符号。
  var POLAR = {ammeter:1, voltmeter:1, battery:1, led:1, motor:1, power:1,
    // 灵敏电流计必须带符号：中心零的表，正负就是指针偏向哪一边。
    // 取绝对值会把「向左偏 18mA」印成「18mA」——那正是它最该教的反向偏转。
    galvanometer:1};

  // ── 读数的小数位 ────────────────────────────────────────────
  // 额定 / 温度这类【器材参数】仍用 num1（一位小数）：学生看的是「5.0Ω」。
  // 但 I / U / P 三列是同一组物理量的三个侧面，必须能互相核对：
  //     R = U / I      P = U · I
  // 以前全用一位小数，0.333A 印成 0.3A、1.667V 印成 1.7V，学生拿印出来的
  // 两个数一乘就得到 0.5W，而功率列印的却是 0.6W —— 三个数各自都没错，
  // 合在一起却「对不上」。这不是物理算错，是【显示精度把关系切断了】。
  // 现在 I / U / P 统一走 numSig（3 位有效数字），同一行的乘除关系在
  // 显示精度内成立；num1 留给「阻值、温度、设定值」这些不需要互相反算的量。
  function num1(v){
    var x = +v;
    if (!isFinite(x)) return '—';
    var s = x.toFixed(1);
    if (x !== 0 && parseFloat(s) === 0) {
      s = x.toFixed(2);
      if (parseFloat(s) === 0) s = x.toFixed(3);
    }
    return s;
  }

  // 3 位有效数字，给 I / U / P 三列共用。
  // 为什么不是固定两位小数：0.0149A（1.5V 电源带 100Ω）固定两位会印成
  // 0.01A，再拿 1.49V / 0.01A 去验算就得到 149Ω，而这一行明明写着 100Ω。
  // 有效数字随数量级走，小电流也保得住同一个比例精度：
  //   0.333 / 1.67 / 0.556、0.0149 / 1.49 / 0.0223。
  // 末尾多余的 0 去掉；整数保留一位小数（3 → 3.0），和原来的读数习惯一致。
  function numSig(v){
    var x = +v;
    if (!isFinite(x)) return '—';
    if (x === 0) return '0.0';
    var a = Math.abs(x);
    var dec = Math.max(0, Math.min(8, 3 - Math.floor(Math.log10(a)) - 1));
    var s = x.toFixed(dec);
    // 3 位有效数字还不够把「本该不是 0」的数印出来（比如 1×10⁻⁹）时，
    // 往下补位；补到 10 位仍为 0，就交给科学记数法，绝不印成 0.0 说假话。
    if (parseFloat(s) === 0) {
      dec = Math.min(10, dec + 1);
      s = x.toFixed(dec);
      if (parseFloat(s) === 0) return x.toExponential(2);
    }
    if (s.indexOf('.') >= 0) {
      s = s.replace(/0+$/, '');
      if (s.charAt(s.length - 1) === '.') s += '0';
    } else {
      s += '.0';
    }
    return s;
  }

  // 电流表的读数原先用两位小数（0.6A 量程分度值 0.02A）。现在也走 numSig，
  // 不是为了更准，而是为了和同一行其它元件的电流【用同一种精度】——
  // 一只表印 0.33A、旁边电阻印 0.3A，学生会以为两个数说的不是同一件事。
  function num2(v){
    var x = +v;
    if (!isFinite(x)) return '—';
    var s = x.toFixed(2);
    if (x !== 0 && parseFloat(s) === 0) s = x.toFixed(3);
    return s;
  }

  // 电表的示数：未调零时指针偏了 ZERO_OFF×量程，读数得跟着偏 —— 唯一真值在
  // circuit-draw 的 meterIndicated。它没加载时（离屏出图、单文件测试）退回真值。
  function meterShow(c, r){
    var D = G.CircuitDraw;
    if (D && typeof D.meterIndicated === 'function') return D.meterIndicated(c, r);
    return null;
  }
  // 灵敏电流计的读数：满偏只有几十毫安，一位小数会把 18mA 印成「0.0」，
  // 两位小数会把 μA 档印成「0.00」。所以按数量级自动给小数位 ——
  // 最少 3 位（0.018）、μA 档 5 位（0.00002）。符号必须留着（见 POLAR）。
  function galNum(v){
    var x = +v;
    if (!isFinite(x)) return '—';
    if (x === 0) return '0';
    var a = Math.abs(x);
    var d = (a >= 0.01) ? 3 : (a >= 0.001 ? 4 : 5);
    return x.toFixed(d);
  }
  function dispI(c, r){
    var raw = r.i;
    // 电流表那一格印的是【它自己的示数】；电压表的 I 列是流过它的电流，与调零无关。
    if (c.type === 'ammeter') { var m = meterShow(c, r); if (m != null) raw = m; }
    // 灵敏电流计同理：读数带符号（偏转方向），小数位按数量级走。
    // 而且【连单位一起给】（29.412 mA / 18.0 μA）—— 满偏是几十毫安，
    // 只写「0.029」的话学生要在脑子里换算一次才看得出偏了多少；
    // 表盘上印的也是 mA，两处对得上号。
    if (c.type === 'galvanometer') {
      var g = meterShow(c, r); if (g == null) g = r.reading;
      var gu = (G.CircuitCore && G.CircuitCore.galUnitOf)
        ? G.CircuitCore.galUnitOf(r.range || 0.03) : { u: 'mA', k: 1e3 };
      return galNum(g * gu.k) + ' ' + gu.u;
    }
    var s = POLAR[c.type] ? raw : Math.abs(raw);
    var tag = '';
    // 电动机的「反接」要写成「反转」：接反不是接错了线，是转子往反方向转。
    if (r.reversed) tag = '<span class="tag">' + (r.reverseLabel || '反接') + '</span>';
    else if (c.type === 'battery' && r.i < -1e-9) tag = '<span class="tag">充电</span>';
    return numSig(s) + tag;
  }
  function dispU(c, r){
    var raw = r.v;
    if (c.type === 'voltmeter') { var m = meterShow(c, r); if (m != null) raw = m; }
    // 灵敏电流计：U 是它自己两端的分压，没有「方向」可言 —— 符号只对电流
    // （指针偏向哪边）有意义。照 POLAR 印一个负电压，学生会以为哪里接反了。
    if (c.type === 'galvanometer') return numSig(Math.abs(raw));
    return numSig(POLAR[c.type] ? raw : Math.abs(raw));
  }

  // 功率列。P 必须和同一行的 U、I 能对上：P = U·I。
  // 焦耳演示器是唯一的例外 —— 一行里装着两个独立容器，R 列写「5 / 10」，
  // P 列也必须写「甲 / 乙」两组数；只印一个总功率，学生会拿它去乘那一行的
  // 单边 U、I，怎么算都对不上。
  function dispP(c, r){
    if (!r) return '—';
    if (c.type === 'joule') {
      var jb = r.boxes || [];
      if (!jb.length) return numSig(Math.abs(r.p));
      // 用各自主丝上的 p（= 该盒 U·I），不用 pTotal：pTotal 还把盒外并丝
      // 那一路算进来了，拿它去乘表里单边 U、I 会多出一块，又成了「对不上」。
      return jb.map(function (b) {
        return numSig(Math.abs(b.p));
      }).join(' / ');
    }
    return numSig(Math.abs(r.p));
  }
  // 表格里的 R 一列。开关按通断写 0/∞，变阻器写【实际接入】的那一段，
  // 其余按求解出来的等效电阻写；解不出来（断路、被烧掉）写破折号。
  // 侧栏表格和点元件弹出的浮层共用一份 —— 两处各写一套的话，迟早有一处
  // 会把开关的 ∞ 写成 NaN。
  // 敏感电阻阻值的显示：按量级换单位。
  //   ≥100kΩ → 整数    (300kΩ)
  //   ≥10kΩ  → 一位    (32.0kΩ → 32kΩ，去尾零)
  //   ≥1kΩ   → 一位    (1.4kΩ)
  //   <1kΩ   → Ω        (348Ω / 82.8Ω / 0.8Ω)
  // 🔴 这里的单位是【显示层】的，不参与计算：求解器里 rec.R 永远是纯数（Ω）。
  //    两处各写一套换算的话，读数框写 300kΩ、表格里写 300000.0，学生会当
  //    成两个数。
  function sensorRText(R) {
    var v = +R;
    if (!isFinite(v) || v <= 0) return '—';
    function trim1(x) { var s = x.toFixed(1); return s.replace(/\.0$/, ''); }
    if (v >= 1e6) return trim1(v / 1e6) + 'MΩ';
    if (v >= 1e5) return Math.round(v / 1e3) + 'kΩ';
    if (v >= 1e3) return trim1(v / 1e3) + 'kΩ';
    if (v >= 100) return Math.round(v) + 'Ω';
    if (v >= 10) return trim1(v) + 'Ω';
    return v.toFixed(2).replace(/0$/, '') + 'Ω';
  }

  function fmtR(c, r){
    if (c.type === 'switch') return r.closed ? '0' : '∞';
    // 单刀双掷开关：刀片永远搭在某一侧 ⇒ 恒为 0Ω（它没有「断开」这一档，
    // 所以这里不能写成 r.closed ? '0' : '∞' 再复用上一行）。
    if (c.type === 'spdt') return '0';
    if (c.type === 'rheostat') return r.rUsed == null ? '∞' : num1(r.rUsed);
    // 电阻箱：四个盘相加一定是整数（0~9999），印「1234.0」会让学生以为
    // 它还能拨出小数 —— 而「跳档」正是它和滑动变阻器的分别。
    if (c.type === 'resistancebox') {
      return r.R == null ? '—' : String(Math.round(r.R));
    }
    // 插入式电阻箱：五段丝都是整数欧，加起来也一定是整数（0/2/4/6/8/…/22）。
    // 印「8.0」会让学生以为它还能调出小数 —— 而「拔一个插头跳一档」正是它
    // 和滑动变阻器的分别（和上面电阻箱那一行同一条规矩）。
    if (c.type === 'plugbox') {
      return r.R == null ? '—' : String(Math.round(r.R));
    }
    // 焦耳定律演示器：这一格要写【两个】阻值（甲 / 乙）—— 这台仪器有两个
    // 互相独立的容器，只写一个数会让学生以为另一个容器不存在。两段阻值都
    // 是整数档（5/10/20），所以照整数印，不带小数。
    if (c.type === 'calorimeter') {
      return r.R == null ? '—' : String(Math.round(r.R));
    }
    // 敏感电阻：阻值横跨五个数量级（几十欧到几百千欧），一律按 num1 印的话
    // 读数框里会出现「300000.0」这种挤不下、也读不出量感的数。按量级换单位
    //（<1k 用 Ω、1k~1M 用 kΩ、≥1M 用 MΩ），和真实万用表读数一个路子。
    if (c.type === 'sensor') return sensorRText(r.R);
    if (c.type === 'joule') {
      var jb = r.boxes || [];
      if (!jb.length) return '—';
      var fmtJ = function (v) {
        return (Math.abs(v - Math.round(v)) < 1e-9) ? String(Math.round(v)) : num1(v);
      };
      var jp = c.params || {};
      return jb.map(function (b) {
        // 乙盒内主丝与盒外并丝：印「10并20」，等效值只用于电学计算。
        if (b.par && b.R2b > 0) {
          var m = +jp.R2;
          if (!(isFinite(m) && m > 0)) m = 10;
          return fmtJ(m) + '并' + fmtJ(b.R2b);
        }
        return fmtJ(b.R);
      }).join(' / ');
    }
    return r.R == null ? '—' : num1(r.R);
  }

  function pval(c, k){
    if (c.params && c.params[k] != null) return c.params[k];
    // 电压表的「模拟微弱电流」不是一个独立参数，它就是【rInternal 有没有值】。
    // 单独存一份布尔量的话，两者迟早对不上：撤销栈、存档往返、预设电路各自
    // 只恢复其中一个，于是面板上勾着、求解器里还是理想表（或者反过来）——
    // 而画面上「有没有微弱电流」全看 rInternal，勾选框就成了一个说谎的控件。
    if (k === 'weakI') return !!(c.params && c.params.rInternal > 0);
    var d = core().defaultParams(c.type);
    return d[k];
  }

  return {
    PARAM_UI: PARAM_UI,
    // 恒温箱 4 档温度：画布上「点数码屏换档」和验收脚本从这里取同一份档位表。
    BOX_T_STEPS: BOX_T_STEPS,
    TYPE_LABEL: TYPE_LABEL,
    PAL_NAME: PAL_NAME,   // 器材盒卡片用的短名（只有放不下的才在里面）
    POLAR: POLAR,
    num1: num1,
    num2: num2,
    numSig: numSig,
    dispP: dispP,
    // galNum —— 灵敏电流计读数的小数位（按数量级自适应，见上面那段）。
    // 页面的大读数牌也用它：表盘上的数字和侧栏表必须是同一套规则。
    galNum: galNum,
    dispI: dispI,
    dispU: dispU,
    fmtR: fmtR,
    // 敏感电阻的阻值显示（按量级换单位）。页面读数框、侧栏表格、放大镜共用
    // 这一份 —— 各写一套的话，同一个 300kΩ 会印成三种样子。
    sensorRText: sensorRText,
    pval: pval,
    version: '1.2.0',
  };
});
