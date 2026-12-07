import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Linking,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Svg, { Circle, Defs, LinearGradient, Polygon, Polyline, Stop } from 'react-native-svg'
import * as Notifications from 'expo-notifications'
import * as Haptics from 'expo-haptics'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'

const API_BASE = 'https://seeker-pulse-api-cyan.vercel.app'
const ALERTS_STORAGE_KEY = 'seeker_pulse_alerts_v1'
const SOL_MINT = 'So11111111111111111111111111111111111111112'
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const JUP_HOSTS = ['https://api.jup.ag/swap/v1', 'https://lite-api.jup.ag/swap/v1']

const KNOWN_MINTS: Record<string, { mint: string; decimals: number }> = {
  solana: { mint: SOL_MINT, decimals: 9 },
  'usd-coin': { mint: USDC_MINT, decimals: 6 },
  'jupiter-exchange-solana': {
    mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    decimals: 6,
  },
  'render-token': {
    mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof',
    decimals: 8,
  },
  raydium: {
    mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
    decimals: 6,
  },
  'pyth-network': {
    mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
    decimals: 6,
  },
  bonk: {
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    decimals: 5,
  },
  dogwifcoin: {
    mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    decimals: 6,
  },
  dogwifhat: {
    mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    decimals: 6,
  },
  'jito-governance-token': {
    mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
    decimals: 9,
  },
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
})

interface MarketToken {
  id: string
  symbol: string
  name: string
  image?: string
  mint?: string
  decimals?: number
  current_price: number
  market_cap?: number
  total_volume?: number
  price_change_percentage_1h_in_currency?: number
  price_change_percentage_24h?: number
  price_change_percentage_7d_in_currency?: number
  sparkline_in_7d?: { price: number[] }
}

interface PriceAlert {
  id: string
  tokenId: string
  symbol: string
  targetPrice: number
  pct: number
  active: boolean
}

interface JupiterRoutePlanItem {
  swapInfo?: { label?: string }
}

interface JupiterQuote {
  outAmount: string
  priceImpactPct?: string
  routePlan?: JupiterRoutePlanItem[]
}

type TabKey = 'pulse' | 'alerts' | 'trade'
type Timeframe = '1H' | '24H' | '7D'

function isSolanaMint(value: string) {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.trim())
}

function formatUsd(val?: number | null) {
  if (val === undefined || val === null || Number.isNaN(val)) return '$0.00'
  if (val >= 1000) return `$${val.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
  if (val >= 1) return `$${val.toFixed(2)}`
  if (val >= 0.01) return `$${val.toFixed(4)}`
  return `$${val.toFixed(6)}`
}

function formatCompact(val?: number | null) {
  if (!val) return '$0'
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`
  if (val >= 1e6) return `$${(val / 1e6).toFixed(1)}M`
  if (val >= 1e3) return `$${(val / 1e3).toFixed(1)}K`
  return `$${val.toFixed(0)}`
}

