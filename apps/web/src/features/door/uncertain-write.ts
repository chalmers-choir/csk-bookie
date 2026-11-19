import { useSyncExternalStore } from "react";
import type { DoorWrite } from "./door-api";

/**
 * A door write whose response was lost. It holds only opaque IDs and outlives the Booking
 * screen, so a sign-in after session expiry can resume it. Only the Staff Actor who sent it
 * may retry it, against the same Event.
 */
export interface UncertainDoorWrite {
  write: DoorWrite;
  staffId: string;
  eventId: string;
  bookingId: string;
}

let current: UncertainDoorWrite | null = null;
const listeners = new Set<() => void>();

export function setUncertainDoorWrite(next: UncertainDoorWrite | null) {
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useUncertainDoorWrite() {
  return useSyncExternalStore(subscribe, () => current);
}
