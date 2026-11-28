"use client";

import { useEffect, useState } from "react";

// Used if CoinGecko can't be reached (checked 28 Nov 2026: 1 SOL ≈ GH₵ 842).
const FALLBACK_GHS_PER_SOL = 842;

// Live SOL → cedi rate from CoinGecko, refreshed every 5 minutes.
export function useGhsPerSol() {
  const [rate, setRate] = useState(FALLBACK_GHS_PER_SOL);
  useEffect(() => {
    const load = () =>
      fetch("https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=ghs")
        .then((r) => r.json())
        .then((d) => d?.solana?.ghs && setRate(d.solana.ghs))
        .catch(() => {});
    load();
    const id = setInterval(load, 5 * 60_000);
    return () => clearInterval(id);
  }, []);
  return rate;
}

export const formatGhs = (cedis: number) =>
  `GH₵ ${cedis.toLocaleString("en-GH", { maximumFractionDigits: cedis < 10 ? 2 : 0 })}`;

export const formatSol = (sol: number) => `${Number(sol.toFixed(4))} SOL`;
