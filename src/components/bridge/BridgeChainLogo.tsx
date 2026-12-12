import ethereum from '@/assets/ethereum-chain-logo.svg';
import bnb from '@/assets/bnb-chain-logo.svg';
import polygon from '@/assets/polygon-chain-logo.svg';
import base from '@/assets/base-chain-logo.png';
import solana from '@/assets/solana-chain-logo.png';
import ton from '@/assets/ton-chain-logo.png';
import sui from '@/assets/sui-chain-logo.png';

const logos: Record<string, string> = {
  mainnet: ethereum,
  ethereum,
  bsc: bnb,
  bnb,
  polygon,
  base,
  solana,
  ton,
  sui,
};

export function BridgeChainLogo({ chain }: { chain: string }) {
  const src = logos[chain.toLowerCase()];
  return src ? <img src={src} alt="" aria-hidden="true" className="h-5 w-5 shrink-0 object-contain" /> : null;
}