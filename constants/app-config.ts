import { DappIdentity } from '@solana-mobile/seeker-connect-react-native'
import {
  createSolanaDevnet,
  createSolanaMainnet,
  SolanaCluster,
} from '@wallet-ui/react-native-kit'

export class AppConfig {
  static identity: DappIdentity = {
    name: 'Seeker Pulse',
    uri: 'https://seekerclub.app',
  }
  static networks: SolanaCluster[] = [
    createSolanaMainnet({ url: 'https://api.mainnet-beta.solana.com' }),
    createSolanaDevnet({ url: 'https://api.devnet.solana.com' }),
  ]
}