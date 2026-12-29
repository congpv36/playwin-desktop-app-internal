/* eslint-disable @typescript-eslint/no-explicit-any */
import https from 'https'
import { setTimeout as delay } from 'timers/promises'

import { Account } from '@db/model'
import { XMLParser } from 'fast-xml-parser'
import { HttpsProxyAgent } from 'https-proxy-agent'
import fetch, { RequestInit } from 'node-fetch'

import { AccountType } from '@shared/common/types'
import { OPTIONS_PROXY } from '@shared/main/constants'

import { isProxyConfigValid } from '@/worker/lib/isProxyConfigValid'

export const SINGBET_VER = '7f61a85292d7ce95165d15c0bf1cd21f_1792043030050'

export const SINGBET_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36'

export const SINGBET_BASE_COOKIE =
  'protocolstr=aHR0cHM=; loadBB=WQ==; test=aW5pdA; CookieChk=WQ; iorChgSw=WQ==; cu=Tg; cuipv6=Tg; ipv6=Tg'

const VIEW_ONLY_FLAG_SINGBET = 'VIEW_ONLY'

export const VIEW_ONLY_MESSAGE_SINGBET =
  'Your account has been changed to "View Only" access. Odds are still updated, betting is disabled.'

export const getViewOnlyFields_SingBet = (
  viewOnly?: boolean
): { hdToken: string; [key: string]: string | number } =>
  viewOnly ? { hdToken: VIEW_ONLY_FLAG_SINGBET, checkBoxBet: 0 } : { hdToken: '' }

export const isViewOnly_SingBet = (account: AccountType) =>
  Account.findOne<AccountType>({ id: account.id })?.hdToken === VIEW_ONLY_FLAG_SINGBET

const RETRY_DELAYS = [1000, 2000]

export async function fetchWithRetry_SingBet(url: string, options: RequestInit) {
  for (const retryDelay of RETRY_DELAYS) {
    try {
      return await fetch(url, options)
    } catch (error: any) {
      if (error?.code !== 'ECONNRESET') throw error
      await delay(retryDelay)
    }
  }

  return fetch(url, options)
}

export const getBaseUrl_SingBet = (account: AccountType) => account.host || account.loginURL

export async function resolveHost_SingBet(account: AccountType) {
  const agent = getProxyAgent_SingBet(account)

  const res = await fetchWithRetry_SingBet(account.loginURL, {
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'User-Agent': SINGBET_USER_AGENT,
      ...(account.customIP ? { 'X-Forwarded-For': account.customIP } : {})
    },
    agent: (url) => (url.protocol === 'http:' && agent instanceof https.Agent ? undefined : agent),
    timeout: 15000
  })
  await res.text()

  return `${new URL(res.url).origin}/`
}

export function buildPlatformUrl_SingBet(account: AccountType, type: string) {
  const baseUrl = getBaseUrl_SingBet(account)

  const urlMap: Record<string, string> = {
    BASE: `${baseUrl}transform.php?ver=${SINGBET_VER}`,
    LOGIN: `${baseUrl}transform_nl.php?ver=${SINGBET_VER}`
  }

  return urlMap[type] ?? baseUrl
}

export function convertXmlStringToJson(xmlString) {
  const parsed = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    trimValues: true
  }).parse(xmlString)
  return parsed?.serverresponse ?? null
}

export function formatOdds(input: string) {
  if (!input || !input.includes('/')) return input

  if (input.includes('/')) {
    return input
      .split('/')
      .map((v) => v.trim())
      .join('-')
  }

  return input.trim()
}

export function convertOdd(input: number): number {
  if (input <= 1) return Number(input.toFixed(2))

  const odd = input - 2
  return Number(odd.toFixed(2))
}

function reverseConvertOdds(input: string): number {
  if (!input.includes('/')) {
    return Number(input)
  }

  const [a, b] = input.split('/').map((v) => parseFloat(v.trim()))

  if (isNaN(a) || isNaN(b)) {
    return 0
  }

  return (a + b) / 2
}

export function ratioValue(ratio: string, strongSide?: 'H' | 'C'): number {
  const value = reverseConvertOdds(ratio)
  if (!strongSide) {
    return value
  }

  return strongSide === 'H' ? -value : value
}

export function parseTimeText(text: string) {
  if (typeof text !== 'string') return 'LIVE'

  const matchTime = text.match(/^(\dH)\^(\d+):\d+$/)
  if (matchTime) {
    const [, half, minute] = matchTime
    return `${half} ${minute}'`
  }

  if (text === 'MTIME^HT') {
    return 'HT'
  }

  return 'LIVE'
}

