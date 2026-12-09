// The token radar's model (radar-2): one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds every
// other rankable pre-token protocol the snapshot carries: the early rows the radar exists to find. A
// protocol is pre-token when its record carries no token (no market cap, no CoinGecko id, no symbol);
// the snapshot's live-token protocols are kept apart and shown at the market's own values, never mixed
// into the ranked board.
//
// Implied value follows only from the snapshot's own figures, in four factors:
//
//   peer      = the median market-cap / TVL ratio of the snapshot's tokenized protocols in the same
//               category (at least PEER_MIN_PEERS of them, else the median over every tokenized
//               protocol in the snapshot), clamped to [MULTIPLE_FLOOR, MULTIPLE_CAP]
//   base      = tvl_usd x peer
//   growth    = 1 + clamp(change_7d, GROWTH_FLOOR, GROWTH_CAP) / 100 x GROWTH_WEIGHT
//   maturity  = MATURITY_BASE + MATURITY_SPAN x (1 - exp(-age_days / MATURITY_TAU_DAYS)), where
//               age_days is the time the protocol has run with no token; an unlisted age uses the
//               snapshot's own median protocol age
//   breadth   = 1 + BREADTH_PER_CHAIN x min(chains - 1, BREADTH_MAX_EXTRA_CHAINS)
//   implied   = max(1, round(base x growth x maturity x breadth))
//
// The peer multiple is the model's anchor: it is what the market itself pays, per dollar of TVL, for a
// launched token in the same line of business, read off the snapshot's tokenized protocols. Growth
// moves a row at most +30% / -20% for one hot or cold week, maturity pays for a record that has run
// for years with no token, and breadth pays for each extra chain a launch would open on. No protocol
// name is ever special-cased: the same function scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  peer_min_peers: number;
  multiple_floor: number;
  multiple_cap: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_base: number;
  maturity_span: number;
  maturity_tau_days: number;
  breadth_per_chain: number;
  breadth_max_extra_chains: number;
}

