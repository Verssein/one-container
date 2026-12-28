import type { Phase } from "../src/decide.ts";

/** What each state means for the person in front of the screen. */
export const WORDS: Record<
  Phase,
  { title: string; tone: "idle" | "busy" | "good" | "bad"; text: string; retry?: string }
> = {
  off: { title: "Off", tone: "idle", text: "No container is running." },
  creating: { title: "Creating", tone: "busy", text: "Railway is building and starting the container." },
  running: { title: "Running", tone: "good", text: "One container is running." },
  stopping: { title: "Stopping", tone: "busy", text: "Railway is removing the container." },
  unsure: {
    title: "Checking",
    tone: "busy",
    text: "The start was sent, but Railway has not confirmed it yet.",
    retry: "Do not start again yet. This page finds out by itself, within a minute.",
  },
  lost: {
    title: "Not started",
    tone: "bad",
    text: "Railway never confirmed the start, and no container has appeared for a minute.",
    retry: "It is safe to start again. If the first one still turns up, the extra container is removed.",
  },
  refused: {
    title: "Refused",
    tone: "bad",
    text: "Railway said no, so nothing was created.",
    retry: "It is safe to start again, but the reason may still be there.",
  },
  failed: {
    title: "Failed",
    tone: "bad",
    text: "The container could not be built or started.",
    retry: "It is safe to start again. The same error will probably come back until the service is fixed.",
  },
  crashed: {
    title: "Crashed",
    tone: "bad",
    text: "The container was running and stopped by itself.",
    retry: "It is safe to start again.",
  },
  gone: {
    title: "Stopped elsewhere",
    tone: "bad",
    text: "The container was removed outside this page.",
    retry: "It is safe to start again.",
  },
};
