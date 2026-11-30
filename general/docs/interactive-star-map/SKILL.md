---
name: interactive-star-map
description: Turn code repositories, architecture documents, or sets of ideas into an offline interactive 3D HTML star map with expandable clusters, navigable links, and sample replay for explicit workflows. Use when the user asks for an interactive star map or 交互星盘.
---

# 交互星盘

从指定资料提取职责层级和有依据的连接，生成可直接用浏览器打开的单文件 HTML。打包器使用统一的全屏星云模板，包含悬浮详情、星辉端口和镜头跟随。把图 JSON 一起交付，便于补齐层级与来源。

当用户安装 skill 或想看现成示例时，返回安装目录中 [订单流程 Demo](examples/demo.html) 的可点击本地链接。打开后在「跟随全链路」中选择「两笔订单从排队到回执」。需要编辑或重新打包时使用 [示例图数据](examples/graph.json)。

1. 确定范围。代码或架构文档从指定的入口追到产物、异常或最后一个可定位边界。入口未指定时选择资料最充分的代表路径，并在交付时说明。思维模式提取问题、主张和依据。
2. 按 [图数据模型](references/graph.md) 写 JSON。先登记唯一实体，再划分职责层级。让各场景引用实际共用节点，端口注明类型和方向，连接注明含义及条件。用来源定位支持事实，说明推断依据和未知缺口。
3. 用具体样例编排有确定操作顺序的场景。条件只回放样例实际命中的出口。串行保持一个数据包，资料支持并行时才分包，并按实际汇合条件推进。为用户动作、定时和回调保留独立事件。跨软件、用户与外部设备时，标出各自的执行方、交接载体、触发位置及证据边界。只有概念和论证关系时使用关系导航。
4. 让静态排布反映真实结构。用 `layout.constellations` 为排队、批量和分叉汇合设置相应星团。需要突出先后或泳道时，在 [星团排布](references/graph.md#星团排布) 的坐标范围内调整实际节点。
5. 用技能目录下的打包脚本校验并生成 HTML。用图 JSON 所在的位置作为输入路径。打包脚本使用 Python 3.9 及以上的标准库。

   ```bash
   python3 "<Skill目录>/scripts/build_star_map.py" graph.json star-map.html
   ```

6. 用桌面和窄屏检查全景、星团展开、返回、双向星辉跳转和详情收起。对可回放的图验证输入回放、跨团交接、暂停和重播，并按场景核对串行单包与真实并行分包。交付 HTML、图 JSON、覆盖范围和会影响理解的未知项。
