# 求职作战室 · Jobseeker Workbench

一个离线可用的求职工作台：把「岗位 JD + 个人简历」变成一份有针对性的简历、一场能练的模拟面试，以及一组真正加分的反问。

## 在线访问

- 工作台（Netlify，主）：<https://qicheng-workbench.netlify.app/>
- 工作台（GitHub Pages，镜像）：<https://jixu789.github.io/jobseeker-workbench/>
- 产品说明与验证报告：<https://jixu789.github.io/jobseeker-workbench/report.html>

## 它解决什么

| 断点 | 对应动作 |
| --- | --- |
| 不知道差在哪 | JD 结构化解析 + 加权覆盖率打分 + ATS 六项体检 |
| 知道要改但改不动 | 逐条改写建议，只重组已有事实，新增量化标「待补证据」 |
| 没有低成本练习 | 8 阶段面试状态机：出题、追问、即时点评、四维评分 |
| 反问环节浪费机会 | 六组反问生成 + 五条「别这样问」 |

## 使用

打开页面即可，无需构建、无需后端；数据只存在本机 `localStorage`（key `qicheng-v2::<档案ID>`，默认 `qicheng-v2::p1`），同一浏览器可建多份档案互相隔离。

- 岗位雷达可批量导入公告类岗位，导入后自动进入「补 JD」向导：先试一次直连抓原文，失败则手动粘贴，本地拆分「岗位职责 / 任职要求」两栏。
- 配置 OpenAI 兼容 API 后，简历的工作经历 / 项目经历改由模型按原文抽取；未配置时按本地规则拆分。
- 以 `http(s)` 打开时注册 Service Worker，断网后仍可打开（`file://` 下自动跳过注册）。

## 仓库说明

- `index.html`：页面外壳，16 个脚本按文档顺序 `defer` 加载
- `assets/css/app.css`：全部样式与主题变量（仅浅色）
- `assets/js/parts/01-core.js` … `16-boot.js`：按功能划分的 16 个分片——核心配置与图标 / 数据层 / 检索与 JD 解析 / UI 基础件 / 岗位 / 简历 / 导入 / 匹配 / AI / 设置 / 密钥库 / 面试 / 复盘 / 看板与隐私页 / 简历定制 / 启动
- `manifest.webmanifest`、`sw.js`：PWA 清单与离线缓存（缓存名 `qicheng-shell-v9`，预缓存全部 16 个分片）
- `assets/icons/`、`assets/img/`：图标与首页横幅
- `report.html`：产品说明与验证报告（含分片结构与部署说明；ECharts / Mermaid 已本地化到 `_shared/`）
- `_headers`、`netlify.toml`：Netlify 部署配置。安全响应头统一写在 `_headers`（手动 `deploy --dir` 不会上传 `netlify.toml`），GitHub Pages 会忽略这两个文件
- `.nojekyll`：GitHub Pages 走纯静态托管，避免 Jekyll 忽略 `_shared` 这类下划线目录

## 更新记录

- v2.7（2026-12-04）：新增 `#/privacy` 隐私政策页（路由 16 条）；补安全响应头（CSP / X-Frame-Options / nosniff / Referrer-Policy / Permissions-Policy / HSTS）；平板 901–1180px 收窄侧栏、触控设备主要点击目标提到 44px；岗位雷达抓取失败给出可见提示与重试按钮；`localStorage` 增加持久化申请与写入失败提示；补 iOS 安全区与 16px 输入适配。线上主站迁到 Netlify。
- v2.6（2026-10-24）：岗位定制闭环（四态匹配报告、逐条优化、按岗位版本、导出对齐）。
- v2.5（2026-10-24）：单文件拆为 15 个分片（拼回后与拆分前的单文件逐字节等价）；移除暗色主题，只保留浅色；修复搜索按钮的可访问名（Lighthouse 无障碍 47 项通过、仅剩刻意的 `is-crawlable`）；新增 PWA 离线，断网重载仍可渲染。
- v1.4（2026-10-23）：岗位雷达改卡片式列表，点击查看岗位详情。
