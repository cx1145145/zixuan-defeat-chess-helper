# 《紫瑄的敗北象棋》CG / 场景触发全表

> 从源码逆向整理，每条都标了 `文件:行号`，可核对。
> 版本：v0.9 Playtest

---

## 先看懂经济系统（所有阈值的基准）

`runtime/wager-progression.js:15-20`

| 常量 | 值 | 说明 |
|---|---|---|
| `YUAN_PER_UNIT` | 10 | 存档 1 单位 = ¥10 |
| `START_BALANCE` | 10 | 首轮资金 **¥100** |
| `MIN_STAKE` | 5 | 最低下注 **¥50**（余额不够时可梭哈） |

**加注按钮**：1 次 ±¥100，按住 Ctrl 是 ±¥1000（`wager-presentation.js:31-32, 763-766`）

**破产后新一轮资金**：第 2 轮 **¥300**，第 3 轮起 **¥500**（`wager-progression.js:898`）

---

## 一、下注档位表 —— 所有 CG 的总闸门

`wager-progression.js:20-65`

| 档位 | 最低下注 | **实际 ¥** | AI 等级 | 作弊率 | 兴奋 | 解锁的机制 |
|---|---|---|---|---|---|---|
| tier-1 | 5 | ¥50 | 1 | 0% | 0 | 无 |
| tier-2 | 12 | ¥120 | 1 | 10% | 0 | 无 |
| **tier-3** | 20 | ¥200 | 1 | 14% | 16 | **eventDirector + visionDebuff（从这里开始有事件演出）** |
| tier-4 | 35 | ¥350 | 2 | 18% | 18 | 同上 |
| **tier-5** | 60 | ¥600 | 2 | 22% | 20 | **+pieceNameCorruption（情趣商店解锁）** |
| tier-6 | 100 | ¥1000 | 3 | 25% | 20 | +switchChess +aiTimeCheat |
| tier-7 | 160 | ¥1600 | 3 | 30% | 20 | 同上 |
| **tier-8** | 240 | ¥2400 | 4 | 36% | 20 | **+reviveCheat +advantageReversal（胜利触发真结局邀约）** |
| tier-9 | 350 | ¥3500 | 5 | 45% | 30 | 同上 |
| tier-10 | 500 | ¥5000 | 5 | 50% | 30 | **+accusationBlur +colorblind；第 8 个 AI 回合强制翻盘** |

**关键**：`losingPressure` / `portraitInteraction` / `underTablePeek` 在 **tier≤4 时被禁用**，tier-5 以上才全部放开（`game.js:1988-2001`）。

---

## 二、完整触发表

### 开场（intro）

| CG | 触发条件 | 参数 |
|---|---|---|
| `intro/establish_door` | 首次游玩开场第 1-2 句 | 仅 `introSeen=false && runNumber=1`；8s 缓推 |
| `intro/establish_inside` | 开场第 2 句 | 30s 长推镜 |
| `intro/tease_1..4` | 开场第 8/11/13/15 句 | 900ms 交叉淡化 |
| `intro/knee_*` | 开场「桌下膝盖碰到腿」两句 | cue=`knee-in`/`knee-out` |

### 下注界面（wager-extra-poses）

| CG | 触发条件 |
|---|---|
| `inviting-wager` | 下注确认后的拾钞动画（INVITE_MS=360） |
| **`intrigue`** | 输入框有合法金额 且 **档位 step 2~5** |
| **`seduce` + `seduce_chair_back`** | **档位 step≥6（¥1000 以上）** |
| `counting-money` | 她赢结算 phase=count |
| `showing-money` | 她赢结算 phase=show |
| `sad` | 你将军/取胜时 |
| `disappointed` | 她丢非车/炮/马的子 |
| **`shocked`** | 她丢**车/炮/马** |

### 钱与结算

| CG | 触发 |
|---|---|
| `wager-bills-v1/rmb-100-plane` | 桌面钞票，每 ¥100 一张，**最多 40 张** |
| `wager-money-v2/rmb-stack-used` | 两摞钱，层数按阈值 `[1,5,12,20,35,60,100,160,240,350,500,1000]` |
| `wager-handoff-v1/*` | **你赢**（winner=red）三阶段 |
| `wager-opponent-win-v1/pose.png` | **她赢**三阶段 |

### 破产

| CG | 触发 |
|---|---|
| `wager-bankruptcy-v1/*` + `declare-v1` | **余额归零**（时间轴 650/800/1700/2200ms） |
| **`wager-bankruptcy-lingerie-v1/*`（5 张）** | 破产时 `bankruptcyOutfit==="lingerie"` —— **只有真结局那条线才会** |

