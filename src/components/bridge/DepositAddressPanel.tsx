import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { RiskAcknowledgement } from "@/components/shared/RiskAcknowledgement";
import { DEPOSIT_NETWORKS, chainName, fetchDepositAddress, formatRawUnits, type DepositNetwork, type DepositToken } from "@/lib/alcorBridge";
import { cn } from "@/lib/utils";
import { TokenLogo } from "@/components/TokenLogo";
import { BridgeChainLogo } from "./BridgeChainLogo";

const EVM = new Set<DepositNetwork>(["mainnet", "bsc", "polygon", "base"]);
const amount = (raw: string | null, t: DepositToken) => (raw === null ? null : formatRawUnits(raw, t.decimals));

/**
 * Permanent personal deposit address on one chosen network, paying out to the WAX account.
 * One network per request (Alcor watches an address only on networks it was asked for).
 */
export function DepositAddressPanel({ account, idSuffix = "page" }: { account: string | null; idSuffix?: string }) {
  const [agreed, setAgreed] = useState(false);
  const [network, setNetwork] = useState<DepositNetwork | null>(null);
  const [requested, setRequested] = useState<ReadonlySet<DepositNetwork>>(new Set());
  const q = useQuery({
    queryKey: ["alcor-bridge-deposit", account, network],
    queryFn: () => fetchDepositAddress(account!, network!),
    enabled: !!account && !!network && requested.has(network),
    // Minimums move with gas prices, so they are read again; the address itself never changes.
    staleTime: 5 * 60_000,
    gcTime: Infinity,
    retry: false,
  });

  if (!account) return <p className="text-sm text-muted-foreground">Connect your wallet to get your deposit address.</p>;

  const name = network ? chainName(network) : "";
  const d = q.data && q.data.network === network ? q.data : null;
  const copy = () => d && navigator.clipboard.writeText(d.address).then(() => toast.success("Address copied"), () => toast.error("Could not copy the address"));

  return (
    <div className="space-y-4">
      <div>
        <h4 className="mb-2 text-sm font-semibold">Which network are you sending from?</h4>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label="Network you are sending from">
          {DEPOSIT_NETWORKS.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={network === n}
              onClick={() => setNetwork(n)}
              className={cn(
                "flex items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                network === n ? "border-cheese bg-cheese/15 text-cheese" : "border-border bg-muted hover:bg-accent",
              )}
            >
              <BridgeChainLogo chain={n} />
              {chainName(n)}
            </button>
          ))}
        </div>
      </div>

      {!network && <p className="text-xs text-muted-foreground">Each network has its own address. Pick the one your coins are on now, including when you withdraw from an exchange.</p>}

      {network && !d && (
        <div className="space-y-3">
          <RiskAcknowledgement kind="bridge" id={`bridge-terms-${idSuffix}`} checked={agreed} onCheckedChange={setAgreed} />
          <Button
            disabled={!agreed || q.isFetching}
            onClick={() => { if (requested.has(network)) void q.refetch(); else setRequested((s) => new Set(s).add(network)); }}
            className="w-full"
          >
            {q.isFetching ? "Getting address…" : `Show my ${name} deposit address`}
          </Button>
          {q.isError && !q.isFetching && <p className="text-sm text-destructive" role="alert">Could not get an address: {(q.error as Error).message}</p>}
        </div>
      )}

      {network && d && (
        <>
          <div className="flex flex-col items-center gap-3">
            <p className="flex items-center gap-2 text-sm font-semibold"><BridgeChainLogo chain={network} />Your {d.name} deposit address</p>
            <div className="rounded-lg bg-foreground p-3"><QRCodeSVG value={d.address} size={160} /></div>
            <div className="flex items-center gap-2 w-full">
              <code className="flex-1 text-xs break-all rounded bg-muted p-2" data-testid="deposit-address">{d.address}</code>
              <Button size="icon" variant="outline" onClick={copy} aria-label="Copy address"><Copy className="h-4 w-4" /></Button>
            </div>
            <p className="text-xs text-muted-foreground text-center">Arrives at <span className="text-cheese">{account}</span> on WAX, usually within a few minutes. No memo or wallet connection is needed: send from any wallet, or withdraw straight from an exchange to this address.</p>
          </div>
          <div className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs">
            ⚠️ Send only on <strong>{d.name}</strong>, and only the tokens listed below. Sending on any other network, or a token not listed, may lose the money. Amounts below the minimum wait at the address until more arrives.
            {EVM.has(network) && <> This address is watched only on the networks you have asked for here, so pick another network above before sending on it.</>}
          </div>
          {network === "solana" && (
            <p className="text-xs text-muted-foreground">USDC and USDT go to this address's token account; Phantom, Solflare and exchanges create it themselves. Alcor notes that some exchanges (Bybit) refuse to send to these addresses.</p>
          )}
          <ul className="text-xs">
            {d.tokens.map((t) => {
              const max = amount(t.max, t);
              return (
                <li key={t.symbol} className="flex items-center justify-between gap-2 border-t border-border py-2">
                  <span className="flex items-center gap-2 font-medium"><TokenLogo contract={t.symbol === "WAX" ? "eosio.token" : "wrap.alcor"} symbol={t.symbol} size="sm" />{t.symbol}</span>
                  <span className="text-muted-foreground text-right tabular-nums">
                    min {amount(t.least ?? t.min, t) ?? "unavailable"}{max !== null && <> · max {max}</>}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted-foreground">No bridge fee; up to 1% of the deposit pays forwarding gas. Alcor operates this service — CHEESEHub never holds or controls these funds.</p>
        </>
      )}
    </div>
  );
}
