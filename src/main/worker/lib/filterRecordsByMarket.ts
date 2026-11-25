import { SettingLeagueFilter } from '@db/model'

import { MARKET_TYPES } from '@shared/common/constants'
import { SettingLeagueFilterType } from '@shared/common/types'

type RecordWithMarket = { market?: string }

export type FilterLogFn = (message: string) => unknown

const getSetting = () => SettingLeagueFilter.findAll()[0] as SettingLeagueFilterType | undefined

const getLeagueFilterSignature = (): string => {
  const setting = getSetting()
  if (!setting) return ''

  return JSON.stringify([
    setting.filterType,
    setting.allowBetDefault,
    setting.allowBetMain,
    setting.allowBetBooking,
    setting.allowBet15Min,
    setting.blockBetDefault,
    setting.blockBetMain,
    setting.blockBetBooking,
    setting.blockBet15Min
  ])
}

let leagueFilterVersion = 0
let crawlCycleVersion = 0

export const startCrawlCycle = () => {
  crawlCycleVersion = leagueFilterVersion
}

export const isCrawlCycleCancelled = () => crawlCycleVersion !== leagueFilterVersion

export const watchLeagueFilterChange = (onChange: () => void, intervalMs = 1000) => {
  let lastSignature = getLeagueFilterSignature()

  const timer = setInterval(() => {
    const signature = getLeagueFilterSignature()
    if (signature === lastSignature) return

    lastSignature = signature
    leagueFilterVersion++
    onChange()
  }, intervalMs)
  timer.unref()

  return timer
}

const getMarketsBySetting = (setting: SettingLeagueFilterType, type: 'allow' | 'block') => {
  const flags =
    type === 'allow'
      ? [setting.allowBetMain, setting.allowBetBooking, setting.allowBet15Min]
      : [setting.blockBetMain, setting.blockBetBooking, setting.blockBet15Min]
  const markets = [MARKET_TYPES.MAIN, MARKET_TYPES.BOOKING, MARKET_TYPES.SPECIFIC_15_MINS]
  return markets.filter((_, index) => flags[index] == 1) as string[]
}

export const getLeagueFilterBlockMessage = (
  supportedMarkets?: readonly string[]
): string | null => {
  const setting = getSetting()
  if (!setting) return null

  const noMatchMessage = supportedMarkets
    ? `League Filter: no matching data (platform only supports ${supportedMarkets.join(', ')})`
    : null

  if (setting.filterType === 'Allow') {
    if (setting.allowBetDefault == 1) return null
    const allowMarkets = getMarketsBySetting(setting, 'allow')
    if (allowMarkets.length === 0) return 'League Filter: All league are BLOCKED.'
    if (supportedMarkets && !allowMarkets.some((market) => supportedMarkets.includes(market))) {
      return noMatchMessage
    }
    return null
  }

  if (setting.filterType === 'Block') {
    if (setting.blockBetDefault == 1) return 'League Filter: all markets blocked'
    const blockMarkets = getMarketsBySetting(setting, 'block')
    if (supportedMarkets && supportedMarkets.every((market) => blockMarkets.includes(market))) {
      return noMatchMessage
    }
  }

  return null
}

export const filterRecordsByMarket = <T extends RecordWithMarket>(
  records: T[],
  onLog?: FilterLogFn
): T[] => {
  const setting = getSetting()
  if (!setting) return records

  if (setting.filterType === 'Allow') {
    if (setting.allowBetDefault == 1) return records

    const allowMarkets = getMarketsBySetting(setting, 'allow')

    if (allowMarkets.length === 0) {
      onLog?.('League Filter: All league are BLOCKED.')
      return []
    }

    return records.filter((record) => allowMarkets.includes(record.market ?? MARKET_TYPES.MAIN))
  }

  if (setting.filterType === 'Block') {
    if (setting.blockBetDefault == 1) {
      onLog?.('League Filter: all markets blocked')
      return []
    }

    const blockMarkets = getMarketsBySetting(setting, 'block')

    if (blockMarkets.length === 0) return records

    return records.filter((record) => !blockMarkets.includes(record.market ?? MARKET_TYPES.MAIN))
  }

  return records
}
