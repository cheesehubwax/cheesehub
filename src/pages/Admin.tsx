import { Layout } from '@/components/Layout';
import { useAdminAccess } from '@/hooks/useAdminAccess';
import { useContractConfigs } from '@/hooks/useContractConfigs';
import { useFailedTransactions } from '@/hooks/useFailedTransactions';
import { ContractStatusCard } from '@/components/admin/ContractStatusCard';
import { PriceDeviationGauge } from '@/components/admin/PriceDeviationGauge';
import { FailedTransactionLog } from '@/components/admin/FailedTransactionLog';
import { NodeHealthPanel } from '@/components/admin/NodeHealthPanel';
import { CryptRoomModerationPanel } from '@/components/admin/CryptRoomModerationPanel';
import { AddBannerSlotsCard } from '@/components/admin/AddBannerSlotsCard';
import { CryptSponsorDepositBox } from '@/components/admin/CryptSponsorDepositBox';
import { RamPoolDepositBox } from '@/components/admin/RamPoolDepositBox';
import { parseAssetAmount, getDeviationSeverity } from '@/lib/adminData';
import { DropPurchaseLog } from '@/components/admin/DropPurchaseLog';
import { useDropPurchases } from '@/hooks/useDropPurchases';
import { Flame, CurrencyCircleDollar, Megaphone, Lightning, ShieldCheck, ArrowsClockwise, BookOpenText, HardDrives } from '@phosphor-icons/react';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Link, useSearchParams } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ProtocolReservesTab } from '@/components/admin/reserves/ProtocolReservesTab';
import { cryptPendingWarn, cryptBalanceWarn, cryptSponsorLowWarn, cryptSponsorToday, powerzReserveWarn, nextClaimAt, claimOverdue, missingCompoundLinks, POWERZ_RESERVE_WAX } from '@/lib/adminAutomation';
import { Button } from '@/components/ui/button';

