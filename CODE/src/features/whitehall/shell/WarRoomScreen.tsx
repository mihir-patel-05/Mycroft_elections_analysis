import type { ReactNode } from "react";

/** Wraps a screen that came from the War Room in the layout its stylesheet (warRoom.css) expects. */
export const WarRoomScreen = ({ children }: { children: ReactNode }) => <div className="wr-app">{children}</div>;
