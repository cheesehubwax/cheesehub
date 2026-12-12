import { Layout } from '@/components/Layout';
import { useAdminAccess } from '@/hooks/useAdminAccess';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '@/components/ui/accordion';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { FlowDiagram, type FlowStep } from '@/components/admin/FlowDiagram';
import { ShieldCheck, ArrowLeft } from '@phosphor-icons/react';
import { Link } from 'react-router-dom';

/* ── helper badges ── */
function ContractBadge({ name }: { name: string }) {
  return <Badge variant="outline" className="font-mono text-[11px]">{name}</Badge>;
}
function OwnerBadge({ owner }: { owner: string }) {
  const color = owner === 'CHEESE team'
    ? 'bg-cheese/20 text-cheese border-cheese/30'
    : owner === 'WaxDAO'
      ? 'bg-blue-500/20 text-blue-300 border-blue-500/30'
      : owner === 'NFTHive'
        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
        : 'bg-muted text-muted-foreground border-border';
  return <Badge className={`${color} text-[11px]`}>{owner}</Badge>;
}

/* ── flow data ── */
const adsFlow: FlowStep[] = [
  {
    label: 'Ad Payment (WAX)',
    items: [
      { pct: '10%', dest: 'cheeseburner', highlight: 'burn' },
      { pct: '20%', dest: 'cheesepowerz', highlight: 'power' },
      { pct: '20%', dest: 'ram.chz', highlight: 'stake' },
      { pct: '50%', dest: 'Swapped to CHEESE on Alcor (plus any rounding remainder)', highlight: 'swap' },
    ],
  },
  {
    label: 'Resulting CHEESE',
    items: [
      { pct: '66%', dest: 'Nulled (eosio.null)', highlight: 'burn' },
      { pct: '34%', dest: 'xcheeseliqst (liquidity)', highlight: 'liq' },
    ],
  },
];

const feefeeCheesePath: FlowStep[] = [
  {
    label: 'User pays CHEESE (20% discount)',
    items: [
      { pct: '66%', dest: 'Nulled (eosio.null)', highlight: 'burn' },
      { pct: '34%', dest: 'xcheeseliqst (liquidity)', highlight: 'liq' },
    ],
  },
  {
    label: 'User receives',
    items: [
      { pct: '—', dest: 'WAXDAO tokens (inline, two-pool pricing)', highlight: 'neutral' },
    ],
  },
];

const feefeeWaxPath: FlowStep[] = [
  {
    label: 'User pays 265 WAX',
    items: [
      { pct: '215', dest: 'Swapped to WAXDAO for user via Alcor Pool 1236', highlight: 'swap' },
      { pct: '50', dest: 'Sent to cheeseburner', highlight: 'burn' },
    ],
  },
];

const powerupFlow: FlowStep[] = [
  {
    label: 'User sends CHEESE to cheesepowerz contract',
    items: [
      { pct: '100%', dest: 'CHEESE nulled (eosio.null)', highlight: 'burn' },
    ],
  },
  {
    label: 'Contract calculates WAX equivalent via Alcor pool rate',
    items: [
      { pct: '—', dest: 'WAX from contract reserves used for eosio powerup action', highlight: 'power' },
    ],
  },
  {
    label: 'WAX reserves funded by',
    items: [
      { pct: '5%', dest: 'cheeseburner (vote reward allocation)', highlight: 'stake' },
      { pct: '20%', dest: 'cheesebannad (ad revenue allocation)', highlight: 'fee' },
      { pct: '25%', dest: 'ram.chz (WAX from RAM sold back to the contract)', highlight: 'fee' },
      { pct: '—', dest: 'WAX vote rewards (direct staking rewards)', highlight: 'swap' },
    ],
  },
];

const powerzCompoundFlow: FlowStep[] = [
  {
    label: 'Hourly check (power-compound runner, cheesepowerz@compound)',
    items: [
      { pct: '24h 5m', dest: 'eosio::claimgbmvote once the last claim is 24h + 5m old', highlight: 'swap' },
      { pct: '> 400', dest: 'Liquid WAX above 400 → eosio::delegatebw to own CPU', highlight: 'stake' },
      { pct: '400', dest: 'Liquid WAX reserve kept for powerups', highlight: 'power' },
    ],
  },
];

