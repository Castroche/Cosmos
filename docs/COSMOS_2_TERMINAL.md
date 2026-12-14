# COSMOS 2.0 终端使用与验收

## 本地启动

沿用根目录的 Windows 启动器和现有数据目录。前后端都更新后请一起重启。首次体验建议使用独立的临时数据目录，避免加载原账户的自动化状态。

```powershell
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
npm ci
npm run build
$env:COSMOS_DATA_DIR = Join-Path $env:TEMP ("cosmos-preview-" + [guid]::NewGuid())
$env:COSMOS_AUTOMATION_START_PAUSED = "true"
$env:COSMOS_API_PORT = "18372"
.\.venv\Scripts\python.exe -m uvicorn cosmos_quant.api:app --app-dir backend --host 127.0.0.1 --port 18372
```

[打开示例回放](http://127.0.0.1:18372/?replay=1)。回放仅隔离浏览器的行情和交易操作。切换到回放不会暂停后台已启用的自动化。上面的启动命令使用空数据库和暂停参数。运行中的主账户始终由原服务单独管理。

普通启动后打开 [主工作台](http://127.0.0.1:8000/)。原有的 [自动化控制台](http://127.0.0.1:8000/?section=intelligence)、策略编辑、AI 研究和日志等深链接仍然可用。旧版导航中的 COSMOS 2.0 可返回新版。升级前的 Git 基线为 `10d27a7`，没有新增数据库迁移。

## 七个工作区

| 页面 | 操作与来源 |
| --- | --- |
| Trade | 点击品种或按 Ctrl/Cmd + K 搜索。拖动页签重排面板，拖动边缘调整大小。布局保存在当前浏览器，右上按钮恢复默认。窄屏按顺序堆叠。图表沿用 REST、WebSocket 和 Lightweight Charts。复用交易所公开盘口的最近五档快照，超过 60 秒时隐藏深度。连续 15 秒无新推送时，前台页面约每 10 秒通过 REST 重取窗口，界面会标明快照状态。 |
| Markets | 观察 BTC、ETH、SOL 的已收盘小时线和 24 小时变化。可刷新 FRED 数据并查看本地跨市场文件、官方事件缓存和风险窗口。 |
| Research | 汇总已有 AI 论点、失效条件与独立因子，下载文本简报。本地汇总无需模型调用。Generate model report 经确认后向已配置的模型网关发送小时因子、宏观数值和官方事件类型与时间，可能产生费用。报告包括反面证据和局限，可下载 JSON。不会传递账户、凭据、委托、原始新闻或自由输入，报告不进入执行路径。回放时关闭该入口。 |
| Quant Lab | 调整回看周期、单边手续费和滑点，比较同一数据摘要下的相邻两次运行。切换品种或离开页面会清空对比。保存的 Parquet 快照可重载。 |
| Portfolio | 查看过去 30 天已平仓交易的累计损益和费用。回放显示当前品种在本次页面会话内的模拟成交。 |
| Risk | 显示风险预算和逐对对齐的小时收益相关性。最多 168 对，少于 24 对或无方差时不显示相关系数。 |
| System | 查看关键任务、量化模型及 LLM 状态，进入原设置、用量、自动化和审计页面。 |

[设计稿](https://www.figma.com/design/cRcgoUoggV8NywiB2igZbf?node-id=1-13) 的顶部导航与行情条由 `Terminal.tsx` 实现，观察列表、图表、订单和流水由 `TradePanels.tsx` 提供，其他页面由 `DeskPages.tsx` 提供。沿用三种受支持合约，未填充设计稿中的虚构账户、报价或连接状态。新版主界面使用英文，旧工作区和部分图表菜单仍使用中文。

## 归档与复跑

在 [Quant Lab](http://127.0.0.1:18080/?desk=quant-lab) 里点击 Save Parquet snapshot。服务校验当前数据与页面摘要一致，用 Polars 写入压缩 Parquet。文件位于 `<COSMOS_DATA_DIR>/terminal/{market|sample}/{BTC|ETH|SOL}`。列表展示当前品种及模式的最近 20 个快照。文件名是文件内容的 SHA-256，读取前校验，再由 DuckDB 加载。归档损坏或丢失时中止复跑。Export run 会下载含参数、输入摘要、快照标识和曲线的 JSON，归档行情需另外保留。

原有 Windows 数据库可单独只读提取。以下命令默认读取 `data/cosmos.db` 的 OKX 小时线，不复制账户表。指定本地数据目录后，Windows 版可直接在 Study data 中选取。

```powershell
.\.venv\Scripts\python.exe scripts/export_terminal_history.py --destination data
```

窗口比较固定为 3、6、12、24、48 小时，在训练段内跳过前 49 根后使用相同区间。它与主回测使用的各自预热区间可能不同。Apply 仅用于手动试验。重复查看样本外结果会影响检验独立性。小时夏普为每小时策略净收益的均值除以样本标准差，未年化、无风险利率按 0 计，方差过小时不展示。

## 数据与边界

- 默认交易页使用配置的交易所。非选中品种和 24 小时变化取自 SQLite 的已收盘小时线，可能晚于最新成交价。先打开各品种的 1H 图表收集历史。检查 Markets 时间戳，缺口前的数据不参与本次研究。
- Markets 的 Refresh FRED data 按需更新 [S&P 500](https://fred.stlouisfed.org/series/SP500)、[广义美元指数](https://fred.stlouisfed.org/series/DTWEXBGS) 和 [美国十年期国债收益率](https://fred.stlouisfed.org/series/DGS10)。各序列独立保存最近 90 条观测，失败时保留旧数据。查看每行的来源及日期。这些是发布后的日度观测，不作为历史时点的交易输入。
- 可选的 `<COSMOS_DATA_DIR>/global-markets.csv` 使用 UTF-8，表头为 `date,symbol,value`，日期格式为 YYYY-MM-DD。支持 SP500、XAUUSD、DTWEXBGS 和 DGS10，后者输入百分数。文件限 2 MB，每种资产取最近 90 个日期，同日取最后一个有效值。只读导入。与 FRED 冲突时取最新日期，同日优先本地。黄金目前需 CSV。点击生成模型报告会使用这些序列的最新数值。
- `GET /api/terminal/markets` 与 `GET /api/terminal/backtest` 默认读取最多 500 根本地 1H 线。回测至少需要 120 根连续已收盘数据。用前一收盘相对回看起点的涨跌方向，在次一开盘建立 1 倍多空敞口。按开盘到下一开盘计算收益，区间最后一根以收盘平仓。按换手扣费，反向计两次。按时间 70/30 分段，各段从空仓开始，样本外可使用此前历史作为预热。压力情景将费用和滑点翻倍。不含资金费、深度、撮合延迟或清算。保存时间早于收盘时间的未完成小时线会被排除。摘要覆盖时间戳和完整 OHLCV 序列。
- `GET /api/terminal/replay` 按固定种子合成行情。1m、5m、15m 共享小时内价格路径。4H、1D 只展示完整周期。每个品种独立推进，板块横向比较使用当前品种所选的同一时间步。模拟交易仅在 1H 可用。初始余额 10,000 USDT，单仓无杠杆，每边 5 bp，按当前收盘价成交。下一小时开始检查止损止盈，同一根同时触发时先止损，跳空止损采用更差开盘价。刷新页面将清空所有模拟记录。
- 模拟数据不会进入 SQLite 行情库、AI 提示、模型训练或交易所。行情模式订单面板仅预览。全局 Halt 需要确认，会影响原服务，不自动平仓。实盘授权和执行继续关闭。研究评分不触发下单、不自动修改风险参数。

## Docker 与检查

本次验证的 Compose 项目名为 `cosmos2preview`，使用独立卷和本机端口 18080。Docker Hub 不可达时用 ECR Public 上的同名基础镜像构建。容器不含 Git 元数据，按文件内容计算版本摘要并标记为不可签发正式研究证书。

```powershell
docker compose -p cosmos2preview build --build-arg BASE_REGISTRY=public.ecr.aws/docker/library terminal
docker compose -p cosmos2preview up -d --wait
docker compose -p cosmos2preview ps
# 停止服务并保留数据卷
docker compose -p cosmos2preview stop
```

访问 [容器回放](http://127.0.0.1:18080/?replay=1)。容器配置面向无凭据研究，使用空密钥后端，不挂载 Windows 凭据或账户目录。请勿在容器中保存密钥或将免登录接口发布到公网。健康探针为 `/api/health`，关键任务检查为 `/api/readiness`，已有指标端点为 `/metrics`。

```powershell
.\.venv\Scripts\python.exe -m pytest backend/tests
npm --workspace @cosmos/web test
npm run lint
npm run build
npm audit
docker compose config --quiet
```

浏览器自动检查面向 18080 端口的隔离容器，只会保存合成行情快照。启动容器后运行以下命令。

```powershell
npx --yes --package @playwright/cli@0.1.26 playwright-cli -s=cosmos2 open about:blank
npx --yes --package @playwright/cli@0.1.26 playwright-cli -s=cosmos2 run-code --filename=scripts/terminal-browser-check.js
npx --yes --package @playwright/cli@0.1.26 playwright-cli -s=cosmos2 close
```

手工验收也可在空目录实例执行。打开回放，选择 BTC 和 1H，填写小于余额的数量，设置低于当前价的止损和高于当前价的目标，点击 Place paper order，再点击 Next hour。检查持仓或成交、费用和余额。切换到 Quant Lab 修改回看周期，核对数据摘要和样本外结果。退出回放后检查 System 任务列表。无行情时应显示不可用或缓存状态，不能自动切换到示例数据。
