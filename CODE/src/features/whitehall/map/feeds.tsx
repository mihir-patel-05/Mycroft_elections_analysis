import { useEffect } from "react";
import { useOddsView } from "@/features/election-monitor/oddsMap";
import { useTariffExposure } from "@/features/war-room/costOfLiving/costOfLiving";
import { useReplayPrices } from "../api/client";

/**
 * Three shared hooks have no off switch. Each of these mounts one, so useLayer can open a feed only while its layer
 * is on screen. They render nothing.
 */
export type MarketData = Pick<ReturnType<typeof useOddsView>, "status" | "view">;
export function MarketFeed({ office, onData }: { office: "senate" | "house"; onData: (data: MarketData) => void }) {
  const { status, view } = useOddsView(true, office);
  useEffect(() => onData({ status, view }), [status, view, onData]);
  return null;
}

export type StoredPriceData = Pick<ReturnType<typeof useReplayPrices>, "data" | "isError" | "refetch">;
export function StoredPriceFeed({ onData }: { onData: (data: StoredPriceData) => void }) {
  const { data, isError, refetch } = useReplayPrices();
  useEffect(() => onData({ data, isError, refetch }), [data, isError, refetch, onData]);
  return null;
}

export type TariffData = Pick<ReturnType<typeof useTariffExposure>, "data" | "isError" | "refetch">;
export function TariffFeed({ onData }: { onData: (data: TariffData) => void }) {
  const { data, isError, refetch } = useTariffExposure();
  useEffect(() => onData({ data, isError, refetch }), [data, isError, refetch, onData]);
  return null;
}
