import { useNow } from "@/features/war-room/useNow";
import { todayEt } from "../home/certification";
import { SENATE_SEATS_2028 } from "../seats2028";
import { asOfEt } from "../format";
import { CHECKED_ON, countdown, ELECTION_DAY_LABEL } from "./calendar";

/** Class III of the Senate, whose terms end on Jan 3, 2029. Used until the seat list is filled in. */
const CLASS_III = 34;
const count = Object.keys(SENATE_SEATS_2028).length;
const specials = Object.values(SENATE_SEATS_2028).filter((seat) => seat.special).length;

const out = (href: string, name: string) => <a href={href} target="_blank" rel="noreferrer">{name}</a>;

/** How long until election day, and what is voted on. */
export function Ballot() {
  const left = countdown(todayEt(new Date(useNow(60_000))));
  return (
    <>
      <dl className="h28-stats">
        <div><dt className="eyebrow">Election day</dt><dd className="mid">{left ?? "Past"}</dd><dd className="small">{ELECTION_DAY_LABEL}</dd></div>
        <div><dt className="eyebrow">President</dt><dd className="mid">538</dd><dd className="small">electoral votes, 270 to win</dd></div>
        <div><dt className="eyebrow">Senate</dt><dd className="mid">{count || CLASS_III}</dd><dd className="small">seats up{specials ? `, ${specials} of them special` : ""}</dd></div>
        <div><dt className="eyebrow">House</dt><dd className="mid">435</dd><dd className="small">seats, all of them</dd></div>
      </dl>
      <p className="src h28-gap">
        <b>Source</b>{out("https://www.archives.gov/electoral-college/allocation", "National Archives")} · {out("https://www.senate.gov/senators/Class_III.htm", "U.S. Senate")} · {out("https://www.house.gov/the-house-explained", "U.S. House")}, checked <span className="num">{asOfEt(CHECKED_ON)}</span>
      </p>
    </>
  );
}
