import { Link } from "react-router-dom";
import { ComingSoon } from "../forecast/ComingSoon";
import { Ballot } from "../hub2028/Ballot";
import { CalendarPane } from "../hub2028/CalendarPane";
import { FieldSummary } from "../hub2028/FieldSummary";
import { HubNewsPane } from "../hub2028/news/HubNewsPane";
import { SenateSeats } from "../hub2028/SenateSeats";
import { PATHS } from "../paths";
import { SENATE_SEATS_2028 } from "../seats2028";
import { Pane, ScreenHead } from "../ui/parts";
import "../hub2028/hub2028.css";

/** The 2028 view's front page: what is on the ballot, who is running, and what happens next. */
export default function Hub2028Screen() {
  return (
    <>
      <ScreenHead title="The road to Nov 7, 2028" lede="What is on the ballot, who is running, and what happens next."
        actions={<Link className="btn solid" to={PATHS.yourMap}>Fill in your map</Link>} />
      <Ballot />
      <div className="split">
        <div className="main">
          <FieldSummary />
          <HubNewsPane />
          <Pane title="Forecast"><ComingSoon /></Pane>
          <SenateSeats seats={SENATE_SEATS_2028} />
        </div>
        <div className="side"><CalendarPane /></div>
      </div>
    </>
  );
}
