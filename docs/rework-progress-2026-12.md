# 双人躺平 · 2026-12 改造进度

范围按 [已确认方案](rework-plan-2026-12.md) 的 P0、P1 执行。起点为 `feat/ui-visual-polish` 的 `1311eee`，本地验证使用 Node 24.14.0、npm 11.9.0 和无头 Edge 159.0.4402.72。

## P0 · 基线与复现

沿用工作区已有的双端脚本、性能脚本和 Playwright Core 依赖，补首屏绘制与加载数据、npm 命令，保留锁文件已有的平台元数据。冒烟测试第一次停在第 15 项。302 门内 (36,44) 距床格中心约 1.41 格，可直接上床。改在 (36,43) 验证超出 1.5 格时被拒绝，建塔仍在门内。

1. 使用 Node 22+，安装依赖后执行 `npm run typecheck`、`npm test`、`npm run build`。
2. 在独立终端运行 `npm run dev:worker`，确认 `http://localhost:8787/api/health` 返回成功。Worker 托管的是 dist，每次改前端后先重新构建。
3. 执行 `npm run test:two`，检查真实房间、移动、碰撞、奖励、同住、上床、建造、掉线、暂停与重连。只连接本机，默认使用 127.0.0.1:8787。
4. 执行 `npm run measure`。默认使用已安装的 Edge，可用 `CG_BROWSER_CHANNEL=chrome` 或 `CG_BROWSER_PATH` 指定 Chromium 兼容浏览器。加 `-- --quick` 仅采准备期 1.5 秒，完整模式分别采准备期和首波战斗约 7.2 秒。要换本机端口，可在 npm 命令的 `--` 后传入本机源地址。

### P0 验证

`npm ci --dry-run --ignore-scripts --no-fund --no-audit --offline`、`npm run typecheck`、`npm test`（8 个文件，177/177）、`npm run build`、Worker 健康检查和 `npm run measure` 通过。Wrangler 的可选 Vitest peer 版本有警告，Vite 提示 Phaser 单包 1481.77 kB。第二次冒烟在 34 项后等待客户端关闭握手超时，改为限时轮询房间概要的实际离线状态，最终 `npm run test:two` 37/37 通过。

### P0 样本

同一浏览器启动两个独立上下文，分别点击和触屏操作，双人走入 302 上床、手机端建一座炮塔。双方都收到塔状态才开始采样。首波采样结束时有 2 只鬼。

| 客户端 | FCP / DOMContentLoaded / load（ms） | 初始传输（B） | 准备期回调/s · P95（ms） | 战斗回调/s · P95（ms） | 准备 / 战斗状态下行（B/s） |
| --- | --- | ---: | --- | --- | --- |
| 桌面 1440×900 | 1000 / 642 / 652 | 444019 | 74.3 · 16.8 | 79.9 · 16.8 | 35842 / 40380 |
| 手机模拟 390×844 | 1020 / 644 / 655 | 444019 | 74.2 · 16.8 | 79.9 · 20.7 | 35843 / 40382 |

首屏取浏览器 Paint Timing 和 Navigation Timing，传输量按导航和已完成资源的 transferSize 累加。帧间隔取可见页面 requestAnimationFrame 时间戳，两阶段均无超过 50 ms 的间隔。下行按客户端收到的 WebSocket state 消息 UTF-8 载荷计算，未计协议头和压缩。单次本地短测受启动缓存、随机地图和机器负载影响，不能据此推断手机真机 GPU、线上延迟或后期压力表现。