### 服务场景（service-v1）—— 四个服务

`wager-progression.js:68-73`，价格与解锁：

| 服务 | 名称 | 价格 | **解锁条件** |
|---|---|---|---|
| scene-1 | 足交獎勵 | ¥500 | tier-2 以上**赢一局** |
| scene-2 | 聞襪踐踏 | ¥1000 | **戴着丝袜赢一局** |
| scene-3 | 女王乳交 | ¥1000 | **戴着胸罩赢一局** |
| scene-4 | 坐臉足揉 | ¥2000 | **戴着内裤赢一局** |

⚠️ **两个坑**：
1. **tier-8 以上的胜利不给服务邀约**（真结局抢走位置）
2. 解锁时还要求**结算后余额够付**

**怎么进服务局**：邀约出现时点**身体热点**（脚/胸/臀）→ 下注额自动填成服务价 → 开打。

**随机规则**（`chooseServiceOffer`）：
- 拒绝一次 `declines[id]++`，**上限 2 次**
- 没看过的优先出
- 同时只挂 1 个 offer，开新局即作废

### 触摸模式（stroke-mode-v1）

| 项目 | 条件 |
|---|---|
| **解锁总开关** | **`runNumber >= 2`** —— 必须破产过一次进第 2 轮 |
| 出现位置 | 对局中手表图标按钮 |
| clip | `boob / feet / ass` 三选一，排除上一次的 |
| `under` clip | 抚摸中再开桌下视角 |
| 高潮 | 抚摸中被将死 → `residue_clean.png` + 溅射图 |

### 桌下（under_table）

| 场景 | 素材 | **最低兴奋** | 偷看加兴奋 |
|---|---|---|---|
| shoe | `shoe.png` | **0** | +5 |
| stockingFeet | `shoe_off` + `feet_off` | **35** | +8 |
| feetUp | `shoe_off` + `feet_up` | **60** | +10 |

**怎么开**：点立绘**下缘**（y ≥ 0.8）→ 每回合只能偷看一次。

### 事件演出（按兴奋值抽）

| 事件 | 门槛 |
|---|---|
| `slice4.footrub-vision` | tier≥3 + 兴奋≥20 |
| `slice5.footjob-corruption` | tier≥5 + 兴奋≥45 |
| `slice10.shoesniff-max` | 兴奋≥65（**wager 模式被禁用，只在非彩局可见**） |

### 情趣道具（fetish-item）

| 道具 | 价格 | 戴上后的效果 |
|---|---|---|
| 短丝袜 | ¥400 | 脸被蒙，解锁 scene-2 |
| 内裤 | ¥2000 | **强制最高视雾 + 隐藏走法提示** |
| 胸罩 | ¥4000 | **你的落子被自动偏移一格** |

**商店解锁**：下注过 tier-5（¥600）就永久解锁。
**购买前置**：余额必须 **>** 价格（不能刚好花光）。

### 立绘互动

| CG | 触发 |
|---|---|
| `lend.png` | 点脸部/边缘，兴奋 +2（每回合 1 次） |
| `boob_lend.png` | 点胸部 **≥3 次** |
| `boob_taunt.png` | 点胸部 **≥5 次**（且 tier≥5 才放对白） |
| `boob/*` 三件套 | 点胸部且素材齐，12s 分层重绘 |

### 真结局（TRUE END）—— 完整前置链

```
① 打一局 tier-8（下注 ≥ ¥2400）以上并赢
   → trueEndOffer = true
   
② 回下注界面（余额>0、无进行中局、无待戴道具）
   → 立绘自动进 strip-1「最後一局」邀约（3 句，2.2s/句）
   → 推进到 strip-2（3 句，第 3 句停住等你）

③ 点 strip-2 的胸部热点 (500,505) → 接受
   → 必须「全额押上」，否则 invalid-wager
   
④ strip-3 → strip-4 → 进入对局
   这一局按 tier-10 规则（作弊率 50%、colorblind、第 8 回合强制翻盘）

⑤ 对局结束强制判你输（哪怕你将死她）
   → bankruptcyOutfit = "lingerie"

⑥ cowgirl-ride Spine 骑乘演出
   climax → after/0 → after/1 → 结束
   → trueEndSeen = true

⑦ 破产流程（这回是内衣版立绘）→ 败北宣言 → BAD END 收据
```

**拒绝真结局**：邀约期间下任何别的注 → 播「不要？……呵，那就下次吧。」→ `trueEndOffer` 清空。想再拿回来得**再赢一局 tier-8**。

### 结局（ending）

| CG | 触发 |
|---|---|
| `ending-v1/receipt-logo` | BAD END 收据（**必出**） |
| `hand-note-zh/en` | 收据手写批注 |
| `hand-signature-zh/en` | 收据签名 + 爱心 |

