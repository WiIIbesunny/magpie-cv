# magpie-cv

把 CV 账号自带的免费托管模型，接成 magpie / OpenCode 的 provider（非官方）。

## 安装

```sh
magpie plugin add github:<你的用户名>/magpie-cv     # 或本地目录：magpie plugin add ./magpie-cv
magpie plugin login cv        # 浏览器（设备码）登录：自动打开授权页，点同意即完成
magpie provider test cv       # ✓ chat
```

`magpie plugin login cv oauth` 走浏览器设备码：插件调 `/api/device/start` 拿授权链接，浏览器里同意后自动拿到令牌。
第二个方法 `api` 是手动粘贴令牌（没有浏览器时用）。

登录后在 agent 里用 `cv/<model>`：

```sh
magpie claude cv/deepseek-v4.1-flash
```

## 能用的模型

只暴露免费档（`tier=free`）的模型；其余付费模型在 Free 账号上余额 $0，会回 `no_money`：

`grok-4.7` `grok-4.6` `grok-4.5` `gpt-4o-mini` `deepseek-v4.1-flash` `deepseek-v4-pro`
`qwen4-35b-a3b` `nemotron-3.5-lightning-30b-a3b` `nemotron-3.5-super-vl-120b-a12b`
`nemotron-3-nano-omni-30b-a3b-reasoning` `laguna-xs-2.1`

## 怎么工作

- `auth.methods[0]`：粘贴令牌 → 调模型列表接口验证 → 通过后保存
- `auth.loader`：baseURL 指向 CV 的 OpenAI 兼容接口，自定义 fetch 补上客户端身份头（令牌、版本号、本机指纹），流式请求自动带 `stream_options.include_usage`
- `provider.models`：读模型目录接口，只保留免费档且可用的模型
- `auth.usage`：读用量接口 → 每分钟 / 5 小时 / 每日 / 每周四个窗口

## 要求

- Node 24+ / magpie 0.1.x
- 插件宿主进程要能访问 CV 的接口（magpie 给插件宿主带了 HTTPS_PROXY 时会自动走代理）

## License

MIT
