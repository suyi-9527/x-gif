# X GIF

X / Twitter 视频提取与 MP4 转 GIF 工具，GitHub Pages 前端 + Cloudflare Workers 后端。支持多视频选择、本地视频、片段裁剪、宽度及帧率设置、取消转换和文件下载。

所有视频转换都在浏览器本地完成，前端同时尝试后端与 FxTwitter 直连解析，通过 Cloudflare Workers 中转下载，用户无需提供 API Key。推文解析依赖第三方 FxTwitter / VxTwitter 公共接口，提交的推文编号会发送给该服务。无法解析私密或已删除推文，接口可用性不作保证。

## 本地运行

```sh
python3 -m http.server 8080 --directory public
```

访问 http://localhost:8080 。请勿直接双击 HTML，GIF Worker 需要 HTTP / HTTPS。

## GitHub Pages

在仓库 Settings → Pages 中选择 GitHub Actions。推送到 main 后，工作流自动发布 public 目录。也可以将 public 直接部署到 Cloudflare Pages 或其他静态托管服务，无构建步骤。

## 使用限制

需要浏览器支持视频解码、Canvas 和 Web Worker。远程 MP4 需允许跨域访问，X 媒体由后端下载，浏览器需能访问 Workers 域名。跨域下载失败时，可以从原始 MP4 链接保存视频后再选择本地文件。手机保存文件的行为由浏览器决定。

输入文件最大 100 MB，转换片段最长 20 秒，另设 7500 万像素帧预算以控制内存。手机建议 320 / 480 px，10 / 15 FPS，较短片段。长视频、高帧率或超高画幅仍可能导致低内存设备退出页面。

控制台提供解析、载入、转换与错误日志。只处理有权下载及使用的内容。

## 许可

项目采用 MIT 协议。GIF 编码使用 gif.js 0.2.0，第三方许可见 public/vendor/LICENSE.gif.js。

## 后端部署

后端源码在 worker/index.js。只允许 video.twimg.com 的 MP4，验证每次重定向，单文件最多 100 MB。CORS 仅允许指定网页来源，但这不是鉴权，也不是防滥用机制；公开服务可另配 Cloudflare 限流及预算监控。

```sh
cd worker
npx wrangler deploy
```

部署后将 public/app.js 的 API_BASE 改成自己的 Worker 地址，将 worker/index.js 的 allowedOrigins 改成自己的前端域名。workers.dev 在部分网络环境下不可达，可绑定自有域名改善访问。

Workers 有免费额度及平台限制，不保证无限流量或永久可用。解析与下载错误会记录在 Workers 日志。请勿提交 Cloudflare 或 GitHub 令牌。
