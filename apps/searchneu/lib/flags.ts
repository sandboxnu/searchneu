import { flag } from "flags/next";

export const roomsFlag = flag({
  key: "rooms",
  description: "Enable experimental rooms page",
  decide() {
    return false;
  },
});
