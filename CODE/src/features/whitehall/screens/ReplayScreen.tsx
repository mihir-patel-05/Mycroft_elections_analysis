import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useReplay } from "../api/client";
import { readAddress, writeAddress, type ReplayAddress } from "../replay/address";
import "../replay/replay.css";
import { ReplayNight } from "../replay/ReplayNight";
import { NoData, ReadState, ScreenHead } from "../ui/parts";

const YEARS = [2026, 2024, 2020];

/** The election-night replay (F-10), with how the count came in (F-16). */
export default function ReplayScreen() {
  const [search, setSearch] = useSearchParams();
  const address = useMemo(() => readAddress(search), [search]);
  // Two changes can land in one tick (a race picked while playing), so each starts from the address as it is now.
  const patch = useCallback((change: Partial<ReplayAddress>) => {
    setSearch(writeAddress(new URLSearchParams(window.location.search), change), { replace: true, preventScrollReset: true });
  }, [setSearch]);
  const read = useReplay(address.year);
  const data = read.data?.data;
  return (
    <>
      <ScreenHead
        title={`Election-night replay, ${address.year}`}
        lede="Play the night, or drag to a moment. The map, seats, calls, closest races, market prices and the count all show what was known then."
        actions={
          <div className="seg rp-years" role="group" aria-label="Election year">
            {YEARS.map((year) => <button key={year} type="button" className="btn sm num" aria-pressed={address.year === year} onClick={() => patch({ year, at: null, race: null })}>{year}</button>)}
          </div>
        }
      />
      {!data ? <div className="rp-first"><ReadState loading={read.isPending} error={read.error} what={`the ${address.year} night`} retry={() => read.refetch()} /></div>
        : data.available === false ? (
          <NoData>
            <strong>There is no replay for {address.year}.</strong> {data.reason}{" "}
            {address.year !== 2026 ? <button type="button" className="lnk" onClick={() => patch({ year: 2026, at: null, race: null })}>See the 2026 replay</button> : null}
          </NoData>
        ) : <ReplayNight key={data.year} answer={read.data!} night={data} address={address} patch={patch} />}
    </>
  );
}