const cryptFreeFlow: FlowStep[] = [
  {
    label: 'crypt.cheese::sendfree — text, NFTs, links, reactions and controls',
    items: [
      { pct: '0', dest: 'CHEESE paid by the sender (their account still supplies CPU/NET)', highlight: 'neutral' },
      { pct: '80%', dest: 'Of the 0.0100 CHEESE per-part fee, paid from the sponsor balance → nulled (eosio.null)', highlight: 'burn' },
      { pct: '20%', dest: 'Of that fee, from the sponsor balance → xcheeseliqst', highlight: 'liq' },
      { pct: '—', dest: 'Recipients are notified by the action itself; no 0.0001 CHEESE transfer', highlight: 'neutral' },
    ],
  },
  {
    label: 'Sponsor budget (budget table)',
    items: [
      { pct: 'Deposit', dest: 'Only the funder account, memo "CHEESECrypt sponsor deposit" (deposit box on the crypt.cheese monitor card)', highlight: 'fee' },
      { pct: '200 / 24h', dest: 'Default cap per 24-hour chain-time window, set with setbudget; no per-sender limit', highlight: 'neutral' },
      { pct: 'Used up', dest: 'Off, unfunded or cap reached → the app sends the paid way until the next window', highlight: 'neutral' },
    ],
  },
];

const cryptFlow: FlowStep[] = [
  {
    label: 'User pays CHEESE to crypt.cheese (same transaction as sendmsg or payfee)',
    items: [
      { pct: '80%', dest: 'Nulled (eosio.null)', highlight: 'burn' },
      { pct: '20%', dest: 'xcheeseliqst (liquid staking)', highlight: 'liq' },
      { pct: '0.0001', dest: 'CHEESE per part delivered to each recipient with the encrypted copy (not split)', highlight: 'neutral' },
      { pct: 'Change', dest: 'Refunded to the sender inline', highlight: 'neutral' },
    ],
  },
  {
    label: 'Contract holds no user funds',
    items: [
      { pct: '—', dest: 'Pending rows exist only mid-transaction; reclaim refunds any orphan', highlight: 'neutral' },
      { pct: '—', dest: 'The only CHEESE kept is the sponsor balance; takesponsor returns it to the funder', highlight: 'neutral' },
    ],
  },
];

const cryptTipFlow: FlowStep[] = [
  {
    label: '/tip in a chat (always paid and Anchor-signed)',
    items: [
      { pct: 'Tip', dest: 'Direct transfer from the sender to the message author — never through crypt.cheese', highlight: 'neutral' },
      { pct: 'Fee', dest: 'The tip card is an ordinary paid message in the same transaction', highlight: 'fee' },
    ],
  },
];

const nullWaxFlow: FlowStep[] = [
  {
    label: 'User calls burn() → claims WAX vote rewards',
    items: [
      { pct: '20%', dest: 'Re-staked as CPU (increases vote weight)', highlight: 'stake' },
      { pct: '5%', dest: 'Sent to cheesepowerz account', highlight: 'power' },
      { pct: '75%', dest: 'Swapped to CHEESE on Alcor (pool 1252)', highlight: 'swap' },
    ],
  },
];

const nullCheeseFlow: FlowStep[] = [
  {
    label: 'Resulting CHEESE from swap',
    items: [
      { pct: '85%', dest: 'Nulled (eosio.null)', highlight: 'burn' },
      { pct: '15%', dest: 'xcheeseliqst (liquidity)', highlight: 'liq' },
    ],
  },
];

const ramBuyFlow: FlowStep[] = [
  {
    label: 'User sends CHEESE to ram.chz',
    items: [
      { pct: '80%', dest: 'Nulled (eosio.null)', highlight: 'burn' },
      { pct: '20%', dest: 'xcheeseliqst (liquid staking)', highlight: 'liq' },
    ],
  },
  {
    label: 'Contract delivers RAM',
    items: [
      { pct: '—', dest: 'WAX from contract reserve → eosio::buyram for recipient', highlight: 'power' },
      { pct: '0.5%', dest: 'Spread kept by protocol (anti-arb)', highlight: 'fee' },
    ],
  },
];

const ramSellFlow: FlowStep[] = [
  {
    label: 'User transfers RAM bytes to ram.chz',
    items: [
      { pct: '—', dest: 'Paid in CHEESE from the payout pool at Alcor rate − 0.5%', highlight: 'neutral' },
    ],
  },
  {
    label: 'WAX from eosio::sellram',
    items: [
      { pct: '25%', dest: 'Self-staked to CPU', highlight: 'stake' },
      { pct: '25%', dest: 'cheesepowerz', highlight: 'power' },
      { pct: '25%', dest: 'cheeseburner', highlight: 'burn' },
      { pct: '25%', dest: 'Buys CHEESE on Alcor → nulled immediately', highlight: 'swap' },
    ],
  },
];

