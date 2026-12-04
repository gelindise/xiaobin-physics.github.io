# phyphox 对标与传感器实验开发路线图

> 目的：把 phyphox 的实验清单研究透，筛出**只和初中物理紧密相关**的部分，再按"我们网站（Web）能不能做、做起来多难"排成施工顺序。
> 结论先说：phyphox 一共 **35 个实验**，真正能搬到网页、且初中物理用得上的只有 **9 个**；其中 **磁力计、气压计、光敏、接近传感器四类实验整类搬不过来**（浏览器没有 API），这是硬墙，不是技术难度问题。

---

## 一、phyphox 到底有什么（官方清单，35 项）

按 phyphox 官网实验页（phyphox.org/experiment）逐页抓取，分类照官方：Raw data（原始传感器）/ Tools（工具）/ Acoustics（声学）/ Mechanics（力学）/ Everyday life / fun。

**原始传感器（7）**
Acceleration (with g)｜Acceleration (without g)｜Gyroscope｜Magnetic field｜Light｜Pressure｜Location (GPS)

**工具（8）**
Acceleration Spectrum｜Acoustic Stopwatch｜Inclination｜Magnetic ruler｜Magnetic Spectrum｜Motion stopwatch｜Optical stopwatch｜Proximity stopwatch

**声学（9）**
Audio Amplitude｜Audio Autocorrelation｜Audio Scope｜Audio Spectrum｜Doppler effect｜Frequency history｜Sonar｜Speed of sound｜Tone generator

**力学（10）**
(In)elastic collision｜Centrifugal acceleration｜Free fall (acoustic detection)｜Free fall (magnetic detection)｜Linear acceleration on an air track｜Pendulum｜Roll｜Spring｜Pressure in a bag｜Elevator

**其他（1）**
Xmas receiver（彩蛋，双音编码解图）

它所依赖的传感器一共 7 类：加速度计、陀螺仪、磁力计、气压计、麦克风、扬声器、光敏（+ 接近传感器、GPS）。

---

## 二、能不能搬到网页：四道关

| 传感器 | phyphox 能读 | 网页能不能读 | 说明 |
|---|---|---|---|
| **麦克风** | ✅ | ✅ **完全可用** | Web Audio + AudioWorklet，采样率 48 kHz，我们已经在用 |
| **扬声器** | ✅ | ✅ 可用 | 声源发生器已上线 |
| **摄像头** | phyphox 不用 | ✅ 可用（但自动曝光会捣乱） | 可做"光强计""视频测周期"，要额外处理曝光 |
| **加速度计 / 陀螺仪** | ✅ | ✅ **仅手机 + 仅 https + iOS 要点按钮授权** | `devicemotion` / `deviceorientation`；iOS 14.5+ 需 `DeviceMotionEvent.requestPermission()` 且必须由用户手势触发；电脑没有这硬件 |
| **GPS** | ✅ | ✅ 可用但精度差 | 网页只能拿经纬度与速度，室内没信号 |
| **磁力计** | ✅ | ❌ **不可用** | `Magnetometer` 在所有主流浏览器都关着/不支持（MDN：Chrome Android 不支持、Safari 不支持） |
| **气压计** | ✅ | ❌ **不可用** | 没有对应的 Web API |
| **光敏传感器** | ✅ | ❌ **不可用** | `AmbientLightSensor` 仅在 Chromium 实验开关后，实际不可用 |
| **接近传感器** | ✅ | ❌ **不可用** | 无 Web API |

**这一条决定了筛法**：phyphox 里所有靠磁力计、气压计、光敏、接近传感器的实验（8 个 + 2 个工具）在网页上**做不出来**，跟我们做得好不好无关。所以"照着 phyphox 全搬"是走不通的，只能搬麦克风 + 摄像头 + 运动传感器这些路。

---

## 三、筛完的结果：9 个值得做（按难度升序）

难度用 ★ 表示：★=半天内、★★=一天、★★★=两三天要调算法、★★★★=要专门立项。

