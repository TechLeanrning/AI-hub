// src/lib/sources-ranking-llm.ts
// v1.1.44 (2026-08-09): 拆分重构 — 原 92KB 单文件按功能拆为 4 个模块:
//   - infra-llm-shared.ts              : 配额/缓存/搜索融合/过滤工具/常量 (共享基础设施)
//   - sources-ranking-llm-ranking.ts   : Ranking 源 (Top 10 × 8 维)
//   - sources-ranking-llm-campaigns.ts : Campaigns 源 (厂商活动)
//   - sources-ranking-llm-pricing.ts   : Pricing 源 (API 价格)
// 本文件保留为 re-export 入口 (向后兼容, 外部 import 无需改动)

export * from './infra-llm-shared'
export { getLlmRanking, llmRankingSource, isValidDimension } from './sources-ranking-llm-ranking'
export { getLlmCampaigns, llmCampaignsSource, isValidGroup } from './sources-ranking-llm-campaigns'
export { getLlmPricing, llmPricingSource } from './sources-ranking-llm-pricing'

// === 测试 re-export (向后兼容 tests/unit/lib/sources-ranking-llm.test.ts) ===
import {
  readCache, readCacheStale, writeCache, CACHE_TTL_MS,
  isDomestic, DOMESTIC_VENDORS, enforceDomesticOverseasRatio,
  isOldModel, OLD_MODEL_PATTERNS, isFlagship, FLAGSHIP_PATTERNS,
  pickMostExpensive, filterFlagshipPerVendor, enforcePricingRatio,
  PRICING_DOMESTIC_TOP, PRICING_OVERSEAS_TOP, OVERSEAS_WHITELIST,
  isNonFlagship, NON_FLAGSHIP_PATTERNS, RANKING_WEIGHTS, computeWeightedScore,
  pickLatestVersion, extractVersionNumber, OVERSEAS_PRIORITY,
  extractLatestModelsFromSearch, MODEL_NAME_PATTERN, VALID_DIMENSIONS, VALID_GROUPS
} from './infra-llm-shared'
import { isValidDimension } from './sources-ranking-llm-ranking'
import { isValidGroup } from './sources-ranking-llm-campaigns'

export const __test = {
  readCache, readCacheStale, writeCache, CACHE_TTL_MS, isValidDimension, isValidGroup, VALID_DIMENSIONS, VALID_GROUPS,
  // v1.1.9: 新增过滤函数 + helpers 供测试
  isDomestic, DOMESTIC_VENDORS,
  enforceDomesticOverseasRatio,
  isOldModel, OLD_MODEL_PATTERNS,
  isFlagship, FLAGSHIP_PATTERNS,
  pickMostExpensive,
  // v1.1.10: 砍 value 分支, 删 isValueModel/VALUE_PATTERNS/pickCheapest; 加 enforcePricingRatio + 常量
  filterFlagshipPerVendor,
  enforcePricingRatio,
  PRICING_DOMESTIC_TOP, PRICING_OVERSEAS_TOP,
  OVERSEAS_WHITELIST,
  // v1.1.11: 加非旗舰黑名单 + 加权权重 + 版本号 fallback + 海外优先级
  isNonFlagship, NON_FLAGSHIP_PATTERNS,
  RANKING_WEIGHTS,
  computeWeightedScore,
  pickLatestVersion, extractVersionNumber,
  OVERSEAS_PRIORITY,
  // v1.1.12: 搜索信号提取 (从 snippet 提取当年新发布模型名)
  extractLatestModelsFromSearch, MODEL_NAME_PATTERN
}
