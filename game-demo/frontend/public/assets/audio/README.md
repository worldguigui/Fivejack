# 音频素材目录（部分待配置）

本目录是外部音频素材的约定存放位置。**当前仅 `atmosphere/hum.mp3` 已就位**，
其余条目尚未提供素材文件：运行时 AudioManager 会按 `src/audio/soundConfig.ts`
中配置的路径尝试加载，加载失败按该条目的 `fallback` 策略回退到运行时合成音
（`src/audio/synth.ts`），并在控制台记录 `[audio]` 前缀的警告日志。

## 目录约定

| 目录 | 用途 | SoundId |
|---|---|---|
| `cards/` | 发牌、抽牌、翻牌、庄家牌动作 | deal / draw / flip / dealerReveal / dealerHit |
| `multiplier/` | 倍率增长（1~5 级音高递进） | multiplier1 ~ multiplier5 |
| `special/` | Jack、五小龙等专属牌型事件 | jack / fiveDragon |
| `result/` | 爆牌与胜负结算 | bust / dealerBust / win / lose / push |
| `atmosphere/` | 贯穿对局的循环环境音 | hum |
| `ui/` | 按钮、印章、阶段切换、超时 | stamp / phase / timeout / click |

## SoundId ↔ 素材映射表（约定路径 = soundConfig.ts 当前配置）

| SoundId | 约定路径 | 循环 | 预加载 | 基准音量 | 节流 | 优先级 | 最大并发 | 当前状态 |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|---|
| deal | `cards/deal.wav` | 否 | 是 | 0.9 | 70ms | 2 | 4 | 待配置（合成音兜底） |
| draw | `cards/draw.wav` | 否 | 是 | 1.0 | 70ms | 2 | 4 | 待配置（合成音兜底） |
| flip | `cards/flip.wav` | 否 | 是 | 1.0 | 70ms | 2 | 3 | 待配置（合成音兜底） |
| dealerReveal | `cards/dealer-reveal.wav` | 否 | 是 | 1.0 | 70ms | 6 | 1 | 待配置（合成音兜底） |
| dealerHit | `cards/dealer-hit.wav` | 否 | 是 | 0.9 | 100ms | 3 | 3 | 待配置（合成音兜底） |
| multiplier1 | `multiplier/multiplier-1.wav` | 否 | 是 | 1.0 | 120ms | 4 | 2 | 待配置（合成音兜底） |
| multiplier2 | `multiplier/multiplier-2.wav` | 否 | 是 | 1.0 | 120ms | 4 | 2 | 待配置（合成音兜底） |
| multiplier3 | `multiplier/multiplier-3.wav` | 否 | 是 | 1.0 | 120ms | 4 | 2 | 待配置（合成音兜底） |
| multiplier4 | `multiplier/multiplier-4.wav` | 否 | 是 | 1.0 | 120ms | 4 | 2 | 待配置（合成音兜底） |
| multiplier5 | `multiplier/multiplier-5.wav` | 否 | 是 | 1.0 | 120ms | 4 | 2 | 待配置（合成音兜底） |
| jack | `special/jack.wav` | 否 | 是 | 1.0 | 70ms | 9 | 1 | 待配置（合成音兜底） |
| fiveDragon | `special/five-dragon.wav` | 否 | 是 | 1.0 | 70ms | 9 | 1 | 待配置（合成音兜底） |
| bust | `result/bust.wav` | 否 | 是 | 1.0 | 70ms | 6 | 2 | 待配置（合成音兜底） |
| dealerBust | `result/dealer-bust.wav` | 否 | 是 | 1.0 | 70ms | 7 | 1 | 待配置（合成音兜底） |
| win | `result/win.wav` | 否 | 是 | 1.0 | 70ms | 8 | 2 | 待配置（合成音兜底） |
| lose | `result/lose.wav` | 否 | 是 | 1.0 | 70ms | 8 | 2 | 待配置（合成音兜底） |
| push | `result/push.wav` | 否 | 是 | 1.0 | 70ms | 7 | 2 | 待配置（合成音兜底） |
| hum | `atmosphere/hum.mp3` | **是** | 按需 | 动态* | — | — | 1 | **已就位**（10s 段落，192kbps） |
| stamp | `ui/stamp.wav` | 否 | 是 | 1.0 | 70ms | 3 | 2 | 待配置（合成音兜底） |
| phase | `ui/phase.wav` | 否 | 是 | 0.8 | 70ms | 3 | 2 | 待配置（合成音兜底） |
| timeout | `ui/timeout.wav` | 否 | 是 | 1.0 | 400ms | 5 | 1 | 待配置（合成音兜底） |
| click | `ui/click.wav` | 否 | 是 | 0.7 | 60ms | 1 | 2 | 待配置（合成音兜底） |

\* hum 的实际音量/播放速率由压迫会话按全局最高层级动态控制（tier 3 → 0.50/1.00，
tier 4 → 0.65/1.08，tier 5 → 0.80/1.16，见 `soundConfig.ts` 的 `HUM_CONFIG`）；
素材本身应为一段可无缝循环的低频氛围音（建议 4~10 秒）。

## 素材接入方式

1. 将音频文件放入上表对应路径（文件名/格式与约定一致时**零配置改动**）。
2. 若实际格式或命名不同，修改 `soundConfig.ts` 中对应条目的 `src` + `formats`；
   可为同一 SoundId 提供多个候选格式（如 `.ogg` + `.mp3`），Howler 按浏览器
   支持自动回退。
3. 替换素材不需要改动任何游戏事件映射与规则代码——SoundId 只表示游戏事件。
4. 加载失败的条目自动按 `fallback` 配置回退合成音并输出警告日志
   （`fallback: 'none'` 则静默跳过该音效），不会阻塞游戏启动。

## 格式建议

- 目标浏览器：Edge / Chrome / Firefox（三者均原生支持 OGG）。
- 推荐主格式 OGG Vorbis，重要音效可补一份 MP3 作为多格式候选。
- 短音效（deal/click 等）建议 < 0.5s；结算类（win/lose/jack/fiveDragon）1~2s；
  hum 为循环素材，首尾需平滑衔接。
