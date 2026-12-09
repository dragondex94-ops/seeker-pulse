# Seeker Pulse

**Native Solana Seeker mobile app for live CoinGecko market intelligence, price alerts, and 1-tap Jupiter swaps via Seed Vault.**

Built for the **Long Tail Hackathon: Seeker Mobile Apps with CoinGecko Data**.

## Demo Video
Watch the live demo on Solana Seeker: https://youtu.be/jHC2npC_hLw

---

## Key Features
- **Live Solana Markets (Powered by CoinGecko):** Real-time token prices, 24h volume, market cap, and `1H / 24H / 7D` interactive SVG area charts.
- **Token & Contract Address Search:** Search any Solana token by ticker or paste a Solana mint/CA to inspect live price action and trade it immediately.
- **Native Price Alerts & Haptics:** Arm `+5% / +10% / +15% / +25% / +50%` watchers persisted locally via `AsyncStorage` with Android local push notifications and haptic feedback.
- **1-Tap Quick Swap (Jupiter + Seed Vault MWA):** Live Mainnet quotes and DEX routing via Jupiter Swap API v1, signed natively in Solana Seeker Seed Vault with instant Solscan transaction links.

---

## CoinGecko API Integration & Security
- **Zero keys in the APK:** The mobile client never embeds any CoinGecko API key. All market, chart, and search requests route through a dedicated Next.js serverless proxy ([seeker-pulse-api](https://github.com/dragondex94-ops/seeker-pulse-api)) deployed at `https://seeker-pulse-api-cyan.vercel.app` with `30s–60s` response caching.
- **Attribution:** Visible `Powered by CoinGecko` branding in the app header and market footer.

---

## Solana Mobile Stack
- **Expo + React Native (Native Android APK)** built with `@solana-mobile/seeker-connect-react-native`, `@wallet-ui/react-native-kit`, and `@solana/kit`.
- **Seed Vault / MWA Mainnet Flow:** Native `connect()`, Mainnet SOL balance lookup, and raw versioned transaction signing (`signAndSendTransactions`) for Jupiter swaps.

---

## Screenshots
> Add 3–4 screenshots from your Solana Seeker in a `/screenshots` folder (Pulse chart, Alerts push, Quick Swap + Seed Vault approval).

---

## Quick Start (Local Development)

```bash
npm install
npx tsc --noEmit
npx eas-cli@latest build --platform android --profile preview