| # | 实验（phyphox 原名） | 对应初中知识点 | 传感器 | 难度 | 归属 |
|---|---|---|---|---|---|
| 1 | **Audio Scope 声学示波器** ✅已上线 | 声音的波形、响度/音调/音色三要素、噪声 | 麦克风 | ★ | 免费 |
| 2 | **Frequency history 音高曲线** ✅已上线 | 音调由频率决定（唱歌滑音、水瓶琴、尺子伸出长度） | 麦克风 | ★ | 免费 |
| 3 | **Acoustic Stopwatch 声学秒表** ✅已上线 | 时间的测量、反应的快慢、为 4/5 打底 | 麦克风 | ★★ | 免费 |
| 4 | **Speed of sound 声速测量** | 声速与介质、温度 | 麦克风 | ★★ | 免费（回声台已覆盖一半） |
| 5 | **Free fall (acoustic) 自由落体测 g** | 速度、重力、g≈9.8 | 麦克风 | ★★ | VIP |
| 6 | **Doppler effect 多普勒** | 声音的频率随声源运动改变（拓展/衔接高中） | 麦克风 | ★★ | VIP |
| 7 | **(In)elastic collision 弹跳球能量损失** | 机械能的转化与损失 | 麦克风 | ★★★ | VIP |
| 8 | **Inclination 倾角仪 + 摩擦因数** | 摩擦力、斜面、二力平衡 | 加速度计（手机） | ★★★ | VIP |
| 9 | **Sonar 声呐** | 回声测距、声传递信息 | 麦克风+扬声器 | ★★★★ | VIP（已定：单独一期） |

**已经做完、不用再排的**：Audio Amplitude（→《声音测量仪表盘》声级计）、Audio Spectrum + Audio Autocorrelation（→ 主频仪）、Tone generator（→ 声源发生器）、Sonar 的拍手版（→《回声测距实测台》，主动超声版教室不成立，已论证过）。

---

## 四、不做的，以及为什么（免得以后反复讨论）

| 实验 | 不做的原因 |
|---|---|
| Magnetic field / Magnetic ruler / Magnetic Spectrum / Free fall (magnetic) / Linear acceleration on an air track | **磁力计无 Web API**，整类做不了 |
| Pressure / Pressure in a bag / Elevator | **气压计无 Web API** |
| Light / Optical stopwatch / Proximity stopwatch | **光敏、接近传感器无 Web API**；摄像头能替代一部分，但课堂稳定性差，暂时不做 |
| Centrifugal acceleration / Acceleration Spectrum | 向心加速度、加速度频谱是高中内容，**初中不考** |
| Roll / Gyroscope / Acceleration (with/without g) | 原始数据页偏"传感器说明书"，初中用不上；Roll 在 iOS 上 phyphox 自己都下架了 |
| Pendulum / Spring | 单摆、弹簧振子周期要手机运动传感器，且沪科版初中不做定量测 g；**等第 8 项（倾角仪）那套手机端框架打通后再考虑** |
| Xmas receiver | 彩蛋，与教学无关 |

> 补充：GPS 测速（Location）技术上可行、也能讲"速度"，但教室室内没信号、精度 5~10 m，课堂上不好用，暂不排。

---

## 五、施工顺序（按难度，也是按依赖关系）

**第一批（纯麦克风，无权限门槛，一天一个）**
1. ~~声学示波器~~ ✅ **已上线（2026-12-04）** —— 站里原先没有真正的示波器（仪表盘只有电平和频谱）。现为《声学示波器.html》：0.5~10 ms/格 时基、触发电平可拧、不触发/触发对比、定格、⚡ 抓拍（1.4 s 历史缓冲，专门救拍手那种几十毫秒的瞬态）、周期与频率读数、四张随堂任务卡。端到端 16 项全绿。
2. ~~音高曲线~~ ✅ **已上线（2026-12-04）** —— 《音高曲线.html》：蓝线基频 + 黄线最响成分双曲线，打点记录表自动算"差几倍"，四个八度键盘随音高点亮。端到端 21 项全绿。
3. ~~声学秒表~~ ✅ **已上线（2026-12-04）** —— 《声学秒表.html》：采样级起振检测（0.021 ms/采样），单次计时 + 连续触发 + 反应大挑战。算法抽在 `tools/sensor_lab/onset.js`，页面内联副本逐字节一致（测试会比对）；离线校验 10 项、端到端 18 项全绿。

**第二批（复用第一批的引擎）**

4. 声速测量 —— 两种法：两手机法（一只拍、一只收）+ 单机拍手回声法（回声台已有，抽成共用）。
5. 自由落体测 g —— 靠声学秒表：拍手一声、落地一声，Δt 测出来，h 量出来，重复 5 次算 g。
6. 多普勒 —— 甩动蜂鸣器/吹哨，看音高曲线上下摆动，摆动幅度对应速度。

**第三批（要调算法，值得单独磨）**

7. 弹跳球能量损失 —— 声学秒表的连续触发 + 公式 h = g·t²/8，把"咚、咚、咚"越敲越密画成柱状图，直接就是机械能损失。

**第四批（要上手机端，走一次授权流程）**

8. 倾角仪 + 摩擦因数 —— 手机放斜面，抬到刚要滑，tanθ = μ。这一步顺便把 iOS/Android 的传感器授权坑一次性填掉。