export default function HomeScreen() {
  const { account, client, connect, disconnect, sendRawTransaction } = useSeekerWallet()

  const [tab, setTab] = useState<TabKey>('pulse')
  const [tokens, setTokens] = useState<MarketToken[]>([])
  const [selectedId, setSelectedId] = useState<string>('solana')
  const [timeframe, setTimeframe] = useState<Timeframe>('24H')
  const [chartPoints, setChartPoints] = useState<number[]>([])
  const [loadingMarkets, setLoadingMarkets] = useState<boolean>(true)
  const [loadingChart, setLoadingChart] = useState<boolean>(false)
  const [refreshing, setRefreshing] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const [solBalance, setSolBalance] = useState<number | null>(null)

  const [searchQuery, setSearchQuery] = useState<string>('')
  const [searching, setSearching] = useState<boolean>(false)

  const [alerts, setAlerts] = useState<PriceAlert[]>([])
  const [alertPct, setAlertPct] = useState<number>(15)
  const [bannerText, setBannerText] = useState<string | null>(null)

  const [swapSol, setSwapSol] = useState<number>(0.05)
  const [quote, setQuote] = useState<JupiterQuote | null>(null)
  const [quoteHost, setQuoteHost] = useState<string>(JUP_HOSTS[0])
  const [quoteLoading, setQuoteLoading] = useState<boolean>(false)
  const [txLoading, setTxLoading] = useState<boolean>(false)
  const [txStatus, setTxStatus] = useState<string | null>(null)
  const [lastTxSig, setLastTxSig] = useState<string | null>(null)

  const selectedToken = useMemo(
    () => tokens.find((t) => t.id === selectedId) || tokens[0] || null,
    [tokens, selectedId],
  )

  const solPrice = useMemo(() => {
    const sol = tokens.find((t) => t.id === 'solana')
    return sol?.current_price || 60
  }, [tokens])

  const tradeTarget = useMemo(() => {
    if (selectedToken && selectedToken.id !== 'solana') {
      const known = KNOWN_MINTS[selectedToken.id]
      const mint = selectedToken.mint || known?.mint
      if (mint && mint !== SOL_MINT) {
        return {
          symbol: selectedToken.symbol.toUpperCase(),
          price: selectedToken.current_price || 1,
          mint,
          decimals: selectedToken.decimals ?? known?.decimals ?? 6,
        }
      }
    }
    return {
      symbol: 'USDC',
      price: 1,
      mint: USDC_MINT,
      decimals: 6,
    }
  }, [selectedToken])

  useEffect(() => {
    Notifications.requestPermissionsAsync().catch(() => {})
    AsyncStorage.getItem(ALERTS_STORAGE_KEY)
      .then((raw) => {
        if (raw) setAlerts(JSON.parse(raw))
      })
      .catch(() => {})
  }, [])

  const loadBalance = useCallback(async () => {
    if (!account) {
      setSolBalance(null)
      return
    }
    try {
      const res = await client.rpc.getBalance(account.address).send()
      setSolBalance(Number(res.value) / 1e9)
    } catch {
      setSolBalance(null)
    }
  }, [account, client])

  useEffect(() => {
    loadBalance()
  }, [loadBalance])

  const saveAlerts = useCallback(async (next: PriceAlert[]) => {
    setAlerts(next)
    try {
      await AsyncStorage.setItem(ALERTS_STORAGE_KEY, JSON.stringify(next))
    } catch {}
  }, [])

  const fireLocalPush = useCallback(async (title: string, body: string) => {
    setBannerText(`${title} — ${body}`)
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
    try {
      await Notifications.scheduleNotificationAsync({
        content: { title, body, sound: true },
        trigger: null,
      })
    } catch {}
  }, [])

  const loadMarkets = useCallback(async () => {
    try {
      setErrorMsg(null)
      const res = await fetch(`${API_BASE}/api/pulse/markets`)
      const json = await res.json()
      if (!json.ok || !Array.isArray(json.tokens)) {
        throw new Error(json.error || 'Failed to load CoinGecko markets')
      }
      setTokens(json.tokens)

      setAlerts((prev) => {
        let changed = false
        const updated = prev.map((a) => {
          if (!a.active) return a
          const live = (json.tokens as MarketToken[]).find((t) => t.id === a.tokenId)
          if (live && live.current_price >= a.targetPrice) {
            changed = true
            fireLocalPush(
              `${a.symbol.toUpperCase()} Alert Triggered!`,
              `Price hit ${formatUsd(live.current_price)} (target ${formatUsd(a.targetPrice)})`,
            )
            return { ...a, active: false }
          }
          return a
        })
        if (changed) {
          AsyncStorage.setItem(ALERTS_STORAGE_KEY, JSON.stringify(updated)).catch(() => {})
        }
        return updated
      })
    } catch (e) {
      setErrorMsg((e as Error).message)
    } finally {
      setLoadingMarkets(false)
      setRefreshing(false)
    }
  }, [fireLocalPush])

  const loadChart = useCallback(
    async (id: string, tf: Timeframe) => {
      try {
        setLoadingChart(true)
        const days = tf === '7D' ? '7' : '1'
        const res = await fetch(
          `${API_BASE}/api/pulse/chart?id=${encodeURIComponent(id)}&days=${days}`,
        )
        const json = await res.json()
        if (json.ok && Array.isArray(json.prices)) {
          const pts: number[] = json.prices.map((p: [number, number]) => p[1])
          setChartPoints(tf === '1H' ? pts.slice(-14) : pts)
        }
      } catch {
        if (selectedToken?.sparkline_in_7d?.price?.length) {
          setChartPoints(selectedToken.sparkline_in_7d.price.slice(-32))
        }
      } finally {
        setLoadingChart(false)
      }
    },
    [selectedToken],
  )

  useEffect(() => {
    loadMarkets()
    const timer = setInterval(loadMarkets, 30000)
    return () => clearInterval(timer)
  }, [loadMarkets])

  useEffect(() => {
    if (selectedId) {
      loadChart(selectedId, timeframe)
    }
  }, [selectedId, timeframe, loadChart])

  // Fetch live Jupiter quote when Trade tab is active
  const fetchLiveQuote = useCallback(async () => {
    setQuoteLoading(true)
    const lamports = Math.round(swapSol * 1e9)
    const params = `inputMint=${SOL_MINT}&outputMint=${tradeTarget.mint}&amount=${lamports}&slippageBps=100`
    for (const host of JUP_HOSTS) {
      try {
        const res = await fetch(`${host}/quote?${params}`)
        if (!res.ok) continue
        const data = (await res.json()) as JupiterQuote & { error?: string }
        if (data && data.outAmount && !data.error) {
          setQuote(data)
          setQuoteHost(host)
          setQuoteLoading(false)
          return
        }
      } catch {}
    }
    setQuote(null)
    setQuoteLoading(false)
  }, [swapSol, tradeTarget.mint])

  useEffect(() => {
    if (tab === 'trade') {
      fetchLiveQuote()
    }
  }, [tab, fetchLiveQuote])

  const handleSearch = async () => {
    const q = searchQuery.trim()
    if (!q) return
    setSearching(true)
    setErrorMsg(null)
    try {
      const res = await fetch(`${API_BASE}/api/pulse/search?q=${encodeURIComponent(q)}`)
      const json = await res.json()
      if (json.ok && Array.isArray(json.coins) && json.coins.length > 0) {
        const first = json.coins[0]
        const mintAddr = isSolanaMint(q) ? q : first.contract_address || first.address
        const exists = tokens.find((t) => t.id === first.id)
        if (!exists && first.price_usd !== undefined) {
          const added: MarketToken = {
            id: first.id,
            symbol: (first.symbol || 'TKN').toLowerCase(),
            name: first.name || first.symbol,
            mint: mintAddr,
            current_price: Number(first.price_usd || 0),
            price_change_percentage_24h: Number(first.change_24h || 0),
          }
          setTokens((prev) => [added, ...prev])
        } else if (exists && mintAddr && !exists.mint) {
          setTokens((prev) => prev.map((t) => (t.id === first.id ? { ...t, mint: mintAddr } : t)))
        }
        setSelectedId(first.id)
        Haptics.selectionAsync().catch(() => {})
      } else {
        setErrorMsg('No matching Solana token found on CoinGecko')
      }
    } catch (e) {
      setErrorMsg((e as Error).message)
    } finally {
      setSearching(false)
    }
  }

  const handleCreateAlert = () => {
    if (!selectedToken) return
    const targetPrice = selectedToken.current_price * (1 + alertPct / 100)
    const nextAlert: PriceAlert = {
      id: `${selectedToken.id}_${Date.now()}`,
      tokenId: selectedToken.id,
      symbol: selectedToken.symbol.toUpperCase(),
      targetPrice,
      pct: alertPct,
      active: true,
    }
    saveAlerts([nextAlert, ...alerts])
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {})
    setBannerText(`Alert armed: ${nextAlert.symbol} +${alertPct}% (${formatUsd(targetPrice)})`)
  }

  const handleTestPush = async () => {
    const sym = selectedToken ? selectedToken.symbol.toUpperCase() : 'SOL'
    const price = selectedToken ? formatUsd(selectedToken.current_price) : '$0.00'
    await fireLocalPush(
      `Seeker Pulse: ${sym} Alert!`,
      `${sym} moved +${alertPct}% at ${price} — Tap to Quick Trade via Seed Vault`,
    )
  }

  const handleJupiterSwap = async () => {
    if (!account) {
      await connect()
      return
    }
    setTxLoading(true)
    setTxStatus(null)
    setLastTxSig(null)
    try {
      let activeQuote = quote
      let activeHost = quoteHost
      if (!activeQuote) {
        const lamports = Math.round(swapSol * 1e9)
        const params = `inputMint=${SOL_MINT}&outputMint=${tradeTarget.mint}&amount=${lamports}&slippageBps=100`
        for (const host of JUP_HOSTS) {
          const qRes = await fetch(`${host}/quote?${params}`)
          if (qRes.ok) {
            const qData = await qRes.json()
            if (qData?.outAmount) {
              activeQuote = qData
              activeHost = host
              break
            }
          }
        }
      }
      if (!activeQuote) {
        throw new Error('No Jupiter swap route found for this pair')
      }

      const swapRes = await fetch(`${activeHost}/swap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quoteResponse: activeQuote,
          userPublicKey: account.address,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
          prioritizationFeeLamports: 'auto',
        }),
      })
      const swapJson = await swapRes.json()
      if (!swapRes.ok || !swapJson.swapTransaction) {
        throw new Error(swapJson.error || 'Failed to build Jupiter swap transaction')
      }

      const sig = await sendRawTransaction(swapJson.swapTransaction)
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
      setLastTxSig(sig)
      setTxStatus(`Swap confirmed on Mainnet!`)
      loadBalance()
    } catch (e) {
      setTxStatus(`Cancelled / Error: ${(e as Error).message}`)
    } finally {
      setTxLoading(false)
    }
  }

  const formattedQuoteOut = useMemo(() => {
    if (quote?.outAmount) {
      const val = Number(quote.outAmount) / Math.pow(10, tradeTarget.decimals)
      if (!Number.isNaN(val)) {
        return val >= 100 ? val.toFixed(2) : val >= 1 ? val.toFixed(3) : val.toFixed(5)
      }
    }
    if (tradeTarget.price > 0) {
      return ((swapSol * solPrice) / tradeTarget.price).toFixed(2)
    }
    return '0'
  }, [quote, tradeTarget.decimals, tradeTarget.price, swapSol, solPrice])

  const routeLabel = useMemo(() => {
    if (!quote?.routePlan?.length) return 'Jupiter Aggregator'
    const labels = quote.routePlan
      .map((r) => r.swapInfo?.label)
      .filter((x): x is string => Boolean(x))
    const unique = Array.from(new Set(labels)).slice(0, 2)
    return unique.length > 0 ? `Jupiter • ${unique.join(' + ')}` : 'Jupiter Aggregator'
  }, [quote])

  const svgData = useMemo(() => {
    const pts =
      chartPoints.length >= 2
        ? chartPoints
        : selectedToken?.sparkline_in_7d?.price?.slice(-24) || [10, 12, 11, 14, 16, 15, 18]
    const w = 310
    const h = 110
    const min = Math.min(...pts)
    const max = Math.max(...pts)
    const span = max - min || 1
    const coords = pts.map((v, i) => {
      const x = (i / Math.max(1, pts.length - 1)) * w
      const y = h - ((v - min) / span) * (h - 18) - 9
      return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) }
    })
    const lineStr = coords.map((c) => `${c.x},${c.y}`).join(' ')
    const areaStr = `0,${h} ${lineStr} ${w},${h}`
    const last = coords[coords.length - 1]
    return { w, h, lineStr, areaStr, last }
  }, [chartPoints, selectedToken])

  const changePct = useMemo(() => {
    if (!selectedToken) return 0
    if (timeframe === '1H') return selectedToken.price_change_percentage_1h_in_currency ?? 0
    if (timeframe === '7D') return selectedToken.price_change_percentage_7d_in_currency ?? 0
    return selectedToken.price_change_percentage_24h ?? 0
  }, [selectedToken, timeframe])

  const isPos = changePct >= 0

  return (
    <SafeAreaView style={styles.root}>
      {/* HEADER */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoBadge}>
            <Text style={styles.logoIcon}>⚡</Text>
          </View>
          <View>
            <Text style={styles.brandTitle}>Seeker Pulse</Text>
            <Text style={styles.attributionTop}>Powered by CoinGecko</Text>
          </View>
        </View>

        <TouchableOpacity
          onPress={() => (account ? disconnect() : connect())}
          style={[styles.walletBtn, account ? styles.walletBtnActive : null]}
        >
          <Text style={styles.walletBtnText}>
            {account
              ? account.label ||
                `${String(account.address).slice(0, 4)}...${String(account.address).slice(-4)}`
              : 'Connect'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* ALERT BANNER */}
      {bannerText ? (
        <TouchableOpacity onPress={() => setBannerText(null)} style={styles.banner}>
          <Text style={styles.bannerText}>{bannerText}</Text>
          <Text style={styles.bannerClose}>✕</Text>
        </TouchableOpacity>
      ) : null}

      {/* BODY */}
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true)
              loadMarkets()
              loadBalance()
            }}
            tintColor="#a3e635"
          />
        }
      >
        {errorMsg ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        {tab === 'pulse' ? (
          <View style={styles.sectionStack}>
            {/* CONNECTED WALLET BALANCE CARD */}
            {account ? (
              <View style={styles.portfolioCard}>
                <View>
                  <Text style={styles.portfolioLabel}>SEEKER BALANCE (MAINNET)</Text>
                  <Text style={styles.portfolioValue}>
                    {solBalance !== null ? `${solBalance.toFixed(4)} SOL` : 'Loading...'}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <View style={styles.perkBadge}>
                    <Text style={styles.perkBadgeText}>SEED VAULT</Text>
                  </View>
                  <Text style={styles.portfolioUsd}>
                    {solBalance !== null ? formatUsd(solBalance * solPrice) : ''}
                  </Text>
                </View>
              </View>
            ) : null}

            {/* SEARCH */}
            <View style={styles.searchRow}>
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                onSubmitEditing={handleSearch}
                placeholder="Search token or paste Solana CA..."
                placeholderTextColor="#64748b"
                style={styles.searchInput}
              />
              <TouchableOpacity onPress={handleSearch} style={styles.searchBtn}>
                <Text style={styles.searchBtnText}>{searching ? '...' : 'Find'}</Text>
              </TouchableOpacity>
            </View>

            {/* HERO CHART CARD */}
            {loadingMarkets && !selectedToken ? (
              <View style={styles.loadingCard}>
                <ActivityIndicator color="#a3e635" size="large" />
                <Text style={styles.mutedText}>Loading live CoinGecko data...</Text>
              </View>
            ) : selectedToken ? (
              <View style={styles.heroCard}>
                <View style={styles.heroTopRow}>
                  <View>
                    <View style={styles.pairRow}>
                      <View style={styles.pairPill}>
                        <Text style={styles.pairPillText}>
                          {selectedToken.symbol.toUpperCase()}/USD
                        </Text>
                      </View>
                      <Text style={styles.tokenNameMuted}>{selectedToken.name}</Text>
                    </View>
                    <Text style={styles.heroPrice}>
                      {formatUsd(selectedToken.current_price)}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <View style={[styles.chgPill, isPos ? styles.chgPos : styles.chgNeg]}>
                      <Text style={[styles.chgText, isPos ? styles.limeText : styles.roseText]}>
                        {isPos ? '+' : ''}
                        {changePct.toFixed(2)}%
                      </Text>
                    </View>
                    <Text style={styles.mcapText}>
                      MCap {formatCompact(selectedToken.market_cap)}
                    </Text>
                  </View>
                </View>

                {/* SVG AREA CHART */}
                <View style={styles.chartWrap}>
                  {loadingChart ? (
                    <ActivityIndicator color="#a78bfa" style={{ height: 110 }} />
                  ) : (
                    <Svg width="100%" height={112} viewBox={`0 0 ${svgData.w} ${svgData.h}`}>
                      <Defs>
                        <LinearGradient id="pulseGrad" x1="0" y1="0" x2="0" y2="1">
                          <Stop
                            offset="0%"
                            stopColor={isPos ? '#a3e635' : '#fb7185'}
                            stopOpacity="0.38"
                          />
                          <Stop offset="100%" stopColor="#7c3aed" stopOpacity="0" />
                        </LinearGradient>
                      </Defs>
                      <Polygon points={svgData.areaStr} fill="url(#pulseGrad)" />
                      <Polyline
                        fill="none"
                        stroke={isPos ? '#a3e635' : '#fb7185'}
                        strokeWidth="2.8"
                        points={svgData.lineStr}
                      />
                      <Circle
                        cx={svgData.last.x}
                        cy={svgData.last.y}
                        r="7"
                        fill={isPos ? '#a3e635' : '#fb7185'}
                        fillOpacity="0.25"
                      />
                      <Circle
                        cx={svgData.last.x}
                        cy={svgData.last.y}
                        r="3.8"
                        fill={isPos ? '#a3e635' : '#fb7185'}
                      />
                    </Svg>
                  )}
                </View>

                <View style={styles.heroFooter}>
                  <View style={styles.tfRow}>
                    {(['1H', '24H', '7D'] as Timeframe[]).map((tf) => (
                      <TouchableOpacity
                        key={tf}
                        onPress={() => setTimeframe(tf)}
                        style={[styles.tfBtn, timeframe === tf ? styles.tfBtnActive : null]}
                      >
                        <Text
                          style={[
                            styles.tfBtnText,
                            timeframe === tf ? styles.tfBtnTextActive : null,
                          ]}
                        >
                          {tf}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <TouchableOpacity
                    onPress={() => setTab('trade')}
                    style={styles.heroTradeBtn}
                  >
                    <Text style={styles.heroTradeText}>Swap {tradeTarget.symbol} →</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            {/* TRENDING GRID */}
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>SOLANA MARKETS</Text>
              <Text style={styles.volText}>
                24h Vol {formatCompact(selectedToken?.total_volume)}
              </Text>
            </View>

            <View style={styles.grid}>
              {tokens.map((item) => {
                const pct = item.price_change_percentage_24h ?? 0
                const pos = pct >= 0
                const active = item.id === selectedToken?.id
                return (
                  <TouchableOpacity
                    key={item.id}
                    onPress={() => {
                      setSelectedId(item.id)
                      Haptics.selectionAsync().catch(() => {})
                    }}
                    style={[styles.tokCard, active ? styles.tokCardActive : null]}
                  >
                    <View style={styles.tokTop}>
                      <Text style={styles.tokSym}>{item.symbol.toUpperCase()}</Text>
                      <Text style={[styles.tokPct, pos ? styles.limeText : styles.roseText]}>
                        {pos ? '+' : ''}
                        {pct.toFixed(1)}%
                      </Text>
                    </View>
                    <Text style={styles.tokPrice}>{formatUsd(item.current_price)}</Text>
                    <Text style={styles.tokSub} numberOfLines={1}>
                      {item.name}
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </View>
          </View>
        ) : null}

        {tab === 'alerts' ? (
          <View style={styles.sectionStack}>
            <View style={styles.heroCard}>
              <View style={styles.heroTopRow}>
                <View>
                  <Text style={styles.cardHeading}>Create Price Alert</Text>
                  <Text style={styles.mutedText}>
                    CoinGecko live trigger → Android Push + Haptic
                  </Text>
                </View>
                <TouchableOpacity onPress={handleTestPush} style={styles.testPushBtn}>
                  <Text style={styles.testPushText}>Test Push</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.alertTargetBox}>
                <Text style={styles.mutedText}>
                  Target for{' '}
                  <Text style={{ color: '#22d3ee', fontWeight: '800' }}>
                    {selectedToken ? selectedToken.symbol.toUpperCase() : 'SOL'}
                  </Text>
                </Text>
                <Text style={styles.alertTargetVal}>
                  +{alertPct}% (
                  {selectedToken
                    ? formatUsd(selectedToken.current_price * (1 + alertPct / 100))
                    : '$0.00'}
                  )
                </Text>
              </View>

              <View style={styles.pctRow}>
                {[5, 10, 15, 25, 50].map((p) => (
                  <TouchableOpacity
                    key={p}
                    onPress={() => setAlertPct(p)}
                    style={[styles.pctBtn, alertPct === p ? styles.pctBtnActive : null]}
                  >
                    <Text style={[styles.pctBtnText, alertPct === p ? styles.pctTextActive : null]}>
                      +{p}%
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <TouchableOpacity onPress={handleCreateAlert} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Arm Price Alert</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.sectionTitle}>ARMED WATCHERS ({alerts.length})</Text>
            {alerts.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.mutedText}>
                  No alerts armed yet. Tap “Arm Price Alert” or “Test Push” above.
                </Text>
              </View>
            ) : (
              alerts.map((a) => (
                <View key={a.id} style={styles.alertRow}>
                  <View>
                    <Text style={styles.alertTitle}>
                      {a.symbol} • +{a.pct}% ({formatUsd(a.targetPrice)})
                    </Text>
                    <Text style={styles.mutedText}>
                      {a.active ? 'Monitoring CoinGecko feed' : 'Triggered / Paused'}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() =>
                      saveAlerts(
                        alerts.map((x) => (x.id === a.id ? { ...x, active: !x.active } : x)),
                      )
                    }
                    style={[styles.togglePill, a.active ? styles.toggleOn : styles.toggleOff]}
                  >
                    <Text style={styles.toggleText}>{a.active ? 'ON' : 'OFF'}</Text>
                  </TouchableOpacity>
                </View>
              ))
            )}
          </View>
        ) : null}

        {tab === 'trade' ? (
          <View style={styles.sectionStack}>
            <View style={styles.heroCard}>
              <View style={styles.heroTopRow}>
                <View>
                  <Text style={styles.cardHeading}>Quick Swap ({tradeTarget.symbol})</Text>
                  <Text style={styles.mutedText}>Jupiter Mainnet • Seed Vault MWA</Text>
                </View>
                <View style={styles.perkBadge}>
                  <Text style={styles.perkBadgeText}>JUPITER V1</Text>
                </View>
              </View>

              <View style={styles.tradeBox}>
                <View style={styles.heroTopRow}>
                  <Text style={styles.tradeLabel}>PAY (SOL)</Text>
                  <Text style={styles.mutedText}>
                    {solBalance !== null ? `Bal: ${solBalance.toFixed(4)} SOL` : ''}
                  </Text>
                </View>
                <Text style={styles.tradeVal}>{swapSol} SOL</Text>
                <View style={styles.pctRow}>
                  {[0.01, 0.05, 0.1, 0.25, 0.5].map((amt) => (
                    <TouchableOpacity
                      key={amt}
                      onPress={() => setSwapSol(amt)}
                      style={[styles.pctBtn, swapSol === amt ? styles.pctBtnActive : null]}
                    >
                      <Text
                        style={[
                          styles.pctBtnText,
                          swapSol === amt ? styles.pctTextActive : null,
                        ]}
                      >
                        {amt}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              <View style={styles.tradeBox}>
                <View style={styles.heroTopRow}>
                  <Text style={styles.tradeLabel}>RECEIVE ({tradeTarget.symbol})</Text>
                  <TouchableOpacity onPress={fetchLiveQuote}>
                    <Text style={styles.refreshQuoteText}>
                      {quoteLoading ? 'Quoting...' : 'Refresh ↻'}
                    </Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.tradeOut}>
                  ≈ {formattedQuoteOut} {tradeTarget.symbol}
                </Text>
                <Text style={styles.mutedText}>
                  {routeLabel}
                  {quote?.priceImpactPct
                    ? ` • Impact: ${(Number(quote.priceImpactPct) * 100).toFixed(2)}%`
                    : ''}
                </Text>
              </View>

              <TouchableOpacity
                disabled={txLoading}
                onPress={handleJupiterSwap}
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>
                  {txLoading
                    ? 'Waiting for Seed Vault...'
                    : account
                      ? `Swap ${swapSol} SOL → ${tradeTarget.symbol}`
                      : 'Connect Seeker Wallet'}
                </Text>
              </TouchableOpacity>

              {txStatus ? <Text style={styles.txStatus}>{txStatus}</Text> : null}

              {lastTxSig ? (
                <TouchableOpacity
                  onPress={() => Linking.openURL(`https://solscan.io/tx/${lastTxSig}`)}
                  style={styles.solscanBtn}
                >
                  <Text style={styles.solscanBtnText}>
                    View on Solscan ({lastTxSig.slice(0, 8)}...) →
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        ) : null}

        <Text style={styles.footerAttr}>
          Market prices, volume &amp; charts Powered by CoinGecko
        </Text>
      </ScrollView>

      {/* BOTTOM TABS */}
      <View style={styles.tabBar}>
        {(
          [
            { key: 'pulse', label: 'Pulse' },
            { key: 'alerts', label: 'Alerts' },
            { key: 'trade', label: 'Quick Trade' },
          ] as { key: TabKey; label: string }[]
        ).map((item) => {
          const active = tab === item.key
          return (
            <TouchableOpacity
              key={item.key}
              onPress={() => {
                setTab(item.key)
                Haptics.selectionAsync().catch(() => {})
              }}
              style={[styles.tabItem, active ? styles.tabItemActive : null]}
            >
              <Text style={[styles.tabLabel, active ? styles.tabLabelActive : null]}>
                {item.label}
              </Text>
            </TouchableOpacity>
          )
        })}
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#070815' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#090b1b',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(139, 92, 246, 0.2)',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logoBadge: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#7c3aed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoIcon: { fontSize: 18, color: '#ffffff' },
  brandTitle: { color: '#f8fafc', fontSize: 16, fontWeight: '900' },
  attributionTop: { color: '#a3e635', fontSize: 10, fontWeight: '700' },
  walletBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.45)',
  },
  walletBtnActive: { borderColor: '#a3e635' },
  walletBtnText: { color: '#ede9fe', fontSize: 12, fontWeight: '800' },
  banner: {
    marginHorizontal: 14,
    marginTop: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#13102e',
    borderWidth: 1,
    borderColor: '#a3e635',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bannerText: { color: '#f8fafc', fontSize: 12, fontWeight: '700', flex: 1, marginRight: 8 },
  bannerClose: { color: '#a3e635', fontSize: 14, fontWeight: '900' },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, paddingBottom: 28, gap: 12 },
  sectionStack: { gap: 12 },
  portfolioCard: {
    backgroundColor: '#12102c',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(163, 230, 53, 0.35)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  portfolioLabel: { color: '#94a3b8', fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  portfolioValue: { color: '#ffffff', fontSize: 20, fontWeight: '900', marginTop: 2 },
  portfolioUsd: { color: '#a3e635', fontSize: 13, fontWeight: '800', marginTop: 4 },
  errorBox: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(244, 63, 94, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(244, 63, 94, 0.4)',
  },
  errorText: { color: '#fda4af', fontSize: 12, fontWeight: '600' },
  searchRow: { flexDirection: 'row', gap: 8 },
  searchInput: {
    flex: 1,
    backgroundColor: '#0e1124',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.22)',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#f8fafc',
    fontSize: 13,
  },
  searchBtn: {
    backgroundColor: '#8b5cf6',
    borderRadius: 14,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  searchBtnText: { color: '#ffffff', fontWeight: '800', fontSize: 13 },
  loadingCard: {
    padding: 36,
    borderRadius: 22,
    backgroundColor: '#0e1124',
    alignItems: 'center',
    gap: 10,
  },
  heroCard: {
    backgroundColor: '#101228',
    borderRadius: 22,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.25)',
    gap: 12,
  },
  heroTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  pairRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pairPill: {
    backgroundColor: 'rgba(139, 92, 246, 0.28)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  pairPillText: { color: '#ddd6fe', fontSize: 11, fontWeight: '900' },
  tokenNameMuted: { color: '#94a3b8', fontSize: 12, fontWeight: '600' },
  heroPrice: { color: '#ffffff', fontSize: 28, fontWeight: '900', marginTop: 4 },
  chgPill: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4 },
  chgPos: { backgroundColor: 'rgba(163, 230, 53, 0.18)' },
  chgNeg: { backgroundColor: 'rgba(251, 113, 133, 0.18)' },
  chgText: { fontSize: 12, fontWeight: '900' },
  limeText: { color: '#a3e635' },
  roseText: { color: '#fb7185' },
  mcapText: { color: '#94a3b8', fontSize: 11, marginTop: 4 },
  chartWrap: { height: 114, justifyContent: 'center' },
  heroFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  tfRow: { flexDirection: 'row', gap: 6 },
  tfBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: '#090b1b',
  },
  tfBtnActive: { backgroundColor: '#8b5cf6' },
  tfBtnText: { color: '#94a3b8', fontSize: 11, fontWeight: '800' },
  tfBtnTextActive: { color: '#ffffff' },
  heroTradeBtn: {
    backgroundColor: '#a3e635',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
  },
  heroTradeText: { color: '#030712', fontSize: 12, fontWeight: '900' },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { color: '#ddd6fe', fontSize: 11, fontWeight: '900', letterSpacing: 1 },
  volText: { color: '#22d3ee', fontSize: 11, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10 },
  tokCard: {
    width: '48.3%',
    backgroundColor: '#0e1124',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  tokCardActive: {
    borderColor: '#a3e635',
    backgroundColor: 'rgba(139, 92, 246, 0.16)',
  },
  tokTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  tokSym: { color: '#ffffff', fontSize: 13, fontWeight: '900' },
  tokPct: { fontSize: 11, fontWeight: '800' },
  tokPrice: { color: '#e2e8f0', fontSize: 15, fontWeight: '800', marginTop: 4 },
  tokSub: { color: '#64748b', fontSize: 11, marginTop: 2 },
  cardHeading: { color: '#ffffff', fontSize: 16, fontWeight: '900' },
  mutedText: { color: '#94a3b8', fontSize: 12 },
  testPushBtn: {
    backgroundColor: '#a3e635',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  testPushText: { color: '#030712', fontSize: 11, fontWeight: '900' },
  alertTargetBox: {
    backgroundColor: '#090b1b',
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  alertTargetVal: { color: '#a3e635', fontSize: 13, fontWeight: '900' },
  pctRow: { flexDirection: 'row', gap: 6, marginTop: 6 },
  pctBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#090b1b',
    borderWidth: 1,
    borderColor: '#1e293b',
    alignItems: 'center',
  },
  pctBtnActive: { backgroundColor: '#8b5cf6', borderColor: '#a78bfa' },
  pctBtnText: { color: '#cbd5e1', fontSize: 12, fontWeight: '800' },
  pctTextActive: { color: '#ffffff' },
  primaryBtn: {
    backgroundColor: '#8b5cf6',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  primaryBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '900' },
  emptyBox: { padding: 18, borderRadius: 14, backgroundColor: '#0e1124', alignItems: 'center' },
  alertRow: {
    backgroundColor: '#0e1124',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.2)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  alertTitle: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
  togglePill: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999 },
  toggleOn: { backgroundColor: 'rgba(163, 230, 53, 0.22)' },
  toggleOff: { backgroundColor: '#1e293b' },
  toggleText: { color: '#e2e8f0', fontSize: 11, fontWeight: '900' },
  perkBadge: {
    backgroundColor: 'rgba(34, 211, 238, 0.15)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  perkBadgeText: { color: '#22d3ee', fontSize: 10, fontWeight: '900' },
  tradeBox: { backgroundColor: '#090b1b', borderRadius: 14, padding: 12, gap: 6 },
  tradeLabel: { color: '#94a3b8', fontSize: 10, fontWeight: '800' },
  tradeVal: { color: '#ffffff', fontSize: 22, fontWeight: '900' },
  tradeOut: { color: '#a3e635', fontSize: 20, fontWeight: '900' },
  refreshQuoteText: { color: '#22d3ee', fontSize: 11, fontWeight: '800' },
  txStatus: { color: '#a3e635', fontSize: 12, fontWeight: '700', textAlign: 'center', marginTop: 4 },
  solscanBtn: {
    backgroundColor: 'rgba(34, 211, 238, 0.14)',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(34, 211, 238, 0.35)',
  },
  solscanBtnText: { color: '#22d3ee', fontSize: 12, fontWeight: '800' },
  footerAttr: { color: '#64748b', fontSize: 11, textAlign: 'center', marginTop: 8 },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#090b1b',
    borderTopWidth: 1,
    borderTopColor: 'rgba(139, 92, 246, 0.2)',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  tabItem: { flex: 1, paddingVertical: 10, borderRadius: 14, alignItems: 'center' },
  tabItemActive: { backgroundColor: 'rgba(139, 92, 246, 0.25)' },
  tabLabel: { color: '#94a3b8', fontSize: 12, fontWeight: '800' },
  tabLabelActive: { color: '#a3e635' },
})