const ramReserveFlow: FlowStep[] = [
  {
    label: 'WAX reserve top-ups',
    items: [
      { pct: '—', dest: 'Own WAX vote rewards, harvested max once per 24h', highlight: 'stake' },
      { pct: '—', dest: 'Manual "Fund WAX Pool" claim (any wallet)', highlight: 'swap' },
      { pct: '20%', dest: 'Of every CHEESEAds banner rental (cheesebannad)', highlight: 'fee' },
    ],
  },
  {
    label: 'CHEESE payout pool top-ups',
    items: [
      { pct: '—', dest: 'Anyone sends CHEESE with memo "deposit" (donation, no RAM back)', highlight: 'liq' },
    ],
  },
];

const airFlow: FlowStep[] = [
  {
    label: 'Snapshot',
    items: [
      { pct: '—', dest: 'Token holders, NFT collectors or Alcor LP positions', highlight: 'neutral' },
    ],
  },
  {
    label: 'Distribute',
    items: [
      { pct: 'Fixed', dest: 'Same amount to each recipient', highlight: 'neutral' },
      { pct: 'Equal', dest: 'Total split evenly', highlight: 'neutral' },
      { pct: 'Pro-rata', dest: 'Weighted by holding size', highlight: 'neutral' },
    ],
  },
  {
    label: 'Send (batched, user-signed)',
    items: [
      { pct: 'Tokens', dest: 'token contract transfers', highlight: 'neutral' },
      { pct: 'NFTs', dest: 'atomicassets::transfer (one per recipient, all IDs)', highlight: 'neutral' },
      { pct: 'RAM', dest: 'CHEESE transfer to ram.chz per recipient (memo = receiver)', highlight: 'burn' },
    ],
  },
];

/* ── automation jobs ── */
const automation = [
  {
    name: 'Daily CPU powerup',
    schedule: 'Once daily (GitHub Actions)',
    detail: 'Powers up eligible CHEESE stakers with CPU/NET via cheesepowerz. Vote reward claiming is handled by the power-compound runner below.',
  },
  {
    name: 'Power-compound runner',
    schedule: 'Hourly at minute 23 (GitHub Actions)',
    detail: 'Signs with the restricted cheesepowerz@compound key, which is linked only to eosio::claimgbmvote and eosio::delegatebw. Claims cheesepowerz vote rewards once 24h + 5m have passed since the last claim, waits for the claim to become irreversible, then stakes any liquid WAX above the 400 WAX reserve to its own CPU. Runs only when the POWER_COMPOUND_ENABLED repository variable is true. Note: the key\'s action links limit which actions it can sign, not their arguments — the 400 WAX reserve and own-CPU-only staking are runner rules.',
  },
  {
    name: 'Powerup watchdog',
    schedule: 'Daily, after the powerup run',
    detail: 'Verifies the daily powerup job actually ran and succeeded, so a silent failure does not go unnoticed.',
  },
  {
    name: 'RAM price recorder',
    schedule: 'Twice daily (12h slots, retried within each slot)',
    detail: 'Samples the WAX and CHEESE price of RAM and appends one sample per 12-hour UTC slot to a separate data branch. This history feeds the CHEESERam price charts (24h / 7d / all).',
  },
  {
    name: 'Token price recorder',
    schedule: 'Once per UTC day (four attempts)',
    detail: 'Records the WAX price of every priced Alcor token plus the WAX/USD rate to the token-price-data branch, and refreshes the verified token registry and the daily currency rates file (fiat, BTC and ETH per USD). CHEESEFolio uses it to value past trades; the Treasuries tab uses the same rates to show figures in USD, BTC or ETH. Public market data only.',
  },
  {
    name: 'Protocol treasuries logger',
    schedule: 'Once per UTC day (six attempts)',
    detail: 'GitHub workflow "Protocol Reserves History". Records what the 13 protocol accounts hold — liquid tokens, staked WAX, RAM and open liquidity positions — plus that moment\'s prices to the public protocol-history-data branch. It writes amounts and prices only, never a combined total; the admin-only Treasuries tab does the sums. A day is written only when every reading succeeded.',
  },
  {
    name: 'Protocol treasuries rebuild',
    schedule: 'Manual, one-off (about 12–15 minutes)',
    detail: 'GitHub workflow "Protocol Reserves History Rebuild". Replays chain history to fill in every day back to the first protocol account (late December 2024), verifying the result against a live reading. Days already recorded are kept. Liquidity positions were only recorded from 12 Sep 2026, so earlier days leave them out and are marked; held tokens are valued at Alcor\'s daily market price for that day.',
  },
  {
    name: 'RAM/CHEESE trader',
    schedule: 'Runs on the owner\'s own machine (not GitHub)',
    detail: 'Private local runner for rambo.chz, signing with the restricted ramtrader permission (linked only to cheeseburger::transfer, eosio::ramtransfer and ram.chz::claimvotes). Buys up to 100 CHEESE of RAM through ram.chz every 3 days (smaller or deferred when the contract\'s WAX reserve is low), sells when about 1% in profit without taking the payout pool below 100 CHEESE, keeps 5,000 CHEESE working capital and splits recorded profit 50% nulled / 50% xcheeseliqst. Tops up its own CPU through CHEESEUp. CHEESEHub does not host or run it and holds no key.',
  },
  {
    name: 'CHEESEAnal LP snapshotter',
    schedule: 'Twice daily (12h slots, eight ~3-hourly retries per slot)',
    detail: 'Records one liquidity snapshot per half-day UTC slot to the lp-history-data branch, covering every CHEESE and HOLE pool over the minimum on Alcor, Defibox and TacoSwap: pool liquidity in USD and tokens, CHEESE price per pair, providers and their positions (with each position\'s price range and in-range state), and daily volumes (Defibox market data plus full 24h TacoSwap exchangelog sweeps, once per UTC day). This history feeds the entire CHEESEAnal page at /anal — overview graphs, pool and account details, mini graphs, and the departed-providers tombstone — which is strictly snapshot-only and never reads live chain data.',
  },
];