**单独一期**

9. 声呐 —— 用户已定：独占一期，不和仪表盘混。

---

## 六、每个实验的教学点与坑（施工前先看）

**1. 声学示波器**
- 教学点：响度看**振幅**、音调看**疏密**、音色看**形状**；不触发时波形会"跑"，这就是示波器为什么要触发。
- 坑：手机麦克风有 AGC，必须显式关掉；不关 AGC 振幅就没有可比性。

**2. 音高曲线**
- 教学点：同一个"啊——"从低到高，曲线爬坡；水瓶水越多，频率越低。
- 坑：人声有谐波，YIN 给基频、FFT 给最强峰，两个读数常常不一致——**不一致本身就是教学点**（仪表盘已经踩过这个坑）。

**3. 声学秒表**（代码在 `tools/sensor_lab/onset.js`）
- 教学点：机器计时的分辨率远高于人的反应（人 0.2 s，机器 1 ms）。
- 坑（都踩过了）：一次拍手会触发多次，必须**去抖 + 最小间隔**；光有最小间隔还不够 ——
  拍手的拖尾长时间停在门限之上，去抖时间一到就会对着拖尾**凭空再报一声**，
  所以判据必须是"**从门限下穿上来**"或"**包络往上冲**"（比 4 ms 均值高 25%）。
  底噪只能按"最低水位"跟踪，写成均值跟踪会被一声拍手顶到 0.3，之后连持续音自己的
  5% 波动都会被当成一声声新拍手。

**4. 声速测量**
- 教学点：v = s / t，两个手机隔 30 m，一只拍一只收；或者拍手看回声（s = v·Δt/2 反解 v）。
- 坑：两只手机不同步，只能靠"同一声"的到达时间差，必须两只都在录音且都听得见同一拍。

**5. 自由落体测 g**
- 教学点：g 不是背下来的 9.8，是自己量出来的。
- 坑：拍手到落地声之间，落体本身要先"启动"；手松开的时刻和拍手时刻不是同一刻，**建议用"手机自由下落、麦克风听落地"**而不是"拍手"。

**6. 多普勒**
- 教学点：靠近时频率变高、远离时变低；曲线上下振荡一个周期 = 甩一圈。
- 坑：甩动时麦克风也在动，风噪会盖住哨声，要把哨子举在麦克风外侧。

**7. 弹跳球能量损失**
- 教学点：每次反弹高度按比例衰减 = 机械能变成声和热。
- 坑：球要在硬地上、麦克风贴近落点；间隔太短时相邻两次会粘连，需要最小间隔约束。

**8. 倾角仪 + 摩擦因数**
- 教学点：抬到刚要滑时的倾角 θ，μ = tanθ；同一物块换接触面，θ 变、μ 变。
- 坑：iOS 必须先点按钮授权（`DeviceMotionEvent.requestPermission`，且必须由用户手势触发）；电脑上没有这个传感器，页面要明确提示"请用手机打开"。

---

## 七、验收标准（沿用现有套路，不另起炉灶）

每做一个页面，都要过这三关，不过不上线：

1. **算法离线校验**：合成已知答案的信号（WAV / 数组），断言读数在容差内（回声台是 8 项断言）。
2. **端到端**：puppeteer 假麦克风 + 真鼠标点击 + headless shell，断言页面读数与交互（仪表盘 15 项、回声台 25 项）。
3. **页面内联算法一致性**：算法若同时存在 `tools/sensor_lab/*.js` 与页面内联，测试必须校验两段逐字节相同。

---

## 八、和现有页面的关系

```
声音测量仪表盘（免费）      声级计 · 主频仪 · 声源发生器     ← Audio Amplitude / Audio Spectrum / Tone generator
回声测距实测台（VIP）       拍手 → 回波清单 → 认领           ← Sonar（拍手版）
声学示波器（免费，已上线）  波形 · 时基 · 触发 · 周期         ← Audio Scope            ✅ 2026-12-04
音高曲线（免费，已上线）    f-t 曲线                       ← Frequency history       ✅ 2026-12-04
声学秒表（免费，已上线）    一次/连续触发计时               ← Acoustic Stopwatch      ✅ 2026-12-04
自由落体测 g（VIP）         拍/落两点计时 → g               ← Free fall (acoustic)
弹跳球能量损失（VIP）       间隔序列 → 高度 → 能量          ← (In)elastic collision
倾角仪·摩擦因数（VIP）      手机放斜面 → μ = tanθ           ← Inclination
声呐（VIP，单独一期）       完整流程 + 回放                ← Sonar
```

*文档随开发推进更新；每上线一个把对应行改成"已上线"。*
