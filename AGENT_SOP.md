# TokenLoop 智能体协作 SOP (Agent Standard Operating Procedure)

基于本项目的 `OPENSPEC.md`，为确保多智能体 (Multi-Agent Team) 能够高效、统一地推进系统迭代，特制定本开发实操准则。

## 一、 开发环境与前置检查
1. **统一读取 OpenSpec**：智能体在处理所有 Feature 分支的请求前，必须优先读取 `OPENSPEC.md`，确认产品愿景、技术规范（特别是“Vanilla JS优先”、“数据跨境隔离”）未被偏离。
2. **理解阶段目标**：在动手前查阅 `DEVELOPMENT_PLAN.md` 了解目前所处阶段（Phase），严格**只执行当前 Phase 相关的重构与新增**，禁止提前或偏离过度设计。
3. **Mock 联调运行验证**：凡是涉及接口的数据对接，均需通过 `npm run mock` (JSON-Server) 验证返回，不依赖后台实现逻辑，保证前后端可以完全平行开发。

## 二、 代码工程规范约束
1. **纯净前端优先**：绝不轻易引入 React/Vue 等框架，除非 `DEVELOPMENT_PLAN.md` 中有明确指令（例如复杂的企业后台）。前台展示与撮合大盘均通过 Vanilla JS + CSS3 完成。
2. **极致视觉对齐**：智能体在输出 CSS 类名时，必须复用 `index.css` 已存在的调色板（`--primary-color`, `--bg-card`）及玻璃态滤镜 (`backdrop-filter`)。新增动画需限定 60fps 性能消耗，坚决抵制粗糙的 Default 样式。
3. **BEM 与模块化**：对于长 DOM 结构需按照 BEM 标准拆分。所有复杂逻辑应当在 `app.js` 里依据注释模块（如 `// 8. Marketplace Data Generator`）封装独立函数进行绑定和渲染。

## 三、 代码提交与交互确认机制
1. **原子化替换提交**：使用专用的 `multi_replace_file_content` 和 `replace_file_content` 工具时，必须要精确匹配 `StartLine` 和 `EndLine`。
2. **效果实时校验**：复杂 DOM 与样式的更新后，务必要明确告知用户并在需要时拉起后台服务器预览 `http://localhost:XXXX/`，确保用户能够第一时间感受到变动。
3. **“零宽容”数据泄露假想**：代码中绝对不允许硬编码 API Keys 用户侧直连，一律通过 `Phase 2` 的网关或 Mock Tunnel 走流转。

## 四、 后续行动流 (Workflow for Next Phases)
*   **API 需求 -> Schema 定义 -> Mock 更新 -> 前端对齐 -> 后端 Go 落地**。
*   始终在任何一轮请求结束前，整理当前完成里程碑并向 User 汇报，并提示 User 进入下一阶段。

## TokenTier 发布说明

每次发布时，按[中英文发布模板](.github/RELEASE_TEMPLATE.md)同步撰写版本说明文件和 GitHub Release，中文在前，英文在后。发布前逐项核对两种语言的功能变化、安装与签名状态、升级提醒和已知限制，并验证下载链接。
