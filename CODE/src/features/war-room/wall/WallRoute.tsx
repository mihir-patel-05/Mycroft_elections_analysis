import { Navigate, useLocation } from "react-router-dom";
import { PATHS } from "@/features/whitehall/paths";
import { useWarRoomFlag } from "../flags";
import { WallScreen } from "./WallScreen";

/** The wall, or Election night while an admin has the wall switched off. */
export function WallRoute() {
  const { search } = useLocation();
  return useWarRoomFlag("wall_mode") ? <WallScreen /> : <Navigate to={{ pathname: PATHS.night, search }} replace />;
}