export default function Admin() {
  const { isWhitelisted, isLoading: accessLoading, isConnected } = useAdminAccess();
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'reserves' ? 'reserves' : 'monitor';
  const setTab = (value: string) => setSearchParams((prev) => {
    const next = new URLSearchParams(prev);
    if (value === 'reserves') next.set('tab', 'reserves');
    else next.delete('tab');
    return next;
  }, { replace: true });

  const { data, isLoading: configsLoading } = useContractConfigs(isWhitelisted && autoRefresh);
  const { data: failedTxs, isLoading: txsLoading } = useFailedTransactions(isWhitelisted);
  const {
    data: dropPurchases,
    isLoading: purchasesLoading,
    isError: purchasesError,
  } = useDropPurchases(isWhitelisted);

  // Access gate
  if (accessLoading) {
    return (
      <Layout>
        <div className="container py-12 flex items-center justify-center">
          <Skeleton className="h-8 w-48" />
        </div>
      </Layout>
    );
  }

  if (!isConnected || !isWhitelisted) {
    return (
      <Layout>
        <div className="container py-20 text-center space-y-4">
          <ShieldCheck className="h-16 w-16 text-muted-foreground mx-auto" />
          <h1 className="text-2xl font-bold text-foreground">Not Authorized</h1>
          <p className="text-muted-foreground">
            {!isConnected
              ? 'Connect your wallet to access this page.'
              : 'Your account is not whitelisted for admin access.'}
          </p>
        </div>
      </Layout>
    );
  }

  // Derive overall statuses
  const burnerDisabled = data?.burnerConfig != null && !data.burnerConfig.enabled;
  const cheeseWaxSeverity = data?.deviations?.cheeseWax != null
    ? getDeviationSeverity(data.deviations.cheeseWax)
    : 'green';
  const waxdaoWaxSeverity = data?.deviations?.waxdaoWax != null
    ? getDeviationSeverity(data.deviations.waxdaoWax)
    : 'green';
  const feefeeStatus = cheeseWaxSeverity === 'red' || waxdaoWaxSeverity === 'red'
    ? 'critical' : cheeseWaxSeverity === 'yellow' || waxdaoWaxSeverity === 'yellow'
    ? 'warn' : 'ok';

  // ram.chz health
  const ramDisabled = data?.ramConfig != null && !data.ramConfig.enabled;
  const lowWaxReserve = data?.ramConfig != null && data?.ramReserves != null
    && data.ramConfig.minLiquidReserve > 0
    && data.ramReserves.liquidWax < data.ramConfig.minLiquidReserve;
  const lowCheesePool = data?.ramConfig != null && data?.ramReserves != null
    && data.ramConfig.minCheesePool > 0
    && data.ramReserves.cheesePool < data.ramConfig.minCheesePool;
  const ramStatus: 'ok' | 'warn' | 'critical' = ramDisabled
    ? 'critical'
    : (lowWaxReserve || lowCheesePool || (data?.ramConfig != null && !data.ramConfig.sellEnabled))
      ? 'warn'
      : 'ok';

  const crypt = data?.cryptStatus ?? null;
  const cryptPending = crypt != null && cryptPendingWarn(crypt);
  const cryptHolding = crypt != null && cryptBalanceWarn(crypt.cheeseBalance, crypt.budget?.sponsorBalance ?? 0);
  const cryptSponsorLow = crypt != null && cryptSponsorLowWarn(crypt.budget);
  const sponsorToday = crypt ? cryptSponsorToday(crypt.budget) : null;
  const cheeseUnits = (u: number) => `${(u / 10000).toFixed(4)} CHEESE`;
  const cryptStatus: 'ok' | 'warn' | 'critical' = crypt == null
    ? 'warn'
    : crypt.config.paused ? 'critical' : (cryptPending || cryptHolding || cryptSponsorLow) ? 'warn' : 'ok';

  const auto = data?.powerzAutomation ?? null;
  const missingLinks = auto ? missingCompoundLinks(auto) : [];
  const reserveHigh = auto != null && powerzReserveWarn(auto.liquidWax);
  const overdue = auto != null && claimOverdue(auto.lastClaim, new Date());
  const nextClaim = auto ? nextClaimAt(auto.lastClaim) : null;
  const powerzStatus: 'ok' | 'warn' | 'critical' = auto == null
    ? 'warn'
    : missingLinks.length > 0 ? 'critical' : (reserveHigh || overdue) ? 'warn' : 'ok';
  const fmtTime = (d: Date | null) => d ? d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '—';

  return (
    <Layout>
      <div className="container py-8 space-y-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-foreground">CHEESE Protocol Monitor</h1>
            <p className="text-sm text-muted-foreground">Admin-only dashboard • Live on-chain data</p>
          </div>
          <div className="flex items-center gap-4">
            <Button variant="outline" size="sm" asChild>
              <Link to="/admin/guide">
                <BookOpenText className="h-4 w-4 mr-1" />
                Ecosystem Guide
              </Link>
            </Button>
            <div className="flex items-center gap-2">
              <Switch
                id="auto-refresh"
                checked={autoRefresh}
                onCheckedChange={setAutoRefresh}
              />
              <Label htmlFor="auto-refresh" className="text-sm text-muted-foreground flex items-center gap-1">
                <ArrowsClockwise className="h-3.5 w-3.5" />
                Auto-refresh
              </Label>
            </div>
          </div>
        </div>

        <Tabs value={tab} onValueChange={setTab} className="space-y-6">
          <div className="flex justify-center">
            <TabsList className="bg-card/80 border border-border/50 h-10">
              <TabsTrigger value="monitor" className="gap-1.5 text-sm px-4">🩺 Contracts</TabsTrigger>
              <TabsTrigger value="reserves" className="gap-1.5 text-sm px-4">🏛️ Treasuries</TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="reserves" className="mt-0">
            <ProtocolReservesTab autoRefresh={autoRefresh} />
          </TabsContent>

          <TabsContent value="monitor" className="mt-0 space-y-8">
        {configsLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-32 w-full" />
            {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-48 w-full" />)}
          </div>
        ) : data ? (
          <>
            {/* Contract Cards Grid */}
            <div className="grid md:grid-cols-2 gap-4">
              {/* cheeseburner */}
              <ContractStatusCard
                title="cheeseburner"
                icon={<Flame className="h-5 w-5 text-red-400" />}
                status={burnerDisabled ? 'critical' : 'ok'}
                rows={[
                  {
                    label: 'Status',
                    value: data.burnerConfig == null
                      ? <Badge variant="outline">Config Unavailable</Badge>
                      : data.burnerConfig.enabled
                        ? <Badge className="bg-green-500/20 text-green-400">Enabled</Badge>
                        : <Badge className="bg-red-500/20 text-red-400">Disabled</Badge>,
                    critical: burnerDisabled,
                  },
                  { label: 'Min WAX to Burn', value: data.burnerConfig?.min_wax_to_burn ?? '—' },
                  { label: 'Pool ID', value: data.burnerConfig?.alcor_pool_id ?? '—' },
                  { label: 'Admin', value: data.burnerConfig?.admin ?? '—' },
                  { label: 'Total Burns', value: data.burnerStats?.total_burns?.toLocaleString() ?? '—' },
                  { label: 'WAX Claimed', value: data.burnerStats?.total_wax_claimed ?? '—' },
                  { label: 'CHEESE Burned', value: data.burnerStats?.total_cheese_burned ?? '—' },
                ]}
              />

              {/* cheesefeefee */}
              <ContractStatusCard
                title="cheesefeefee"
                icon={<CurrencyCircleDollar className="h-5 w-5 text-yellow-400" />}
                status={feefeeStatus as 'ok' | 'warn' | 'critical'}
                rows={[
                  { label: 'Max Deviation', value: '10% (hardcoded)' },
                ]}
              >
                <div className="space-y-3 mt-3">
                  <PriceDeviationGauge
                    label="WAX per CHEESE"
                    baseline={Number(data.feefeeConfig?.wax_per_cheese_baseline ?? 0)}
                    live={data.poolPrices.pool1252?.waxPerCheese ?? null}
                    deviationPct={data.deviations.cheeseWax}
                  />
                  <PriceDeviationGauge
                    label="WAXDAO per WAX"
                    baseline={Number(data.feefeeConfig?.waxdao_per_wax_baseline ?? 0)}
                    live={data.poolPrices.pool1236?.waxdaoPerWax ?? null}
                    deviationPct={data.deviations.waxdaoWax}
                  />
                </div>
              </ContractStatusCard>

              {/* cheesebannad */}
              <ContractStatusCard
                title="cheesebannad"
                icon={<Megaphone className="h-5 w-5 text-orange-400" />}
                status="ok"
                rows={[
                  { label: 'Price/Day', value: data.bannadConfig?.wax_price_per_day ?? '—' },
                  { label: 'WAX/CHEESE Baseline', value: data.bannadConfig?.wax_per_cheese_baseline != null ? Number(data.bannadConfig.wax_per_cheese_baseline).toFixed(4) : '—' },
                  { label: 'Live WAX/CHEESE', value: data.poolPrices.pool1252?.waxPerCheese?.toFixed(4) ?? '—' },
                  {
                    label: 'Baseline Drift',
                    value: data.deviations.bannadCheese !== null
                      ? `${data.deviations.bannadCheese >= 0 ? '+' : ''}${data.deviations.bannadCheese.toFixed(2)}% (informational)`
                      : '—',
                  },
                  { label: 'Revenue Split', value: '10% burner / 20% powerz / 20% ram.chz / 50% buyback' },
                  { label: 'Buyback CHEESE', value: '66% nulled / 34% xcheeseliqst' },
                  { label: 'Admins', value: data.bannadAdmins.length },
                ]}
              >
                {data.bannadAdmins.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-border/50">
                    <p className="text-xs text-muted-foreground">
                      Admin accounts: {data.bannadAdmins.map(a => a.account).join(', ')}
                    </p>
                  </div>
                )}
              </ContractStatusCard>

              {/* cheesepowerz */}
              <ContractStatusCard
                title="cheesepowerz"
                icon={<Lightning className="h-5 w-5 text-purple-400" />}
                status={powerzStatus}
                rows={[
                  { label: 'Total Powerups', value: data.powerzStats?.total_powerups?.toLocaleString() ?? '—' },
                  { label: 'WAX Spent', value: data.powerzStats?.total_wax_spent ?? '—' },
                  { label: 'CHEESE Received', value: data.powerzStats?.total_cheese_received ?? '—' },
                  {
                    label: `Liquid WAX (reserve ${POWERZ_RESERVE_WAX})`,
                    value: auto?.liquidWax != null ? `${auto.liquidWax.toFixed(4)} WAX` : '—',
                    warn: reserveHigh,
                  },
                  { label: 'CPU Self-staked', value: auto?.cpuStakedWax != null ? `${auto.cpuStakedWax.toFixed(4)} WAX` : '—' },
                  { label: 'Last Vote Claim', value: fmtTime(auto?.lastClaim ?? null) },
                  { label: 'Next Claim (24h 5m)', value: fmtTime(nextClaim), warn: overdue },
                  {
                    label: 'compound Key Links',
                    value: auto == null
                      ? '—'
                      : missingLinks.length === 0
                        ? <Badge className="bg-green-500/20 text-green-400">claimgbmvote + delegatebw</Badge>
                        : <Badge className="bg-red-500/20 text-red-400">Missing: {missingLinks.join(', ')}</Badge>,
                    critical: missingLinks.length > 0,
                  },
                ]}
              />

              {/* crypt.cheese */}
              <ContractStatusCard
                title="crypt.cheese"
                icon={<span className="text-lg leading-none">🔐</span>}
                status={cryptStatus}
                rows={[
                  {
                    label: 'Status',
                    value: crypt == null
                      ? <Badge variant="outline">Unavailable</Badge>
                      : crypt.config.paused
                        ? <Badge className="bg-red-500/20 text-red-400">Paused</Badge>
                        : <Badge className="bg-green-500/20 text-green-400">Live</Badge>,
                    critical: crypt?.config.paused,
                  },
                  { label: 'Config', value: crypt == null ? '—' : crypt.usingDefaults ? 'Using built-in defaults (setconfig not run)' : 'On-chain config' },
                  { label: 'Fee per Part', value: crypt?.config.part_fee ?? '—' },
                  { label: 'Fee per Recipient', value: crypt?.config.recipient_fee ?? '—' },
                  { label: 'Split', value: crypt ? `${crypt.config.null_percent}% nulled / ${100 - crypt.config.null_percent}% xcheeseliqst` : '—' },
                  { label: 'Max Recipients / Parts', value: crypt ? `${crypt.config.max_recipients} / ${crypt.config.max_parts}` : '—' },
                  { label: 'Pending Payments', value: crypt?.pendingCount ?? '—', warn: cryptPending },
                  { label: 'CHEESE Held (sponsor funds only)', value: crypt?.cheeseBalance != null ? `${crypt.cheeseBalance.toFixed(4)} CHEESE` : '—', warn: cryptHolding },
                  { label: 'Free Messaging', value: crypt == null ? '—' : !crypt.budget ? 'Not set up (setbudget not run)' : crypt.budget.enabled ? `On — funder ${crypt.budget.funder}` : 'Off' },
                  { label: 'Free Budget Today', value: sponsorToday ? `${cheeseUnits(sponsorToday.spent)} of ${cheeseUnits(sponsorToday.limit)} used${sponsorToday.resetsAt ? ` · resets ${sponsorToday.resetsAt.toUTCString().slice(17, 22)} UTC` : ''}` : '—' },
                  { label: 'Sponsor Balance', value: crypt?.budget ? cheeseUnits(crypt.budget.sponsorBalance) : '—', warn: cryptSponsorLow },
                ]}
              >
                <CryptSponsorDepositBox funder={crypt?.budget?.funder || null} />
              </ContractStatusCard>

              {/* ram.chz */}
              <ContractStatusCard
                title="ram.chz"
                icon={<HardDrives className="h-5 w-5 text-cheese" />}
                status={ramStatus}
                rows={[
                  {
                    label: 'Status',
                    value: data.ramConfig == null
                      ? <Badge variant="outline">Config Unavailable</Badge>
                      : data.ramConfig.enabled
                        ? <Badge className="bg-green-500/20 text-green-400">Enabled</Badge>
                        : <Badge className="bg-red-500/20 text-red-400">Disabled</Badge>,
                    critical: ramDisabled,
                  },
                  {
                    label: 'Sell RAM',
                    value: data.ramConfig == null
                      ? '—'
                      : data.ramConfig.sellEnabled
                        ? <Badge className="bg-green-500/20 text-green-400">Enabled</Badge>
                        : <Badge className="bg-yellow-500/20 text-yellow-400">Disabled</Badge>,
                    warn: data.ramConfig != null && !data.ramConfig.sellEnabled,
                  },
                  {
                    label: 'Min / Max CHEESE',
                    value: data.ramConfig
                      ? `${data.ramConfig.minCheese.toFixed(4)} / ${data.ramConfig.maxCheese.toFixed(4)}`
                      : '—',
                  },
                  {
                    label: 'Liquid WAX',
                    value: data.ramReserves ? `${data.ramReserves.liquidWax.toFixed(4)} WAX` : '—',
                    warn: lowWaxReserve,
                  },
                  {
                    label: 'CHEESE Pool',
                    value: data.ramReserves ? `${data.ramReserves.cheesePool.toFixed(4)} CHEESE` : '—',
                    warn: lowCheesePool,
                  },
                  { label: 'Total Buys', value: data.ramStats?.totalPurchases?.toLocaleString() ?? '—' },
                  { label: 'Total Sells', value: data.ramStats?.totalSales?.toLocaleString() ?? '—' },
                  { label: 'CHEESE Nulled', value: data.ramStats ? `${data.ramStats.totalCheeseNulled.toFixed(4)} CHEESE` : '—' },
                  { label: 'WAX Claimed', value: data.ramStats ? `${data.ramStats.totalWaxClaimed.toFixed(4)} WAX` : '—' },
                ]}
             >
                <RamPoolDepositBox />
              </ContractStatusCard>
            </div>

            {/* Add Banner Slots Tool */}
            <AddBannerSlotsCard />

            {/* Live Market Prices Summary */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="rounded-lg border border-border/50 p-3 text-center">
                <p className="text-xs text-muted-foreground">WAX per CHEESE</p>
                <p className="text-lg font-bold text-foreground">{data.poolPrices.pool1252?.waxPerCheese?.toFixed(4) ?? '—'}</p>
              </div>
              <div className="rounded-lg border border-border/50 p-3 text-center">
                <p className="text-xs text-muted-foreground">CHEESE per WAX</p>
                <p className="text-lg font-bold text-foreground">{data.poolPrices.pool1252?.cheesePerWax?.toFixed(2) ?? '—'}</p>
              </div>
              <div className="rounded-lg border border-border/50 p-3 text-center">
                <p className="text-xs text-muted-foreground">WAXDAO per WAX</p>
                <p className="text-lg font-bold text-foreground">{data.poolPrices.pool1236?.waxdaoPerWax?.toFixed(2) ?? '—'}</p>
              </div>
              <div className="rounded-lg border border-border/50 p-3 text-center">
                <p className="text-xs text-muted-foreground">WAX per WAXDAO</p>
                <p className="text-lg font-bold text-foreground">{data.poolPrices.pool1236?.waxPerWaxdao?.toFixed(6) ?? '—'}</p>
              </div>
            </div>

            {/* CHEESEDrop Purchases */}
            <DropPurchaseLog
              purchases={dropPurchases ?? []}
              isLoading={purchasesLoading}
              isError={purchasesError}
            />

            {/* Failed Transactions */}
            <FailedTransactionLog transactions={failedTxs ?? []} isLoading={txsLoading} />

            {/* CHEESECrypt public room suppression */}
            <CryptRoomModerationPanel />

            {/* Node health (read-only) */}
            <NodeHealthPanel />
          </>
        ) : null}
          </TabsContent>
        </Tabs>
      </div>
    </Layout>
  );
}