const isValidRatio = (v) => v !== undefined && v !== null && v !== ''

export function pushRecord({ records, base, game, gid, ratioKey, rh, rc, rs, number, typeOdd }) {
  const ratio = game[ratioKey]
  if (!isValidRatio(ratio)) return

  records.push({
    ...base,
    number,
    typeOdd,
    type: typeOdd == 'TOTAL' ? 'OU' : 'HDP',
    altLineId: game[gid],
    home_over: convertOdd(+game[rh]),
    away_under: convertOdd(+game[rc]),
    hdp_point: rs != '' ? ratioValue(String(ratio), game[rs]) : ratioValue(String(ratio)),
    HDP: formatOdds(String(ratio))
  })
}

export const normalizeEvents = (events: any): any[] => {
  if (Array.isArray(events)) return events
  if (events && typeof events === 'object') return [events]
  return []
}

const SUB_LINE_KEYS = { A_SUB: 'A_sub_', B_SUB: 'B_sub_', C_SUB: 'C_sub_' }

const isEmptyValue = (v: any) => v === undefined || v === null || v === ''

const assignField = (target: Record<string, any>, key: string, value: any) => {
  if (typeof value === 'object' && value !== null) return
  if (isEmptyValue(target[key]) || !isEmptyValue(value)) target[key] = value
}

const flattenLine = (target: Record<string, any>, line: any, prefix: string) => {
  if (!line || typeof line !== 'object') return

  for (const [key, value] of Object.entries(line)) {
    if (key === 'PLAYS' || key in SUB_LINE_KEYS) continue
    assignField(target, `${prefix}${key}`, value)
  }

  for (const market of Object.values(line.PLAYS ?? {})) {
    if (!market || typeof market !== 'object') continue
    for (const [key, value] of Object.entries(market as Record<string, any>)) {
      assignField(target, `${prefix}${key}`, value)
    }
  }
}

export const flattenGameJson_SingBet = (game: any) => {
  const flat: Record<string, any> = {}
  flattenLine(flat, game, '')

  for (const [subKey, prefix] of Object.entries(SUB_LINE_KEYS)) {
    flattenLine(flat, game?.[subKey], prefix)
  }

  return flat
}

export const parseGameList_SingBet = (text: string): any[] => {
  const trimmed = text.trim()

  if (trimmed.startsWith('{')) {
    const json = JSON.parse(trimmed)
    const games = Object.values(json?.response ?? {})
    return games.map((game) => ({ game: flattenGameJson_SingBet(game) }))
  }

  return normalizeEvents(convertXmlStringToJson(trimmed)?.ec)
}

export const fetchOptions = (account: AccountType, proxyAgent?: any) => ({
  method: 'POST',
  headers: {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language':
      'en-US,en;q=0.9,th;q=0.8,zh-CN;q=0.7,zh;q=0.6,ja;q=0.5,cs;q=0.4,zh-TW;q=0.3,ms;q=0.2',
    Origin: getBaseUrl_SingBet(account),
    Referer: `${getBaseUrl_SingBet(account)}transform.php?ver=${SINGBET_VER}`,
    'User-Agent': SINGBET_USER_AGENT,
    ...(account.customIP ? { 'X-Forwarded-For': account.customIP } : {})
  },
  ...(proxyAgent && { agent: proxyAgent })
})

export const getProxyAgent_SingBet = (account: AccountType) => {
  const { status, data } = isProxyConfigValid(account)
  if (!status || account.proxyScope === OPTIONS_PROXY.NONE) {
    return new https.Agent({ rejectUnauthorized: false })
  }

  const { newIpAddress, newPort, newUsername, newPassword } = data
  return new HttpsProxyAgent<string>(
    `http://${newUsername}:${newPassword}@${newIpAddress}:${newPort}`,
    {
      rejectUnauthorized: false
    }
  )
}

const SSL_ERROR_CODES = [
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID'
]

export const getSslErrorMessage_SingBet = (account: AccountType, error: any): string | null => {
  const errorCode = [error?.code, error?.cause?.code, error?.errno, error?.cause?.errno].find(
    Boolean
  )
  if (!SSL_ERROR_CODES.includes(errorCode)) return null

  const domain = account.loginURL.replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  return `Domain ${domain} has an invalid SSL certificate (${errorCode}). Please change Login URL to another domain.`
}
