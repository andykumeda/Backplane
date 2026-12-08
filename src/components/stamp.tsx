"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;
const localTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short",
});

export function Stamp({ value }: { value: string }) {
  // The server cannot know the device's time zone during initial rendering.
  const ready = useSyncExternalStore(subscribe, clientReady, serverReady);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const label = ready ? localTime.format(date) : undefined;
  return <time dateTime={date.toISOString()} title={label}>{label ?? "…"}</time>;
}
