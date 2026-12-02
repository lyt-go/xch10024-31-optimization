# 野簿 · 现场记录

现场人员用手机离线记录点位观察和位置，回到网络后仍可核对本机留存的日志。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 观察点位 | `site` | 观察点位 | 点位名称、区域名称、路径编号 |
| 步行路线 | `route` | 步行路线 | 起始点位、终止点位、路段长度 |
| 到访记录 | `visit` | 到访记录 | 到访时刻、观察人员、点位名称 |
| 现场气象 | `weather` | 现场气象 | 云量记录、风力等级、观测时刻 |
| 地表记录 | `surface` | 地表记录 | 地表类型、覆盖程度、观测范围 |
| 采样标记 | `sample` | 采样标记 | 样点编号、采样深度、采样方法 |
| 随手笔记 | `note` | 随手笔记 | 记录地点、观察主题、记录人员 |
| 定位记录 | `location` | 定位记录 | 定位时刻、经纬坐标、定位精度 |
| 照片索引 | `photo` | 照片索引 | 拍摄对象、拍摄时刻、来源设备 |
| 手绘草图 | `sketch` | 手绘草图 | 草图名称、绘制范围、绘制时刻 |
| 物种观察 | `species` | 物种观察 | 物种名称、个体数量、活动迹象 |
| 路况异常 | `hazard` | 路况异常 | 道路名称、通行状况、发现时刻 |
| 随行器材 | `gear` | 随行器材 | 器材编号、校准时刻、电量记录 |
| 草稿整理 | `draft` | 草稿整理 | 草稿标题、修改时刻、对应点位 |
| 日志复核 | `review` | 日志复核 | 记录编号、复核人员、修订说明 |
| 行程汇编 | `bundle` | 行程汇编 | 行程名称、覆盖日期、汇编人员 |
| 交付记录 | `exportlog` | 交付记录 | 导出范围、接收人员、交付时刻 |
| 班次交接 | `shift` | 班次交接 | 出发人员、接替人员、交接地点 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `field-notebook:entries` 这一项，或调用 `resetModule(模块)`。

## 登记字段契约与模块切换稳定性

- 每个模块的登记表单使用**按需加载的字段契约**：打开登记弹窗时请求
  `frontend/public/contracts/<moduleKey>.json`（契约源定义在
  `frontend/src/data/contracts.ts`，由同一套字段顺序生成）。契约包含 canonical
  字段顺序、必填项与字段类型；CSV 列始终以 `modules.ts` 的 `meta.fields` 为准，
  契约扩展（如采样的关联路径、深度规则）不进 CSV。
- 每个弹窗会话持有自己的契约与加载令牌（`WorkbenchView.vue` 中的
  `contractSession`）。切换模块或关闭弹窗后，旧模块迟到的契约响应会被丢弃，
  不会校验新表单，提交也只按当前模块的字段顺序落盘。
- 契约加载失败时弹窗保留全部已填值，显示「重新加载规则」；契约未就绪前提交按钮
  禁用，`submitCreate` 还有同样的硬守卫，未核验记录无法提交。
- 故障/延迟可用于复现：URL 参数 `?contractDelay=毫秒`、`?contractFail=sample`、
  `?contractFailOnce=sample`；或在控制台用
  `window.__FIELD_NOTEBOOK__.contract.control.fail('sample', { once: true })` /
  `setDelay(ms)` / `clear()`；Playwright 也可直接拦截
  `**/contracts/<key>.json` 做延迟或 abort/500。
- 本地存储每次以 localStorage 为最新真相再做读改写，并监听 `storage` 与
  `field-notebook:store-changed` 事件，保证同一浏览器多个标签页（如甲、乙两页）
  不会用陈旧缓存互相覆盖记录。

## 点位—采样—深度复核—补采链路

- 观察点位仍按「点位名称、区域名称、路径编号」登记；确认后的点位行提供
  「登记采样」，跳转 `/sample?linkPath=<路径编号>` 并预填关联。采样表单的
  「关联点位路径编号」按**路径编号精确匹配已确认点位**，同名点位不会被误关联；
  关联信息作为行扩展键保存并在采样表「关联点位」列展示，不改变 sample.csv 列。
- 采样深度按厘米解析（`22厘米`/`22cm`/`18` 均可）。同一 `样点编号`（如 P7）下
  首测（最早受理）与之后签收的复量是两条测量记录，不会被另登成新编号。
- 「日志复核」页的深度核对面板（`src/components/DepthReviewPanel.vue`，
  工作流在 `src/api/review-workflow.ts`）支持：履行原单核对查出最早受理深度；
  把未采用深度登记为复核材料（不新增样点）；签收复量时在原编号下采用复量深度、
  回写首测依据。复核候选只含已落盘且通过字段核验的记录，规则加载失败页面里
  未提交的表单值不参与复核。
- 正式采用深度按 `src/domain/depth.ts` 的 20 厘米阈值判定；不足时在原 P7 下
  幂等开出一条补采安排（存储切片 `resupply`，编号 `BC-<样点>-001`，
  采样页 `ResupplyPanel.vue` 展示 `data-testid="resupply-row-<样点编号>"`）。
- 自动化核验桥接在 `window.__FIELD_NOTEBOOK__`（`src/api/debug-api.ts`），
  可读取完整存储 blob、调用同一套服务与复核工作流。

## 工作台使用

移动入口 /desk/index.html。使用 HTTPS 或 localhost 首次在线打开。草稿存于 localStorage，确认的日志存于 IndexedDB。支持定位、离线重开及 JSON 导出，数据按设备及站点保留。