/* ── dApp sections ── */
interface DApp {
  id: string;
  name: string;
  contracts: string[];
  owner: string;
  description: string;
  details?: string[];
  feeNote?: string;
  flows?: { title: string; steps: FlowStep[] }[];
  pricingNote?: string;
}

const dapps: DApp[] = [
  {
    id: 'ram',
    name: 'CHEESERam',
    contracts: ['ram.chz'],
    owner: 'CHEESE team',
    description: 'Two-way RAM gateway for CHEESE, live at /ram and public in the header. Buying: the user sends CHEESE to ram.chz, the contract values it in WAX using the live Alcor CHEESE/WAX pool minus a 0.5% spread, then spends that much WAX from its own liquid reserve on eosio::buyram for the recipient. Its WAX reserve also receives 20% of every CHEESEAds banner rental. The user\'s CHEESE is never sold — 80% (plus rounding remainder) is nulled and 20% goes to xcheeseliqst. Selling: the user transfers RAM bytes to ram.chz and is paid CHEESE out of the contract\'s payout pool at the Alcor rate minus 0.5%; the WAX proceeds are split four ways and the buyback CHEESE is nulled on arrival. Anyone can top the payout pool up by sending CHEESE with the memo "deposit", and anyone can trigger the contract\'s own vote-reward claim from the "Fund WAX Pool" box (claimvotes takes the caller as an argument).',
    pricingNote: '0.5% spread per side, plus WAX\'s 0.5% system sellram fee and the Alcor pool fee — a full buy-then-sell round trip costs roughly 1.5–2%. Buys are bounded by min/max CHEESE and a per-trade pool-impact cap; sells are bounded by min/max bytes and switch off when the CHEESE payout pool falls below its floor.',
    flows: [
      { title: 'Buy RAM with CHEESE', steps: ramBuyFlow },
      { title: 'Sell RAM for CHEESE', steps: ramSellFlow },
      { title: 'Reserve & Pool Top-ups', steps: ramReserveFlow },
    ],
  },
  {
    id: 'air',
    name: 'CHEESEAir',
    contracts: ['cheeseburger', 'atomicassets', 'ram.chz'],
    owner: 'CHEESE team',
    description: 'Airdrop dashboard at /air, public in the header. Snapshots holders of any WAX token, collectors of any NFT collection, or Alcor liquidity providers (LP positions aggregated by USD value across all fee tiers, in-range positions only), then splits and sends the drop. Three distribution modes: fixed each, equal split of a total, and pro-rata by holding size. Tokens go out as ordinary token-contract transfers, NFTs as one atomicassets::transfer per recipient carrying all of their asset IDs, and RAM as one CHEESE transfer to ram.chz per recipient with the receiver in the memo. Sends are batched into multi-action transactions (default 15 per transaction), with CSV export, resource (RAM/CPU/NET) cost estimates payable in CHEESE, and an optional "sell RAM for CHEESE" box for reclaiming leftover bytes. No dedicated contract — everything is signed client-side by the user.',
    feeNote: 'No platform fee. Users pay only the resources and the tokens/NFTs/RAM they choose to send.',
    flows: [{ title: 'Airdrop Flow', steps: airFlow }],
  },
  {
    id: 'null',
    name: 'CHEESENull',
    contracts: ['cheeseburner'],
    owner: 'CHEESE team',
    description: 'Automated CHEESE nulling engine powered by the cheeseburner smart contract. Anyone can call its burn() action, which claims WAX vote rewards, swaps the majority to CHEESE via Alcor DEX, and nulls 85% of the resulting CHEESE (sent to eosio.null). The remaining 15% goes to xcheeseliqst. A portion of the WAX is also re-staked and allocated to the powerup contract. No CHEESE is sent by the user — everything is funded by vote rewards, plus the WAX cheeseburner receives from CHEESEAds (10% of each rental), CHEESERam (25% of RAM sale proceeds) and CHEESEFeeFee (50 WAX per WAX-paid fee). No caller reward.',
    flows: [
      { title: 'WAX Vote Rewards Split', steps: nullWaxFlow },
      { title: 'Resulting CHEESE Split', steps: nullCheeseFlow },
    ],
  },
  {
    id: 'ads',
    name: 'CHEESEAds',
    contracts: ['cheesebannad'],
    owner: 'CHEESE team',
    description: 'Banner ad rental system for CHEESEHub. Users rent ad slots for a daily WAX fee. Each rental\'s WAX is split 10% to cheeseburner, 20% to cheesepowerz, 20% to ram.chz (RAM reserve) and 50% swapped to CHEESE on Alcor, of which 66% is nulled and 34% goes to xcheeseliqst; any rounding remainder joins the buyback. This split took effect with the November 2026 contract update — before it, rentals went 25% cheeseburner, 25% cheesepowerz and 50% buyback, with nothing to ram.chz. The stats bar on /bannerads shows the running WAX sent to ram.chz. The contract\'s admins table also decides who can open this admin section and whose public rooms appear in CHEESECrypt\'s Discover list.',
    pricingNote: '100 WAX/day exclusive • 70 WAX/day shared (30% off) • cheesepromoz accounts get 50% discount (stacks with shared)',
    flows: [{ title: 'Fee Flow', steps: adsFlow }],
  },
  {
    id: 'feefee',
    name: 'CHEESEFeeFee',
    contracts: ['cheesefeefee'],
    owner: 'CHEESE team',
    description: 'Fee routing contract used by WaxDAO-powered dApps (Farm, DAO). Users can pay creation fees in CHEESE (at a 20% discount) or in WAX. The contract handles token swaps and distributes proceeds to nulling and liquidity.',
    flows: [
      { title: 'CHEESE Payment Path', steps: feefeeCheesePath },
      { title: 'WAX Payment Path', steps: feefeeWaxPath },
    ],
  },
  {
    id: 'powerup',
    name: 'CHEESEUp',
    contracts: ['cheesepowerz'],
    owner: 'CHEESE team',
    description: 'Smart contract that converts CHEESE into CPU/NET resources for WAX users. Users send CHEESE (with configurable min/max limits) to the cheesepowerz contract. The contract nulls 100% of the received CHEESE, calculates the WAX equivalent using the live Alcor pool rate, then executes the eosio powerup action from its WAX reserves. Memo format supports custom CPU/NET split and gifting to other accounts. WAX reserves are replenished by cheeseburner (5% of its vote rewards), cheesebannad (20% of ad rentals) and ram.chz (25% of RAM sale proceeds). Its own vote rewards are claimed and compounded automatically: every 24h + 5m the power-compound runner claims them, keeps 400 WAX liquid, and stakes any excess to cheesepowerz\'s own CPU.',
    feeNote: 'No platform fee on top. User pays in CHEESE which is fully nulled. WAX reserves fund the powerup.',
    flows: [
      { title: 'PowerUp Flow', steps: powerupFlow },
      { title: 'Vote Reward Automation', steps: powerzCompoundFlow },
    ],
  },
  {
    id: 'crypt',
    name: 'CHEESECrypt',
    contracts: ['crypt.cheese'],
    owner: 'CHEESE team',
    description: 'End-to-end encrypted messaging on WAX. Direct chats, invite groups, public rooms, NFT shares, voice notes, reactions, tips and moderation controls are encrypted in the browser with keys locked to the user\'s WAX account through Anchor; the chain only carries ciphertext. crypt.cheese is a blind, zero-custody fee router: it registers no rooms, members or roles, and room authority, moderation and edits are enforced by the app, not the contract. Everyday messages are now free to the sender, paid for from a sponsor budget; voice, join requests, tips and the one-off fees stay user-paid.',
    details: [
      'Free messages (sendfree): text, NFT, link, reaction and control messages cost the sender no CHEESE. The contract pays the usual 0.0100 CHEESE per-part platform fee from its sponsor balance with the same 80/20 split, and skips the 0.0001 recipient transfer. The app uses this path only after reading an enabled, funded budget that covers the message.',
      'Sponsor budget: only the funder account can add to it (memo "CHEESECrypt sponsor deposit"). Spending is capped per 24-hour window on chain time (default 200 CHEESE) with no per-sender limit, so one account could use a whole day\'s budget. When it is off, empty or used up, messages go the paid way until the next window. setbudget sets the cap, switch and funder; takesponsor returns unspent funds. The crypt.cheese card on the monitor shows status, today\'s usage and balance, and has the deposit box.',
      'Paid path (payment + sendmsg in one transaction): always used for voice batches, join/rejoin requests and tips, and as the fallback for everything else. The fee is split on the spot and any change refunded inline.',
      'One-off fees (payfee): 500 CHEESE key creation (raised from 100 when messages became free), 0.0100 CHEESE key publishing, 100 CHEESE non-refundable public room listing, 0.0100 CHEESE to update or unlist. Restoring or importing an existing key is free.',
      'Instant Messaging (optional): the user adds a "cheesecrypt" permission linked only to crypt.cheese::sendfree, so free messages are signed by a browser-held key with no wallet pop-up. That permission cannot move tokens or call anything else. The key lives only in the tab and is dropped on lock or after the chosen idle limit (4 hours by default; 12, 24 or 72 hours selectable).',
      'Resources: Greymass Fuel is switched off on CHEESECrypt for privacy, so each account pays its own CPU/NET, free messages included.',
      'Public rooms: the Discover list is curated — only listings made by cheesebannad admins are shown, and admins can hide a room from the list on the monitor page (hiding never changes membership or chain data). New public rooms require Quantum Shield by default (ML-KEM-768 + Curve25519, experimental and not independently reviewed). Private invite groups hold up to 8 members, public rooms up to 50.',
      'Shared room key (owner switch, off by default): room messages are sent once to eosio.null in a padded format with no room id on chain, for one normal per-part fee regardless of room size.',
      'Tips: the tip itself is a direct transfer from sender to author in the same transaction and never passes through crypt.cheese; only the message fee does.',
      'Local companions (run on the user\'s own machine, never by CHEESEHub): the Tor helper for private network reads and broadcasts, and Nightcrawler, an optional runner that sends synthetic free messages between accounts the user owns with sendfree-only keys and no paid fallback.',
      'Limits to keep in mind: the chain still shows senders, recipients, message sizes and timing; messages are attributable to the sending account, not deniable; and nothing written to WAX can be deleted. The contract is not audited.',
    ],
    pricingNote: 'Text, NFTs, links, reactions and controls: free while the sponsor budget lasts, otherwise 0.0100 CHEESE per message part plus 0.0001 CHEESE per recipient per part. Voice: 0.0100 per part, up to 30 parts per batch. Join request: 0.0101 total. Key creation 500 CHEESE; public room listing 100 CHEESE, non-refundable. Group fees are shared, never multiplied per member. Max 49 recipients and 35 parts per send.',
    flows: [
      { title: 'Free Message Flow (sponsored)', steps: cryptFreeFlow },
      { title: 'Paid Fee Flow', steps: cryptFlow },
      { title: 'Tips', steps: cryptTipFlow },
    ],
  },
  {
    id: 'amp',
    name: 'CHEESEAmp',
    contracts: ['cheeseamphub'],
    owner: 'CHEESE team',
    description: 'Music NFT player with royalty payouts. NFT collections are deposited to the contract. Each play is logged with a 5-minute cooldown per user. Collection creators can claim CHEESE royalties based on play count (configurable CHEESE per play) from the contract\'s CHEESE balance.',
    feeNote: 'Royalties paid from contract balance — no fee taken from listeners.',
  },
  {
    id: 'drip',
    name: 'CHEESEDrip',
    contracts: ['waxdaoescrow'],
    owner: 'WaxDAO',
    description: 'Escrow-based token drip service. Creators deposit tokens and set a schedule; receivers claim payouts over time. Managed entirely by the WaxDAO escrow contract.',
    feeNote: 'No CHEESE-specific fees. Fees (if any) set by WaxDAO.',
  },
  {
    id: 'drops',
    name: 'CHEESEDrops',
    contracts: ['nfthivedrops', 'nft.hive'],
    owner: 'NFTHive',
    description: 'NFT drops marketplace powered by NFTHive. Creators list NFT drops with configurable pricing and quantities. Purchases are handled by the nfthivedrops contract.',
    feeNote: 'Fees set by NFTHive. No CHEESE-specific fee routing.',
  },
  {
    id: 'farm',
    name: 'CHEESEFarm',
    contracts: ['farms.waxdao'],
    owner: 'WaxDAO',
    description: 'Non-custodial NFT staking farms where users lock NFTs and farm creators fund a reward pool that stakers may later claim. Farm creation costs 265 WAX (or CHEESE equivalent via cheesefeefee). Uses WaxDAO\'s V2 staking — NFTs stay in the user\'s wallet.',
    feeNote: 'Creation fee: 265 WAX or CHEESE equivalent (routed through cheesefeefee).',
  },
  {
    id: 'dao',
    name: 'CHEESEDao',
    contracts: ['dao.waxdao'],
    owner: 'WaxDAO',
    description: 'DAO creation and governance platform. Create DAOs, submit proposals, vote, and manage treasuries. DAO creation costs 265 WAX (or CHEESE equivalent via cheesefeefee).',
    feeNote: 'Creation fee: 265 WAX or CHEESE equivalent (routed through cheesefeefee).',
  },
  {
    id: 'lock',
    name: 'CHEESELock',
    contracts: ['waxdaolocker'],
    owner: 'WaxDAO',
    description: 'Token and liquidity locking service. Lock fungible tokens or Alcor liquidity positions for a specified duration. Managed by the WaxDAO locker contract.',
    feeNote: 'Fees managed by WaxDAO.',
  },
  {
    id: 'swap',
    name: 'CHEESESwap',
    contracts: ['swap.alcor'],
    owner: 'Alcor',
    description: 'In-house swap widget routing through Alcor DEX pools. Swaps between CHEESE, HOLE, WAX, WAXDAO and any other listed WAX token. The router splits a single swap across multiple pools and hop paths (including CHEESE and wrapped-asset hubs) to reduce price impact, showing each leg and its share of the trade. Balances refresh automatically after a swap settles.',
    feeNote: 'Swap fees set by Alcor DEX. No additional CHEESE fees.',
  },
  {
    id: 'anal',
    name: 'CHEESEAnal',
    contracts: [],
    owner: 'CHEESE team',
    description: 'Liquidity analytics dashboard at /anal, public in the header (CHEESE and HOLE tabs). Reads twice-daily snapshots recorded by GitHub Actions into the lp-history-data branch: per Alcor pool and per account, it tracks liquidity (USD and CHEESE), CHEESE price, providers, positions and 24h volume for CHEESE pairs plus Defibox and TacoSwap venues. The page is snapshot-only — every table, graph, value box, CSV export and the departed-providers tombstone comes from recorded history, with no live chain reads. Coverage starts when snapshots began; ranges without recorded data are shown as unavailable rather than substituted.',
    feeNote: 'No fees and no transactions — CHEESEAnal is read-only and records no on-chain state of its own.',
  },
  {
    id: 'folio',
    name: 'CHEESEFolio',
    contracts: [],
    owner: 'CHEESE team',
    description: 'Personal profit and loss tracker at /folio for the signed-in WAX account. It reads the account\'s full transaction history from chain history providers, stores it only in the browser, and works out cost basis, realised and unrealised profit per token, with live balances as the source of truth. Liquidity positions on Alcor, TacoSwap and Defibox are rolled into each token\'s row. Figures can be shown in WAX, USD, other currencies, BTC or ETH using the recorded daily price history; a price that was never recorded is shown as unknown rather than guessed. Supports custom portfolios and a single JSON backup file.',
    feeNote: 'No fees and no transactions — read-only. History stays on the user\'s device; nothing is uploaded.',
  },
  {
    id: 'bridge',
    name: 'ALCORBridge',
    contracts: [],
    owner: 'Alcor',
    description: 'Alcor\'s bridge shown in a pop-up, opened from the wallet menu and CHEESEWallet\'s "Bridge In" button (/bridge opens it too). Tabs: Bridge, Deposit Address and History. Alcor executes the bridge; CHEESEHub only presents it, asks the user to confirm they understand that, and adds no partner or referral tag.',
    feeNote: 'Fees set by Alcor and the networks involved. No CHEESE fee and no revenue share.',
  },
  {
    id: 'wallet',
    name: 'CHEESEWallet',
    contracts: [],
    owner: 'CHEESE team',
    description: 'Client-side wallet management suite. Includes token transfers, WAX staking/unstaking, resource management, NFT sending, vote producer, and Alcor farm position management. No smart contract — all transactions are signed client-side.',
    feeNote: 'No platform fees. Standard WAX network fees apply.',
  },
];

