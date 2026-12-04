# 《光锥之外》官网静态站点（`website/`）

独立于工作区构建链的纯静态官网目录，视觉体系与 `apps/web-client` 共用 [美学设计（Art Direction v0.4）](../docs/specs/AESTHETICS.md) 及 `packages/ui-tokens` 导出的视觉令牌。首页围绕“**所见皆往昔**”展开五屏叙事（首屏光速时差、缘起与简单几何原语、银河系级模拟刻度与演化纵深、观测台实景标注、尾声入口）并保持大面积深空留白，完整机制归档于独立的模拟说明页，并预留了登录、注册、加入模拟与应用下载入口。

## 目录结构与路由

| 路径 | 页面文件 | 说明 |
| --- | --- | --- |
| `/` | `index.html` | 官网首页：首屏光速延迟可视化（太阳 → 银心 2.6 万光年）与五屏叙事（缘起与点/线/壳几何原语、银河四大刻度与三重演化纵深、实景标注、尾声入口） |
| `/guide/` | `guide/index.html` | **模拟说明页**：延迟星空观测演示、三种宇宙信号、离线托管与自动守护规则、光信邮戳档案与大过滤器重开 |
| `/login/` | `login/index.html` | **预留登录页**：Google / Apple / 邮箱登录入口占位 |
| `/register/` | `register/index.html` | **预留注册页**：文明名称、邮箱、出生星域选择与规则确认 |
| `/play/` | `play/index.html` | **预留加入模拟页**：在线银河网关入口占位 + Web 预览版启动器 + 浏览器兼容性自检 |
| `/download/` | `download/index.html` | **预留下载页**：iOS（App Store / TestFlight）与 Android（Google Play / APK）客户端入口及二维码占位 |
| `404.html` | `404.html` | 静态路由兜底页（无斜杠或历史 `.html` 路径自动重定向至无后缀路径） |

## 静态预览与服务器部署（无 `.html` 路由）

站内所有链接均采用目录型洁净路径（`/`、`/guide/`、`/login/`、`/register/`、`/play/`、`/download/`），不包含 `.html` 后缀；若直接访问 `/index.html` 或 `/guide/index.html`，客户端脚本会自动通过 `history.replaceState` 规范化为无 `.html` 路径。

本地静态预览：

```bash
python3 -m http.server 4173 --bind 127.0.0.1 -d website
```

随后访问 `http://127.0.0.1:4173/`。

首页用 WebGL 2 渲染恒星、尘埃和气体粒子，静态首帧由同一场景导出（与游戏内 `milky-way.ts` 共用尘埃带与粒子着色参数）。银河在首屏右置克制曝光（左侧约 45% 保持纯暗留白），并标出太阳系与银心之间的 `26,000 ly` 延迟连线及页面开启后的实时流逝年数。旋臂和银棒与文明点位示意图共用几何参数，可从仓库根目录重新导出。

```bash
python3 scripts/calibration/generate_civilization_layout.py --website-geometry website/assets/js/galaxy-geometry.js
```

拖动银河或在画布获得焦点后使用方向键可调整俯瞰角度；移动端首屏以银河居上（约 55%）、主标题与单一主行动按钮居下排布。

几何模型使用 [Reid 等的脉泽测距拟合](https://arxiv.org/html/1910.03357)绘制四条主旋臂和局部臂。缺少直接测距的区段以较淡的推断曲线衔接。[Wegg 等的银棒观测](https://arxiv.org/abs/1504.01401)为长银棒提供约 5 kpc 半长和约 30° 的日心朝向，[Wegg 与 Gerhard 的核球测绘](https://arxiv.org/abs/1308.0593)提供了沿三个轴的密度尺度。

### Nginx 示例配置（可选 301 去 `.html` + 目录默认首页）

若部署到 Nginx，使用常规目录首页即可隐去 `.html`，也可加一条规则将直接访问 `.html` 的请求 301 重定向到洁净路由：

```nginx
server {
    listen 80;
    server_name example.com;
    root /var/www/stars/website;
    index index.html;

    # 可选：如果外部直接请求 /index.html 或 /guide/index.html，301 跳转去掉 index.html
    if ($request_uri ~ "^(.*/)?index\.html(\?.*)?$") {
        return 301 $1$is_args$args;
    }

    location / {
        try_files $uri $uri/ =404;
    }

    error_page 404 /404.html;
}
```

> 若部署到 Cloudflare Pages、Netlify、Vercel 或 GitHub Pages，目录结构已原生支持无 `.html` 路径。

## 后续 M3 / M4 真实接口对接点

可通过覆盖 `window.__STARS_ENDPOINTS__`（定义于 `assets/js/app.js`）或直接替换对应接口逻辑接入生产网关与商店链接：

- `authOidcGoogle`: `/auth/oidc/google`
- `authOidcApple`: `/auth/oidc/apple`
- `authLogin`: `/auth/login`
- `authRegister`: `/auth/register`
- `wsGateway`: 生产环境 WSS 网关地址
- `webClientDev` / `webClientDist`: 开发服务器或构建产物版游戏客户端地址（`/play/` 启动器据此跳转）
- `iosAppStore` / `iosTestFlight` / `androidPlay` / `androidApk`: 正式发布后的客户端下载链接
