import type { FieldData, V1Meta } from "../api/types";
import { dateTimeEt } from "../format";
import type { Feed } from "../shell/feeds";
import { isPendingConnection, type News2028Data } from "./news/news";
import { PrimaryPollsError, type PrimaryPolls } from "./primaryPolls";

/** What the 2028 view's status line says. It never mentions the 2026 record, so an old time can't be read as this view's. */
interface Read<T> { data: T | undefined; isError: boolean; error: unknown }

export function fieldFeed({ data, isError }: Read<{ data: FieldData; meta: V1Meta }>): Feed {
  if (!data) return { name: "Presidential field", text: isError ? "could not be loaded" : "loading", fresh: false };
  const people = data.data.candidates.length;
  return { name: "Presidential field", text: `${people || "no"} ${people === 1 ? "person" : "people"} listed, read ${dateTimeEt(data.meta.generatedAt)}`, fresh: !isError };
}

export function primaryPollsFeed({ data, isError, error }: Read<PrimaryPolls>, on: boolean): Feed {
  const name = "Primary polls";
  if (!on) return { name, text: "not connected", fresh: false };
  if (data) return { name, text: data.syncedAt ? `VoteHub, read ${dateTimeEt(data.syncedAt)}` : "not read yet", fresh: Boolean(data.syncedAt) && !isError };
  if (!isError) return { name, text: "loading", fresh: false };
  const problem = error instanceof PrimaryPollsError ? error.problem : "failed";
  return { name, text: problem === "failed" ? "could not be loaded" : problem === "waiting" ? "not read yet" : "not connected", fresh: false };
}

export function newsFeed({ data, isError, error }: Read<{ data: News2028Data; meta: V1Meta }>): Feed {
  const name = "News";
  if (isPendingConnection({ data, error })) return { name, text: "pending connection", fresh: false };
  if (!data) return { name, text: isError ? "could not be loaded" : "loading", fresh: false };
  const { state, lastCheckedAt } = data.data.collection;
  if (!lastCheckedAt) return { name, text: "not collected yet", fresh: false };
  return { name, text: `Google News, ${state === "late" ? "last checked" : "checked"} ${dateTimeEt(lastCheckedAt)}`, fresh: state === "current" && !isError };
}

export const forecastFeed: Feed = { name: "Forecast", text: "not released yet", fresh: false };
