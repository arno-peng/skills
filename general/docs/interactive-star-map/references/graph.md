# 星盘数据模型 v1

根对象包括 `schemaVersion: 1`、`title`、`mode: "code" | "thought"`、`rootId`、`nodes`、`ports`、`edges`、`sources`、`scenarios`。可加 `description` 和 `layout`。空数组表示相应内容缺省。ID 可用字母、数字、点、下划线和连字符。节点移层时保持 ID，图和布局各自维护。

| 记录 | 字段 |
| --- | --- |
| 节点 | `id, label, kind, parentId`。根节点是 `cluster`，`parentId: null`。子节点归入 `cluster`。类型为 `cluster, operation, event, state, concept`。可附 `details`，包括 `summary, input, process, output` 及自定义文本字段。 |
| 端口 | `id, nodeId, direction, kind, payloadType, label`。方向 `in/out`，类型 `data/call/trigger`。可选 `fields` 将关键字段名映射到含义、单位或样例取值，显示在「数据」卡中。 |
| 连接 | `id, kind, from, to, label`。数据、调用、触发使用端口 ID，方向从输出到输入，两端类型一致。未知对象类型用 `unknown`。依赖和思维关系引用节点 ID。思维边必须有 `relation`，支持 `cause, prerequisite, supports, opposes, relates`。条件出口可附 `branchId, condition`。 |
| 证据 | 来源记录 `id, kind, locator`，可附 `excerpt`。节点、边、场景和步骤可带 `claims`，每条含 `text, status, sourceIds`。来源直接支持用 `fact`，至少附一个来源。推断 `inferred` 与未知 `unknown` 附 `note`，分别说明推理或缺口。 |
| 场景 | `id, entryNodeId, label, sample, steps`。`sample` 为文本或键值对象。`loop` 默认开启。首步是入口处的 `event` 或 `run`，末步是 `finish`。 |
| 布局 | `layout.seed` 可选整数。同层节点由关联和流程方向推导出阶段与泳道。`layout.positions` 可按节点 ID 给出相对父团的 `[x,y,z]`，每轴范围 ±1.2。可选 `colors` 按节点 ID 指定六位十六进制色值，子团继承父团颜色。`constellations` 按星团 ID 指定[排布](#星团排布)。可选 `primaryScenario` 指定默认场景。`overviewScenarios` 可按顺序列出普通浏览时轮播的场景 ID。代码模式可用 `overviewEdges` 指定全景优先显示的边 ID。 |

代码来源可用仓库相对文件路径、符号及行号。文档来源可用标题和条目。定位文字直接内嵌，HTML 独立于原文件也能查看。按来源选择 `fact/inferred/unknown`，线程、CPU/GPU 和测量等可写入详情。依赖方向为使用方到被依赖方，思维边方向按关系含义确定。

概览可用 `details.processor` 指定执行侧，写成 `{"kind":"mixed","detail":"CPU 准备数据，GPU 渲染"}`。支持 `cpu`、`gpu`、`mixed`、`device`、`host-device`，也可保留 `details.device` 自由文本。卡点可用 `details.bottleneck` 文本，或写成 `{"kinds":["lock","files"],"reason":"持锁期间等待文件写入"}`。类型包括 `lock`、`files`、`cpu`、`upload`、`gpu`、`network`、`trigger`、`device`。用节点的 `claims` 记录卡点的实测来源或推断依据。

## 星团排布

`layout.constellations` 是星团 ID 到排布样式的可选映射。

| 样式 | 形态与用途 |
| --- | --- |
| `queue` | 弧形星列，适合展示入队、等待和出队。 |
| `batch` | 双星核与旋臂，适合展示合批及批内处理。星核数量与批大小分别定义。 |
| `parallel` | 两侧分叉后汇合，适合展示共享入口和汇合点的并行流程。 |
| `galaxy` | 旋臂星系，适合一般星团，也是缺省样式。 |

例如，`"constellations": {"intake": "queue", "batch-worker": "batch", "checks": "parallel"}` 可放在 `layout` 中。星团里的小星子和淡辅助线呈现形态，实际节点、流程连线和回放仍由 `nodes`、`edges` 和 `scenarios` 定义。

通过 `layout.positions` 将真实队列节点依次排开。对并行流程，把两路操作放在相近的 `x`、不同的 `y`，共享入口和汇合节点放在两侧。可用适量的 `z` 拉开前后层次，同时照顾窄屏中的间距与标签。

## 场景步骤

| kind | 字段与推进语义 |
| --- | --- |
| `event` | `nodeId`，可带 `label`。在 `event` 节点显示独立触发事件，从该入口开启新请求。 |
| `run` | `nodeId`，可带 `label`。在当前节点处理。 |
| `choose` | `edgeId, label`。选择一条有条件或分支 ID 的边，下一步 `transfer` 使用同一条边。 |
| `transfer` | `edgeId`，可带 `payload` 标签。沿数据、调用或触发边到下一节点。数据边显示带标签的包，调用和触发边显示信号。 |
| `repeat` | `items`，每项含 `label, steps`，按有限样例逐项执行，路径逐项接续。 |
| `fork` | `id, branches`，每支含 `id, steps`。至少两支，从同一当前节点出发。随后紧接匹配的 `join`。 |
| `join` | `forkId, nodeId`。各分支在此节点汇合，完成时间以最慢的一支为准。 |
| `finish` | `nodeId`，可带 `label`。在当前 `state` 节点显示本轮完成状态。 |

步骤可选 `ms` 指定示意时长。场景编排是有证据的样例，不应自动把依赖或论证关系转成可执行步骤。

有多个独立入口时，可以用 `overviewScenarios` 轮流展示代表性操作。每个场景从自己的入口开始，场景之间不补连接。当前层与轮播场景都无交集时，播放一个覆盖该层的可用场景。

星团的「数据 → 输入数据」会为场景中可单独回放的入流提供按钮。回放从对应输入开始，停在本团的输出或结束状态，镜头保持在当前层。星辉本身仍用于跨团导航。

## 折叠和交互

当前层用最接近的可见星团展示连接。向上折叠后，同类、同向和同分支的连接可以合束，成员边保留原 ID 和来源。展开或跨层时，各端口保留各自的出线位置。跨层连接以独立端口投影，点击星辉进入当前层看得见的目标星团。窄屏把流程主轴改为从上到下，全屏画布按标题、路径和悬浮面板剩余空间取景。星团展开和收起时，子团沿用同一世界坐标与父团变换。

定位同层节点时，沿有向关系排阶段。互不相连的路径占独立泳道，有共同前后的分支靠近其相邻阶段。反馈边仍可导航。聚焦时突出选择和邻接端点，回放时突出正在经过的节点与星辉。星图、导航和回放共用同一批边和端口。代码全景优先显示默认场景与主要跨团交接，叠加层级可查看其余连线。思维图保留关系导航。全景把折叠团内的连续处理压缩成一次短暂的子星点亮。点亮完成后，沿样例中的真实出流交接；详细跟随仍逐步回放。跨团跟随时先拉回到共同层级，再随当前传输推进。

## 交付形态

布局与数据可独立调整，单文件交付内嵌图、样式和脚本。默认用确定的 3D 坐标，按透视投影绘制粒子与标签。需要补充大量证据或附件时，优先让核心星盘保留足以独立浏览的边界和定位，把扩展材料随图 JSON 保存，需要时将其中的声明和节点补入图后重新打包。