---

## 三、已知「未找到引用」的资源

以下文件在资源清单里，但**代码里没有任何地方使用**：

| 资源 | 结论 |
|---|---|
| `title-v1/ring.svg` | 全仓库 0 命中，纯冗余 |
| `ending-v1/hand-tomorrow-zh/en.png` | 只在预载表出现，渲染代码从不调用 |
| `ending-v1/hand-underline.png` | 仅预载，无渲染 |
| `ending-v1/receipt-tear-top/bottom.png` | 撕口已改用 CSS 内联 mask |
| `service-v1/scene-*/scene.webp` | MANIFEST 指向但文件不存在；实际全靠 Spine |
| `service-v1/scene-3/invite.png` | 不存在；复用 `boob_taunt.png` |

---

## 四、最短路线清单（照着做）

| 想看的 CG | 最短操作 |
|---|---|
| 开场四连 tease | 全新存档，**不要跳过开场**（约 20 句） |
| 钞票堆 + 手拿钱 | 任意下注 ¥100 起，确认后看拾钞 |
| 她赢三段（数钱→亮钱→收走） | 下注后**故意输** |
| 你赢三段 | 下注后**赢** |
| `intrigue` 挑逗 | 下注 **¥350 起**，别确认 |
| `seduce` 椅子 | 下注推到 **¥1000 以上**，别确认 |
| 破产（制服版） | 输到余额 0 |
| 破产（**内衣版**） | 走完真结局那局再破产 |
| 桌下三档 | 兴奋 0/35/60 时点立绘下缘 |
| **开场偷看镜头** | 第 1 或 2 局，AI 走完 **3-5 手**时停手别动 |
| 足交服务 | 赢一局 tier-2（¥120）以上 → 点脚 → 下注 ¥500 |
| 闻袜践踏 | 买丝袜 → 戴丝袜赢一局 → 点脚 |
| 乳交 | 买胸罩 → 戴胸罩赢一局 → 点胸 |
| 坐脸 | 买内裤 → 戴内裤赢一局 → 点臀 |
| **抚摸三 clip** | **破产一次进第 2 轮** → 对局中点手表（换部位就关再开） |
| 抚摸 + 桌下 | 抚摸中点立绘下缘 |
| 足交/翻盘演出 | 下注 ¥600 以上，兴奋堆到 **45 / 75** |
| **真结局** | 攒 ¥2400 以上下注并赢 → 等 strip-1/2 → 点胸接受 → 全押打完 → 看骑乘 → 内衣版破产 |
| BAD END 收据 | 任何一次破产走完宣言即出 |

---

## 五、一句话总结

这套 CG 是**三级排序**：

```
档位(tier)   决定「能不能演」
兴奋(arousal) 决定「演哪个」
胜/负/破产    决定「收尾用哪套图」
```

服务与真结局都是**赢局的副产品**，靠 `offerId` / `trueEndOffer` 两个一次性 flag 挂在下一局下注界面，**开任何别的注就作废**。

---

## 六、Flag 速查

| flag | 含义 | 何时置位 |
|---|---|---|
| `introSeen` | 开场看过 | 开场播完 |
| `fetishShopUnlocked` | 情趣商店解锁 | 下注 tier-5 及以上 |
| `pendingFetishItemId` | 已买未戴 | 购买时；开打才生效 |
| `serviceProgress.offerId` | **当前挂着的邀约** | 赢局算出；开新局/拒绝即清 |
| `serviceProgress.seenSceneIds` | 完整看过的服务 | 结局收尾 |
| `trueEndOffer` | **真结局待决** | tier-8+ 胜局；下普通注即清 |
| `trueEndSeen` | 真结局看完 | 高潮放完 |
| `bankruptcyOutfit` | `uniform` / `lingerie` | 真结局局 = lingerie |
| `arousal.value` | 兴奋值 0-100 | <20 平静 / 20-44 上升 / 45-74 高 / ≥75 压顶 |
| `runNumber` | 第几轮 | **抚摸模式解锁 = ≥2** |
| `chestPeekCount` | 点胸部次数 | ≥3 出 lend，≥5 出 taunt |

---

*证据文件：`runtime/wager-progression.js`（阈值与解锁）、`runtime/wager-presentation.js`（结算编排）、`runtime/service-spine-portrait.js` + `service-invite.js`（四服务九 Spine）、`runtime/stroke-mode.js`（抚摸）、`runtime/pacing-endings.js`（真结局+收据）、`runtime/game.js:691-831, 1988-2019, 8940-8951, 9744-9800`*