export const MODEL: ModelConstants = {
  peer_min_peers: 4,
  multiple_floor: 0.02,
  multiple_cap: 2.5,
  growth_weight: 0.5,
  growth_floor: -40,
  growth_cap: 60,
  maturity_base: 0.55,
  maturity_span: 0.45,
  maturity_tau_days: 620,
  breadth_per_chain: 0.025,
  breadth_max_extra_chains: 8,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 30;

/** One category's peer multiple: the median market-cap / TVL of its tokenized protocols. */
export interface PeerMultiple {
  category: string | null;
  peers: number;
  multiple: number;
}

/** Everything the model derives from the snapshot before it scores a row. */
export interface ModelContext {
  asOf: string;
  unknownAgeDays: number;
  globalMultiple: number;
  globalPeers: number;
  byCategory: Map<string | null, PeerMultiple>;
  peerTable: PeerMultiple[];
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    peer_count: number;
    peer_source: 'category' | 'market';
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's view of one row: the board row's figures, its model factors and its farm plan. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  peer_multiple: number;
  peer_count: number;
  peer_source: 'category' | 'market';
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, the peer table and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  unknown_age_days: number;
  global_multiple: number;
  global_peers: number;
  peer_table: PeerMultiple[];
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A name carrying a whole word wrapped, staked or staking: a product of another protocol's asset. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** An exchange's name at the front of a name: the exchange's own product, not a launch candidate. */
const EXCHANGE_LED = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/**
 * The categories that name a transport or wrapper product rather than a protocol waiting on a
 * launch of its own: a bridge moves another chain's assets, and a restaked-BTC product wraps one.
 */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Restaked BTC', 'CEX']);

/**
 * Whether a protocol is one the board may rank: pre-token, and not a wrapped, staked or bridged
 * product of a token that already trades. The snapshot records no token for WBTC or USDT0, but each
 * is a wrapped product of a token that trades, so the board sets them aside with the bridges and the
 * exchange-led products, exactly as the watchlist's own rule does: a product of a launched token is
 * not a token that does not exist yet. Liquid staking protocols stay: they are protocols in their
 * own right, and the peer multiple prices them as the market prices their launched peers.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name) || WRAPPED_WORD.test(p.name) || EXCHANGE_LED.test(p.name)) return false;
  return true;
}

/**
 * The model's context: the peer multiples read off the snapshot's tokenized protocols (the market's
 * own market-cap / TVL ratios, medianed per category and over the whole market), and the snapshot's
 * median protocol age for the rows whose listing day the snapshot does not carry.
 */
export function modelContext(snapshot: Snapshot, model: ModelConstants = MODEL): ModelContext {
  const ratiosByCategory = new Map<string | null, number[]>();
  const allRatios: number[] = [];
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    allRatios.push(ratio);
    const list = ratiosByCategory.get(p.category) ?? [];
    list.push(ratio);
    ratiosByCategory.set(p.category, list);
  }
  const globalMultiple =
    allRatios.length > 0 ? clamp(median(allRatios), model.multiple_floor, model.multiple_cap) : model.multiple_floor;
  const byCategory = new Map<string | null, PeerMultiple>();
  for (const [category, ratios] of ratiosByCategory) {
    byCategory.set(category, {
      category,
      peers: ratios.length,
      multiple: clamp(median(ratios), model.multiple_floor, model.multiple_cap),
    });
  }
  const peerTable = [...byCategory.values()].sort(
    (a, b) => b.peers - a.peers || String(a.category).localeCompare(String(b.category)),
  );
  const ages: number[] = [];
  for (const p of snapshot.protocols) {
    const age = ageDays(snapshot.as_of, p.listed_at);
    if (age !== null) ages.push(age);
  }
  return {
    asOf: snapshot.as_of,
    unknownAgeDays: ages.length > 0 ? Math.round(median(ages)) : 365,
    globalMultiple,
    globalPeers: allRatios.length,
    byCategory,
    peerTable,
  };
}

/** The peer multiple one protocol is scored with, and where it came from. */
export function peerFor(
  ctx: ModelContext,
  category: string | null,
  model: ModelConstants = MODEL,
): { multiple: number; peers: number; source: 'category' | 'market' } {
  const group = ctx.byCategory.get(category);
  if (group !== undefined && group.peers >= model.peer_min_peers) {
    return { multiple: group.multiple, peers: group.peers, source: 'category' };
  }
  return { multiple: ctx.globalMultiple, peers: ctx.globalPeers, source: 'market' };
}

/** The four factors and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  ctx: ModelContext,
  model: ModelConstants = MODEL,
): {
  implied: number;
  peer: number;
  peerCount: number;
  peerSource: 'category' | 'market';
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  breadthMult: number;
  age: number | null;
} {
  const peer = peerFor(ctx, protocol.category, model);
  const base = protocol.tvl_usd * peer.multiple;
  const growthPct = clamp(finite(protocol.change_7d, 0), model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const age = ageDays(ctx.asOf, protocol.listed_at);
  const ageForModel = age ?? ctx.unknownAgeDays;
  const maturityMult = model.maturity_base + model.maturity_span * (1 - Math.exp(-ageForModel / model.maturity_tau_days));
  const breadthMult =
    1 + model.breadth_per_chain * Math.min(Math.max(protocol.chains.length - 1, 0), model.breadth_max_extra_chains);
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * breadthMult));
  return { implied, peer: peer.multiple, peerCount: peer.peers, peerSource: peer.source, growthPct, growthMult, maturityMult, breadthMult, age };
}

// ---------------------------------------------------------------- farm plans
//
// A protocol's farm plan is derived from its own record: the category picks the playbook, the chains
// pick where the actions happen and what the gas costs, the TVL picks the size of the position, and
// the age picks how long the position is held. Every step names its action, its cost and its time;
// the same generator writes board.json and (through data.js) the dashboard's detail view, so the two
// can never disagree.

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** What one transaction costs on a chain, in dollars: a small static table of typical fees. */
const GAS_USD: Record<string, number> = {
  Ethereum: 9, Bitcoin: 2, Tron: 1.5, Avalanche: 0.6, Scroll: 0.6, Arbitrum: 0.5, Optimism: 0.5,
  Linea: 0.5, BSC: 0.4, Blast: 0.4, Berachain: 0.4, 'zkSync Era': 0.4, Base: 0.3, Mantle: 0.3,
  Mode: 0.3, Sonic: 0.15, Polygon: 0.1, Gnosis: 0.1, Fantom: 0.1, Sei: 0.1, Sui: 0.1, Cosmos: 0.2,
  Aptos: 0.1, Moonbeam: 0.2, Kava: 0.1, Injective: 0.1, Solana: 0.05, Near: 0.05, Celo: 0.05,
  Aurora: 0.1, Hyperliquid: 0.1, Monad: 0.2,
};

/** The gas of one transaction on `chain`, in words. */
function gasText(chain: string): string {
  const g = GAS_USD[chain] ?? 1;
  return g < 1 ? `about $${g.toFixed(2)}` : `about $${Math.round(g)}`;
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 500;
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 250_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  if (p.tvl_usd >= 10_000_000) return 50;
  return 25;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 60;
  if (age < 180) return 90;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}

/** The facts a playbook writes with. */
interface FarmFacts {
  name: string;
  chain: string;
  secondChain: string | null;
  capital: number;
  gas: string;
  gas2: string;
}

/** The three middle steps of a plan: two core actions and the weekly recurring one. */
type Playbook = (f: FarmFacts) => FarmStep[];

const PLAYBOOKS: { match: (category: string) => boolean; steps: Playbook }[] = [
  {
    match: (c) => c.includes('bridge'),
    steps: (f) => [
      {
        text: `Bridge $${f.capital} of USDC from Ethereum through ${f.name} to ${f.chain} and put the bridged funds to work on the far side instead of leaving them idle.`,
        cost: `$${f.capital} of capital, the bridge's own fee of roughly 0.1%, and ${f.gas} of gas`,
        time: '20 minutes, plus the crossing time the bridge itself takes',
      },
      {
        text: `Use the bridged USDC in one ${f.chain} app the same day (a lending deposit or a swap), so the trip ends in real activity on the destination chain.`,
        cost: `${f.gas} of gas on ${f.chain}`,
        time: '15 minutes',
      },
      {
        text: `Make one small bridge trip of about $25 every two weeks, alternating direction, so the wallet's history reads as a pattern of use and not a single crossing.`,
        cost: 'about $25 of capital in motion and two small bridge fees a month',
        time: '15 minutes every two weeks',
      },
    ],
  },
  {
    match: (c) => c.includes('staking') || c.includes('restak'),
    steps: (f) => [
      {
        text: `Stake $${f.capital} of the chain's native asset through ${f.name} on ${f.chain} and keep the liquid receipt token in the same wallet.`,
        cost: `$${f.capital} of capital and ${f.gas} of gas`,
        time: '15 minutes to set up',
      },
      {
        text: `Put half the receipt token to work once: deposit it as collateral in a ${f.chain} lending market or pair it against the native asset in a pool, so the position counts in two protocols.`,
        cost: `${f.gas} of gas; the receipt stays redeemable for the stake`,
        time: '15 minutes',
      },
      {
        text: `Add a small stake of about $25 every two weeks and restake whatever rewards the position pays into the same position.`,
        cost: 'about $25 of new capital and one gas fee every two weeks',
        time: '10 minutes every two weeks',
      },
    ],
  },
  {
    match: (c) => c.includes('curator') || c.includes('allocator') || c.includes('collateral markets') || c.includes('liquidity manager'),
    steps: (f) => [
      {
        text: `Deposit $${f.capital} of USDC into the largest ${f.name}-curated vault on ${f.chain} and keep the vault shares in the wallet.`,
        cost: `$${f.capital} of capital and ${f.gas} of gas`,
        time: '15 minutes to set up',
      },
      {
        text: `Spread $${Math.round(f.capital * 0.4)} across a second ${f.name} vault running a different strategy, so the wallet follows the curator and not a single market.`,
        cost: `$${Math.round(f.capital * 0.4)} of capital and ${f.gas} of gas`,
        time: '10 minutes',
      },
      {
        text: `Read the vaults' allocation notes once a week and move the smaller position within a day if the curator exits a market it held.`,
        cost: 'one gas fee when a move is needed, none in a quiet week',
        time: '10 minutes a week',
      },
    ],
  },
  {
    match: (c) => c.includes('cdp'),
    steps: (f) => [
      {
        text: `Open a vault on ${f.name} (${f.chain}) with $${f.capital} of collateral and mint $${Math.round(f.capital * 0.35)} of its stablecoin against it, keeping the collateral ratio above 200%.`,
        cost: `$${f.capital} of collateral and ${f.gas} of gas`,
        time: '20 minutes to set up',
      },
      {
        text: `Put the minted stablecoin to work on ${f.chain}: supply it to the stable pool it trades in, so the wallet both issues the coin and circulates it.`,
        cost: `${f.gas} of gas; the minted amount stays a debt against the vault`,
        time: '15 minutes',
      },
      {
        text: `Check the vault's collateral ratio every week and top up or repay to hold it in a safe band while prices move.`,
        cost: 'one gas fee in the weeks a top-up is needed',
        time: '10 minutes a week',
      },
    ],
  },
  {
    match: (c) => c.includes('lend'),
    steps: (f) => [
      {
        text: `Supply $${f.capital} of USDC to ${f.name}'s main lending market on ${f.chain} and leave the deposit in place.`,
        cost: `$${f.capital} of capital and ${f.gas} of gas`,
        time: '15 minutes to set up',
      },
      {
        text: `Borrow $${Math.round(f.capital * 0.4)} of USDC against that collateral (under 40% of the borrow limit), re-supply it once, then repay it inside the week so the wallet shows both sides of the market.`,
        cost: 'roughly $1 to $3 of interest for the week, plus two gas fees',
        time: '20 minutes, spread over the week',
      },
      {
        text: `Once a week, adjust the position: top the collateral up by $10 or repay part of a borrow, so every week carries a real lending action.`,
        cost: `${f.gas} of gas a week`,
        time: '10 minutes a week',
      },
    ],
  },
  {
    match: (c) => c.includes('dex') || c.includes('liquidity'),
    steps: (f) => [
      {
        text: `Provide $${f.capital} of liquidity to ${f.name}'s busiest stable or blue-chip pool on ${f.chain}, split evenly between the pool's two assets.`,
        cost: `$${f.capital} of capital and ${f.gas} of gas`,
        time: '20 minutes to set up',
      },
      {
        text: `Route $${Math.round(f.capital * 0.5)} of swaps through ${f.name}'s own interface over the first week, a few trades a day rather than one block of volume.`,
        cost: 'the swap fees of the pool, roughly 0.1% to 0.3% of the volume routed',
        time: '10 minutes a day for the first week',
      },
      {
        text: `Rebalance or re-range the liquidity position once a week and claim any earned fees back into the same wallet.`,
        cost: `${f.gas} of gas a week`,
        time: '15 minutes a week',
      },
    ],
  },
  {
    match: (c) => c.includes('derivative') || c.includes('perpetual') || c.includes('options'),
    steps: (f) => [
      {
        text: `Deposit $${f.capital} of USDC as margin on ${f.name} (${f.chain}) and open one small hedged position: long and short the same asset in equal size.`,
        cost: `$${f.capital} of margin and ${f.gas} of gas; funding on a hedged pair roughly cancels`,
        time: '20 minutes to set up',
      },
      {
        text: `Place three or four small trades a week of about $${Math.round(f.capital * 0.1)} notional each, kept hedged, so the account builds a real trading history at minimal risk.`,
        cost: 'trading fees of roughly $1 to $4 a week at this size',
        time: '15 minutes a week',
      },
      {
        text: `Review every open position on Sunday: close anything that has drifted unhedged and keep margin usage under a third of the deposit.`,
        cost: 'no cost beyond the closing trades',
        time: '10 minutes a week',
      },
    ],
  },
  {
    match: (c) => c.includes('yield') || c.includes('basis') || c.includes('leveraged') || c.includes('farm'),
    steps: (f) => [
      {
        text: `Deposit $${f.capital} of USDC into ${f.name}'s main vault on ${f.chain} and keep the vault shares untouched for the hold.`,
        cost: `$${f.capital} of capital and ${f.gas} of gas`,
        time: '15 minutes to set up',
      },
      {
        text: `Split a second $${Math.round(f.capital * 0.5)} into a different ${f.name} vault or strategy on ${f.chain}, so the wallet runs two strategies rather than one.`,
        cost: `$${Math.round(f.capital * 0.5)} of capital and ${f.gas} of gas`,
        time: '10 minutes',
      },
      {
        text: `Compound once a week: claim whatever the vaults paid and re-deposit it into the same vaults.`,
        cost: `${f.gas} of gas a week`,
        time: '10 minutes a week',
      },
    ],
  },
  {
    match: (c) => c.includes('rwa'),
    steps: (f) => [
      {
        text: `Subscribe $${f.capital} to ${f.name}'s yield product on ${f.chain}, completing its onboarding step first if the app asks for one, and hold the issued asset.`,
        cost: `$${f.capital} of capital and ${f.gas} of gas`,
        time: '25 minutes, including onboarding',
      },
      {
        text: `Hold through at least one full distribution period and claim the payout into the same wallet rather than letting it sit unclaimed.`,
        cost: 'no fee to claim in most apps; never pay a third party to claim for you',
        time: '10 minutes at each distribution',
      },
      {
        text: `Add about $25 a month to the position: in this category a long, steady holding history outweighs a high trade count.`,
        cost: 'about $25 of new capital a month',
        time: '10 minutes a month',
      },
    ],
  },
  {
    match: (c) => c.includes('stable'),
    steps: (f) => [
      {
        text: `Mint $${f.capital} of the stablecoin through ${f.name} on ${f.chain} with its accepted collateral and hold the minted coins in the wallet.`,
        cost: `$${f.capital} of collateral and ${f.gas} of gas`,
        time: '20 minutes to set up',
      },
      {
        text: `Provide half the minted stablecoin as one side of a stable pool on ${f.chain}, so the wallet both issues the coin and circulates it.`,
        cost: `${f.gas} of gas; the pool position can be withdrawn back to the coin`,
        time: '15 minutes',
      },
      {
        text: `Top the mint up by about $20 a week, or repay and re-mint a slice, keeping a steady balance across weekly snapshots.`,
        cost: `${f.gas} of gas a week`,
        time: '10 minutes a week',
      },
    ],
  },
  {
    match: (c) => c === 'chain',
    steps: (f) => [
      {
        text: `Bridge $${f.capital} of USDC onto the chain through ${f.name}'s canonical route and swap a third of it into the chain's native asset.`,
        cost: `$${f.capital} of capital and ${f.gas} of gas`,
        time: '20 minutes to set up',
      },
      {
        text: `Use two native apps in the first week, one swap and one lending deposit, each reached from the chain's own ecosystem pages.`,
        cost: 'two small gas fees on the chain',
        time: '20 minutes in the first week',
      },
      {
        text: `Make two or three small transactions a week (a swap, a stake, a vote) so the wallet reads as a resident of the chain, not a visitor.`,
        cost: `${f.gas} of gas per transaction`,
        time: '10 minutes a week',
      },
    ],
  },
  {
    match: (c) => c.includes('prediction'),
    steps: (f) => [
      {
        text: `Fund $${f.capital} on ${f.name} (${f.chain}) and buy small positions in three different markets, no more than $${Math.round(f.capital * 0.2)} in any one of them.`,
        cost: `$${f.capital} of capital; positions can lose, so size them as a cost of farming`,
        time: '20 minutes to set up',
      },
      {
        text: `Sell or redeem one position before it settles and roll the proceeds into a new market, so the history shows trading rather than parking.`,
        cost: 'the spread of the market on the sale, usually under 2% at this size',
        time: '10 minutes',
      },
      {
        text: `Take one new position a week and settle or roll the oldest, keeping the account continuously active.`,
        cost: 'one small position a week',
        time: '10 minutes a week',
      },
    ],
  },
  {
    match: (c) => c.includes('insurance'),
    steps: (f) => [
      {
        text: `Buy $${f.capital} of cover from ${f.name} on ${f.chain} for a position you actually hold (a lending deposit or a liquidity position), for the longest term offered.`,
        cost: `the cover premium, roughly 2% to 5% of the sum covered for the term`,
        time: '15 minutes to set up',
      },
      {
        text: `Buy a second, smaller cover of $${Math.round(f.capital * 0.5)} on a different asset or protocol, so the wallet insures more than one risk.`,
        cost: `a second premium of roughly $${Math.max(1, Math.round(f.capital * 0.02))} at typical rates`,
        time: '10 minutes',
      },
      {
        text: `Renew or extend the cover before it lapses: an unbroken cover history is the activity this category counts.`,
        cost: 'the renewal premium when the term ends',
        time: '10 minutes at each renewal',
      },
    ],
  },
  {
    match: (c) => c.includes('payment') || c.includes('card'),
    steps: (f) => [
      {
        text: `Fund the ${f.name} account or card with $${f.capital} from ${f.chain} and make one ordinary payment with it the same day.`,
        cost: `$${f.capital} of funding; the payment itself is money you would spend anyway`,
        time: '15 minutes to set up',
      },
      {
        text: `Point one recurring payment you already have (a subscription or a weekly top-up) at the account, so it transacts on its own schedule.`,
        cost: 'nothing beyond the payment itself',
        time: '10 minutes, once',
      },
      {
        text: `Use the account for two or three real purchases a month and keep its balance topped above $50.`,
        cost: 'ordinary spending only',
        time: 'a few minutes a month',
      },
    ],
  },
  {
    match: (c) => c.includes('launchpad'),
    steps: (f) => [
      {
        text: `Commit $${f.capital} through ${f.name} on ${f.chain} to qualify for its next sale tier and keep the commitment locked between sales.`,
        cost: `$${f.capital} of locked capital and ${f.gas} of gas`,
        time: '15 minutes to set up',
      },
      {
        text: `Take part in the next sale with a small ticket of about $${Math.round(f.capital * 0.3)} and hold what it issues for at least the hold period rather than flipping it on day one.`,
        cost: `about $${Math.round(f.capital * 0.3)} of the committed capital`,
        time: '20 minutes on sale day',
      },
      {
        text: `Check the sale calendar every week and keep the qualifying commitment in place even in weeks with no sale.`,
        cost: 'nothing in a week with no sale',
        time: '5 minutes a week',
      },
    ],
  },
  {
    match: (c) => c.includes('privacy'),
    steps: (f) => [
      {
        text: `Deposit $${f.capital} into ${f.name} on ${f.chain} in one of its standard denominations and keep the deposit note offline.`,
        cost: `$${f.capital} of capital and ${f.gas} of gas`,
        time: '15 minutes to set up',
      },
      {
        text: `After at least a week, withdraw to a second fresh wallet you control, so the deposit and the withdrawal form a matched pair of real use.`,
        cost: `${f.gas} of gas, plus any relayer fee the app names`,
        time: '15 minutes',
      },
      {
        text: `Repeat with one small deposit a month rather than many tiny deposits in a single week.`,
        cost: 'one deposit and one gas fee a month',
        time: '15 minutes a month',
      },
    ],
  },
  {
    match: (c) => c.includes('index'),
    steps: (f) => [
      {
        text: `Mint $${f.capital} of ${f.name}'s index token on ${f.chain} and hold it unbroken for the hold period.`,
        cost: `$${f.capital} of capital and ${f.gas} of gas`,
        time: '15 minutes to set up',
      },
      {
        text: `Add a second, smaller mint of $${Math.round(f.capital * 0.4)} after the first week, so the position grows in steps instead of arriving in one block.`,
        cost: `$${Math.round(f.capital * 0.4)} of capital and ${f.gas} of gas`,
        time: '10 minutes',
      },
      {
        text: `Move with the index once a month: mint or redeem a small amount as the index rebalances.`,
        cost: `${f.gas} of gas a month`,
        time: '10 minutes a month',
      },
    ],
  },
];

const DEFAULT_PLAYBOOK: Playbook = (f) => [
  {
    text: `Deposit $${f.capital} of USDC into ${f.name}'s main product on ${f.chain} and keep the position open for the full hold.`,
    cost: `$${f.capital} of capital and ${f.gas} of gas`,
    time: '15 minutes to set up',
  },
  {
    text: `Make ${f.name}'s core action a second time from its own app (not through an aggregator), so the wallet's history is direct usage of the protocol itself.`,
    cost: `${f.gas} of gas`,
    time: '10 minutes',
  },
  {
    text: `Repeat one qualifying action every week, a top-up deposit of about $10 counts, so no week in the hold is empty.`,
    cost: `${f.gas} of gas a week`,
    time: '10 minutes a week',
  },
];

/** The playbook one protocol's category earns. */
function playbookFor(category: string | null): Playbook {
  const c = (category ?? '').toLowerCase();
  for (const entry of PLAYBOOKS) if (entry.match(c)) return entry.steps;
  return DEFAULT_PLAYBOOK;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list of
 * names: set up on the main chain, run the category's playbook, spread or deepen, hold, and track.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const facts: FarmFacts = { name: p.name, chain, secondChain, capital, gas: gasText(chain), gas2: gasText(secondChain ?? chain) };
  const steps: FarmStep[] = [
    {
      text: `Open ${p.name}'s app on ${chain} with a fresh wallet funded only for this farm; keep its seed phrase offline and its funds separate from your main wallet.`,
      cost: `one funding transfer and ${facts.gas} of gas on ${chain}`,
      time: '10 minutes',
    },
    ...playbookFor(p.category)(facts),
  ];
  if (secondChain !== null) {
    steps.push({
      text: `Repeat a small position on ${secondChain}, the second chain ${p.name} runs on: a quarter of the ${chain} position ($${Math.round(capital / 4)}) is enough to register real activity there.`,
      cost: `$${Math.round(capital / 4)} of capital and ${facts.gas2} of gas`,
      time: '15 minutes',
    });
  } else {
    steps.push({
      text: `Deepen the ${chain} position instead of spreading thin: add half as much again ($${Math.round(capital / 2)}) to the core position in the second week, so the wallet's activity is unmistakably real usage.`,
      cost: `$${Math.round(capital / 2)} of extra capital and ${facts.gas} of gas`,
      time: '10 minutes',
    });
  }
  steps.push(
    {
      text: `Hold every position for at least ${hold} days without withdrawing below the opening amounts, so the activity spans several weekly snapshots of the protocol.`,
      cost: `the capital stays deployed for the ${hold} days`,
      time: `${hold} days`,
    },
    {
      text: `Every Sunday, open ${p.name}'s own points or rewards page from inside its app, note the balance in a farm log with the wallet and the dates, and never follow a claim link sent by message or shown in a search ad.`,
      cost: 'nothing; never pay a fee to check a balance or to claim',
      time: '10 minutes a week',
    },
  );
  return steps;
}

// ---------------------------------------------------------------- the board

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const ctx = modelContext(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but
  // the board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable pre-token protocol in the snapshot, not a capped sample.
  // The radar exists to find the early ones, and the snapshot is small enough to score them all.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => ({ p, v: impliedValue(p, ctx, model) }));
  scored.sort((a, b) => b.v.implied - a.v.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    watchlist: watch.has(s.p.slug),
    age_days: s.v.age,
    implied_value_usd: s.v.implied,
    model: {
      peer_multiple: s.v.peer,
      peer_count: s.v.peerCount,
      peer_source: s.v.peerSource,
      growth_pct: s.v.growthPct,
      growth_multiplier: round4(s.v.growthMult),
      maturity_multiplier: round4(s.v.maturityMult),
      breadth_multiplier: round4(s.v.breadthMult),
      age_days: s.v.age,
    },
    farm_steps: farmSteps(s.p, s.v.age).map(stepText),
  }));
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's form for data.js: its figures, its model factors and its farm plan. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    watchlist: row.watchlist,
    implied_value_usd: row.implied_value_usd,
    peer_multiple: row.model.peer_multiple,
    peer_count: row.model.peer_count,
    peer_source: row.model.peer_source,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const ctx = modelContext(snapshot, model);
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !r.watchlist).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    unknown_age_days: ctx.unknownAgeDays,
    global_multiple: ctx.globalMultiple,
    global_peers: ctx.globalPeers,
    peer_table: ctx.peerTable,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'the board repeats a slug';
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters once trimmed`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
