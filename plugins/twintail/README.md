# 双马尾独立插件（Yuedu 适配版）

该目录把双马尾处理能力作为独立 Node.js 服务运行。Yuedu 通过本地 HTTP API 调用，不依赖浏览器 DOM、SillyTavern 或 TauriTavern 的运行时。

## 启动

在 Yuedu 项目根目录运行：

```bash
npx tsx plugins/twintail/service.ts
```

默认监听 `127.0.0.1:4318`。可通过环境变量调整：

- `TWINTAIL_HOST`：监听地址，默认仅本机回环地址。
- `TWINTAIL_PORT`：端口，默认 `4318`。
- `TWINTAIL_TOKEN`：可选 Bearer 认证令牌；Yuedu 服务端需设置相同值。
- `TWINTAIL_PLUGIN_URL`：Yuedu 连接地址，默认 `http://127.0.0.1:4318`。

## API

- `GET /api/v1/health`：健康状态。
- `GET /api/v1/manifest`：插件能力清单。
- `GET /api/v1/config`、`PUT /api/v1/config`：读取/更新运行配置。
- `POST /api/v1/process`：处理请求或响应，stage 为 `before-request` / `after-response`。

插件服务不可用时，Yuedu 适配层会保留原始消息/响应，不阻断原有模型请求。

## 当前适配范围

第一阶段提供独立进程、插件协议、配置接口、请求消息窗口限制、内部尾部清理和截断 JSON 修复。原脚本中依赖酒馆页面 DOM、全局 fetch 劫持和特定宿主 UI 的部分不能直接移植；需要逐项映射到 Yuedu 的模型请求生命周期与配置界面，后续按能力拆分迁移。
