import type { V1Meta } from "../api/types";
import { swing } from "../format";
import { Chip, PartyMark } from "../ui/parts";
import { settled, shortSwing } from "./rows";

/** A swing with its party mark: the mark is decoration, the words say it. */
export function SwingText({ value, long = false }: { value: number; long?: boolean }) {
  const flat = settled(value);
  return (
    <>
      {flat ? <PartyMark party={flat > 0 ? "D" : "R"} /> : null}
      {long ? swing(flat) : shortSwing(flat)}
    </>
  );
}

export const TestDataChip = ({ meta }: { meta: V1Meta | undefined }) => (meta?.isMockData ? <Chip kind="hatch">Test data</Chip> : null);
export const DifferentOffices = () => <Chip kind="dash" title="Part of the change is about the candidates">Different offices</Chip>;
