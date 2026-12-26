// magpie-cv — 把 CV Code 账号自带的免费托管模型接成 magpie / OpenCode 的 provider。
//
// 服务端要的“客户端身份”就三样（2026-12-26 实测）：
//   Authorization: Bearer <cove-account-token>
//   x-cove-version: 0.6.2
//   x-cove-machine: sha256("cove-machine:" + MachineGuid)
// 令牌从 CV Code 桌面端的 ~/.cove/secrets.json 解密得到（cove-spoof/cove_token.py）。
// 服务端不校验机器指纹：换一台机器/换 x-cove-machine 照样能用，所以只要粘贴令牌即可。
//
// 只有 tier=free 的模型能用（paid 的会回 no_money，Free 账号余额 $0），models() 里做了过滤。

import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'

export const PROVIDER = 'cv'
const NPM = '@ai-sdk/openai-compatible'
const SERVER = 'https://cove-code.vercel.app'
const BASE = `${SERVER}/api/app/v1`
const CLIENT_VERSION = '0.6.2'

let machineCache

function machineId() {
  if (machineCache !== undefined) return machineCache
  machineCache = null
  try {
    const out = execFileSync(
      'reg.exe',
      ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
      { encoding: 'utf8', windowsHide: true, timeout: 8000 }
    )
    const m = /MachineGuid\s+REG_SZ\s+([0-9A-Fa-f-]{32,36})/.exec(out)
    if (m) machineCache = createHash('sha256').update('cove-machine:' + m[1].toLowerCase()).digest('hex')
  } catch {}
  return machineCache
}

function identity(token) {
  const h = { Authorization: `Bearer ${token}`, 'x-cove-version': CLIENT_VERSION }
  const m = machineId()
  if (m) h['x-cove-machine'] = m
  return h
}

const fingerprint = (token) => createHash('sha256').update(String(token || '')).digest('hex').slice(0, 12)

function modelRow(m) {
  const vision = m.supportsImages === true
  const tools = m.supportsTools !== false
  const reasoning = m.supportsThinking === true
  return {
    id: m.id,
    name: m.label || m.id,
    limit: {
      context: Number(m.contextWindow) || 128000,
      output: Number(m.maxOutputTokens) || 8192,
    },
    reasoning,
    tool_call: tools,
    attachment: vision,
    modalities: { input: vision ? ['text', 'image'] : ['text'], output: ['text'] },
    capabilities: {
      reasoning,
      toolcall: tools,
      attachment: vision,
      input: vision ? { text: true, image: true } : { text: true },
      output: { text: true },
    },
    cost: { input: 0, output: 0 },
  }
}

export function createPlugin({ fetchImpl = globalThis.fetch } = {}) {
  const tokenOf = (auth) => (auth?.type === 'api' && auth.key ? String(auth.key) : '')

  async function appModels(token) {
    const res = await fetchImpl(`${SERVER}/api/app/models`, {
      headers: { ...identity(token), Accept: 'application/json' },
      signal: AbortSignal.timeout(20000),
    })
    if (!res.ok) {
      const e = new Error(`CV 模型列表 HTTP ${res.status}`)
      e.status = res.status
      throw e
    }
    const body = await res.json()
    return Array.isArray(body?.models) ? body.models : []
  }

  async function usageOf(token) {
    const res = await fetchImpl(`${SERVER}/api/app/usage`, {
      headers: { ...identity(token), Accept: 'application/json' },
      signal: AbortSignal.timeout(20000),
    })
    if (!res.ok) throw new Error(`CV 用量接口 HTTP ${res.status}`)
    const body = await res.json()
    const w = body?.requestUsage?.windows || {}
    const windows = []
    for (const [key, name] of [
      ['minute', '每分钟'],
      ['fiveHour', '5 小时'],
      ['daily', '每日'],
      ['weekly', '每周'],
    ]) {
      const x = w[key]
      if (!x) continue
      windows.push({
        name,
        used: x.limit > 0 ? Math.min(100, (x.used / x.limit) * 100) : 0,
        amount: Number(x.used) || 0,
        limit: Number(x.limit) || 0,
        ...(x.resetsAt ? { resetsAt: new Date(x.resetsAt).toISOString() } : {}),
      })
    }
    return {
      plan: body?.plan?.name || 'Free',
      ...(windows.length ? { windows } : { windows: [] }),
      signIn: 'kept',
    }
  }

  async function chatFetch(token, input, init = {}) {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined) ?? {})
    headers.delete('authorization')
    for (const [k, v] of Object.entries(identity(token))) headers.set(k, v)
    let body = init?.body
    if (typeof body === 'string') {
      try {
        const json = JSON.parse(body)
        if (json && typeof json === 'object' && json.stream === true) {
          json.stream_options = { include_usage: true, ...(json.stream_options || {}) }
          body = JSON.stringify(json)
        }
      } catch {}
    }
    return fetchImpl(url, { ...init, headers, body })
  }

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= { name: 'CV', npm: NPM, api: BASE, models: {} }
    },

    provider: {
      id: PROVIDER,
      async models(provider, { auth } = {}) {
        const token = tokenOf(auth)
        if (!token) return provider.models
        try {
          const all = await appModels(token)
          const rows = {}
          for (const m of all) {
            if (!m?.id || m.comingSoon) continue
            if (m.tier !== 'free') continue
            if (m.health && m.health !== 'available') continue
            rows[m.id] = modelRow(m)
          }
          return Object.keys(rows).length ? rows : provider.models
        } catch {
          return provider.models
        }
      },
    },

    auth: {
      provider: PROVIDER,
      methods: [
        {
          type: 'api',
          label: '粘贴 CV 账号令牌',
          prompts: [
            {
              type: 'password',
              key: 'token',
              message: 'CV 账号令牌',
              placeholder: 'UmW9G2…',
              validate: (v) => (String(v || '').trim().length >= 20 ? undefined : '令牌太短，不像账号令牌'),
            },
          ],
          async authorize(inputs = {}) {
            const token = String(inputs.token || '').trim()
            if (!token) return { type: 'failed', error: '令牌为空' }
            try {
              const res = await fetchImpl(`${SERVER}/api/app/v1/models`, {
                headers: { ...identity(token), Accept: 'application/json' },
                signal: AbortSignal.timeout(20000),
              })
              if (res.status === 401) return { type: 'failed', error: 'CV 拒绝了这个令牌 (401): sign-in is no longer valid' }
              if (!res.ok) return { type: 'failed', error: `CV 返回 HTTP ${res.status}` }
              return { type: 'success', key: token, accountId: `cv-${fingerprint(token)}`, source: 'manual' }
            } catch (e) {
              return { type: 'failed', error: `连不上 CV: ${e?.message ?? String(e)}（可能需要给 magpie 配代理）` }
            }
          },
        },
      ],

      async loader(getAuth) {
        const auth = await getAuth()
        const token = tokenOf(auth)
        if (!token) return {}
        return {
          baseURL: BASE,
          apiKey: token,
          fetch: (input, init) => chatFetch(token, input, init),
        }
      },

      async usage(getAuth) {
        const token = tokenOf(await getAuth())
        if (!token) return { error: '未登录 CV 账号', windows: [] }
        try {
          return await usageOf(token)
        } catch (e) {
          return { error: e?.message ?? String(e), windows: [] }
        }
      },
    },
  }
}

export const CVPlugin = async () => createPlugin()
export const _internal = { createPlugin, PROVIDER, SERVER, BASE, CLIENT_VERSION, machineId }