export default function AdminGuide() {
  const { isWhitelisted, isLoading: accessLoading, isConnected } = useAdminAccess();

  if (accessLoading) {
    return (
      <Layout>
        <section className="py-12 px-4">
          <div className="max-w-4xl mx-auto space-y-4">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-4 w-96" />
            <Skeleton className="h-64 w-full" />
          </div>
        </section>
      </Layout>
    );
  }

  if (!isConnected || !isWhitelisted) {
    return (
      <Layout>
        <section className="py-24 px-4">
          <div className="max-w-md mx-auto text-center space-y-4">
            <ShieldCheck size={48} weight="duotone" className="mx-auto text-muted-foreground" />
            <h1 className="text-xl font-semibold">Not Authorized</h1>
            <p className="text-muted-foreground text-sm">
              {!isConnected ? 'Connect your wallet to access this page.' : 'Your account is not whitelisted for admin access.'}
            </p>
          </div>
        </section>
      </Layout>
    );
  }

  return (
    <Layout>
      <section className="py-8 px-4">
        <div className="max-w-4xl mx-auto space-y-6">
          {/* Header */}
          <div>
            <Link to="/admin" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-4">
              <ArrowLeft size={14} /> Back to Dashboard
            </Link>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <ShieldCheck size={28} weight="duotone" className="text-cheese" />
              CHEESE Ecosystem Guide
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              Complete documentation of every dApp, its contracts, ownership, and fee flows.
            </p>
          </div>

          {/* Intro */}
          <div className="rounded-lg border bg-card p-4 text-sm text-muted-foreground space-y-2">
            <p><strong className="text-foreground">CHEESEHub</strong> is a unified platform for the CHEESE ecosystem on the WAX blockchain. It bundles multiple dApps — some built by the CHEESE team, others powered by WaxDAO, NFTHive, or Alcor — into a single interface.</p>
            <p>This guide explains what each dApp does, which smart contracts power it, who owns those contracts, and how fees flow through the system.</p>
            <p><strong className="text-foreground">Protocol Monitor:</strong> the dashboard this guide belongs to has two tabs. <em>Contracts</em> checks the live settings of cheeseburner, cheesefeefee, cheesebannad, cheesepowerz, crypt.cheese and ram.chz. <em>Treasuries</em> values the 13 protocol accounts (liquid tokens, staked WAX, RAM and liquidity positions) with daily history, in WAX, USD, CHEESE, BTC or ETH; eosio.null is shown separately and never counted.</p>
            <p><strong className="text-foreground">Tokens:</strong> $CHEESE (<code className="text-[11px]">cheeseburger</code>) is the platform token. $HOLE (<code className="text-[11px]">hole.cheese</code>) is its sister token; the CHEESE/HOLE rate comes from Alcor pool 11051 and is shown on the homepage price bar.</p>
          </div>

          {/* Legend */}
          <div className="flex flex-wrap gap-2 text-[11px]">
            <span className="rounded bg-red-500/20 text-red-300 px-2 py-0.5">Nulled</span>
            <span className="rounded bg-blue-500/20 text-blue-300 px-2 py-0.5">Liquidity</span>
            <span className="rounded bg-yellow-500/20 text-yellow-300 px-2 py-0.5">PowerUp</span>
            <span className="rounded bg-emerald-500/20 text-emerald-300 px-2 py-0.5">Stake</span>
            <span className="rounded bg-purple-500/20 text-purple-300 px-2 py-0.5">Swap</span>
            <span className="rounded bg-amber-500/15 text-amber-300 px-2 py-0.5">Source</span>
          </div>

          {/* Accordion */}
          <Accordion type="multiple" className="space-y-2">
            {dapps.map((dapp) => (
              <AccordionItem key={dapp.id} value={dapp.id} className="rounded-lg border bg-card px-4">
                <AccordionTrigger className="hover:no-underline">
                  <div className="flex items-center gap-3 text-left">
                    <span className="font-semibold">{dapp.name}</span>
                    <div className="flex gap-1.5 flex-wrap">
                      {dapp.contracts.map(c => <ContractBadge key={c} name={c} />)}
                      <OwnerBadge owner={dapp.owner} />
                    </div>
                  </div>
                </AccordionTrigger>
                <AccordionContent>
                  <div className="space-y-4">
                    <p className="text-sm text-muted-foreground">{dapp.description}</p>

                    {dapp.details && (
                      <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
                        {dapp.details.map((line) => <li key={line}>{line}</li>)}
                      </ul>
                    )}

                    {dapp.pricingNote && (
                      <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                        <strong>Pricing:</strong> {dapp.pricingNote}
                      </div>
                    )}

                    {dapp.feeNote && !dapp.flows && (
                      <div className="rounded-md border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                        {dapp.feeNote}
                      </div>
                    )}

                    {dapp.flows?.map((flow, fi) => (
                      <div key={fi}>
                        <h4 className="text-xs font-semibold text-foreground mb-2">{flow.title}</h4>
                        <FlowDiagram steps={flow.steps} />
                      </div>
                    ))}

                    {dapp.feeNote && dapp.flows && (
                      <div className="rounded-md border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                        {dapp.feeNote}
                      </div>
                    )}
                  </div>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>

          {/* Automation */}
          <div className="space-y-3">
            <h2 className="text-lg font-semibold">Automation</h2>
            <p className="text-sm text-muted-foreground">
              Scheduled jobs that run outside the site (GitHub Actions) and keep parts of the ecosystem moving.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {automation.map((job) => (
                <div key={job.name} className="rounded-lg border bg-card p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{job.name}</span>
                    <Badge variant="outline" className="text-[10px]">{job.schedule}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">{job.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </Layout>
  );
}
