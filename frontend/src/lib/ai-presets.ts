import type { ProviderKind } from "./types";

/**
 * 预设供应商:选中后自动填好 base URL(仍可手改)。
 *
 * `AI_GATEWAY_PREFIX` 是个人部署的 AI Gateway 地址(账号 ID + 网关名),
 * 换成自己的网关时改这一行即可;不用网关就把 OpenRouter 的 base URL 换成
 * `https://openrouter.ai/api/v1`(Worker 直连)。
 */
const AI_GATEWAY_PREFIX = "https://gateway.ai.cloudflare.com/v1/e69d19186a06b227e174d784c7b18292/feedreader";

export type Preset = {
  key: string;
  label: string;
  kind: ProviderKind;
  baseUrl: string;
  /** 建议模型(仅作占位提示,用户可改) */
  model: string;
  hint?: string;
};

export const PRESETS: Preset[] = [
  {
    key: "openrouter-gateway",
    label: "OpenRouter(AI Gateway)",
    kind: "openai",
    baseUrl: `${AI_GATEWAY_PREFIX}/openrouter`,
    model: "baidu/ernie-5.5-flash-preview:free",
    hint: "经 Cloudflare AI Gateway 转发,日志可在网关里查",
  },
  {
    key: "workers-ai",
    label: "Cloudflare Workers AI",
    kind: "workers-ai",
    baseUrl: "",
    model: "@cf/meta/llama-4-scout-17b-16e-instruct",
    hint: "免费额度 10,000 Neurons/天,不需要 Key",
  },
  {
    key: "deepseek",
    label: "DeepSeek",
    kind: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  {
    key: "openai",
    label: "OpenAI",
    kind: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  {
    key: "zhipu",
    label: "智谱 GLM",
    kind: "openai",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4-flash",
  },
  {
    key: "moonshot",
    label: "Moonshot / Kimi",
    kind: "openai",
    baseUrl: "https://api.moonshot.cn/v1",
    model: "moonshot-v1-8k",
  },
  {
    key: "siliconflow",
    label: "硅基流动",
    kind: "openai",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "Qwen/Qwen2.5-7B-Instruct",
  },
  {
    key: "openrouter-direct",
    label: "OpenRouter(直连)",
    kind: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openrouter/free",
  },
  {
    key: "custom",
    label: "自定义",
    kind: "openai",
    baseUrl: "",
    model: "",
    hint: "填写任意 OpenAI 兼容接口",
  },
];

export const presetByKey = (key: string): Preset | undefined => PRESETS.find((p) => p.key === key);

/**
 * 从 Base URL 取一个短标识,用于列表里的一眼区分:
 * - AI Gateway → `gateway/<provider>`,如 `gateway/openrouter`
 * - 其它 → 去掉 www./api./open. 等前缀后的首段,如 `api.deepseek.com` → `deepseek`
 */
export function baseUrlTag(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return "";
  }
  if (url.hostname === "gateway.ai.cloudflare.com") {
    const provider = url.pathname.split("/").filter(Boolean).pop();
    return provider ? `gateway/${provider}` : "gateway";
  }
  const labels = url.hostname.split(".").filter((l) => l && !["www", "api", "open", "api-v2"].includes(l));
  return labels[0] ?? url.hostname;
}
