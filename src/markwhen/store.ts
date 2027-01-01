import { create } from "zustand";
import {
  connectViewClient,
  equivalentPaths,
  type ColorMap,
  type DocumentState,
  type EventPath,
  type InteractionState,
  type ViewThemePayload,
} from "@markwhen/view-client";
import {
  COLORS,
  DateRangeIso,
  DateTimeGranularity,
  Eventy,
  hexToRgb,
  HUMAN_COLORS,
  isEvent,
  iter,
  RangeType,
  Timeline,
} from "@markwhen/parser";
import { EventInput } from "@fullcalendar/core";
import { DateTime } from "luxon";

const colorMapFromMarkwhen = (
  timeline: Timeline | undefined
): ColorMap => {
  const map: Record<string, string> = {};
  if (!timeline?.ranges) {
    return { default: map };
  }
  let colorIndex = 0;
  for (const r of timeline.ranges) {
    if (r.type !== RangeType.Tag || !r.content?.tag) {
      continue;
    }
    const tag = r.content.tag as string;
    if (map[tag]) {
      continue;
    }
    const headerDefinition = timeline.header?.[")" + tag];
    const tagColorDefinition: string | undefined =
      (typeof headerDefinition === "string" && headerDefinition) ||
      (typeof headerDefinition === "object" && headerDefinition?.color) ||
      undefined;
    let color: string;
    if (tagColorDefinition) {
      const humanColorIndex = HUMAN_COLORS.indexOf(tagColorDefinition);
      if (humanColorIndex === -1) {
        const rgb = hexToRgb(tagColorDefinition);
        color = rgb ?? COLORS[colorIndex++ % COLORS.length];
      } else {
        color = COLORS[humanColorIndex];
      }
    } else {
      color = COLORS[colorIndex++ % COLORS.length];
    }
    map[tag] = color;
  }
  return { default: map };
};

const normalizeRgbColor = (raw?: string): string | undefined => {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (trimmed.startsWith("#")) {
    return hexToRgb(trimmed);
  }
  if (/^\d+\s*,\s*\d+\s*,\s*\d+$/.test(trimmed)) {
    return trimmed;
  }
  return undefined;
};

interface CalendarStoreState {
  theme?: ViewThemePayload;
  isDark: boolean;
  document?: DocumentState;
  interaction: InteractionState;
  events: EventInput[];
  jumpToRangeCallback?: (range: DateRangeIso) => void;
  setJumpToRangeCallback: (cb?: (range: DateRangeIso) => void) => void;
  requestStateUpdate: () => void;
  setHoveringPath: (path?: EventPath) => void;
  setDetailPath: (path?: EventPath) => void;
  showInEditor: (path?: EventPath) => void;
  newEvent: (
    dateRange: DateRangeIso,
    immediate: boolean,
    granularity?: DateTimeGranularity
  ) => void;
}

export const useStore = create<CalendarStoreState>((set, get) => {
  let themeState: ViewThemePayload | undefined;
  let isDarkState = false;
  let documentState: DocumentState | undefined;
  let interactionState: InteractionState = {};
  let events: EventInput[] = [];

  const eventColor = (doc: DocumentState | undefined, eventy: Eventy) => {
    const tags = eventy.tags;
    const source = (eventy as { source?: string })?.source || "default";
    if (!tags?.length) return undefined;
    return doc?.colorMap?.[source]?.[tags[0]] ?? doc?.colorMap?.default?.[tags[0]];
  };

  const isAllDay = (fromIso: string, toIso: string) => {
    const from = DateTime.fromISO(fromIso);
    const to = DateTime.fromISO(toIso);
    if (!from.isValid || !to.isValid) return false;
    const durationMs = to.toMillis() - from.toMillis();
    const oneDayMs = 24 * 60 * 60 * 1000;
    const crossesMidnight = to.startOf("day").equals(to);
    return durationMs >= oneDayMs || crossesMidnight;
  };

  let initialized = false;

  const buildEvents = (
    doc: DocumentState | undefined,
    interaction: InteractionState | undefined,
    dark: boolean
  ): EventInput[] => {
    const built: EventInput[] = [];
    const transformed = doc?.transformed ?? doc?.parsed?.events;
    if (!transformed) {
      return built;
    }
    for (const { eventy, path } of iter(transformed)) {
      if (isEvent(eventy)) {
        const rawColor = eventColor(doc, eventy);
        const rgbColor = normalizeRgbColor(rawColor);
        const hovering = equivalentPaths(interaction?.hoveringPath, path);
        const detail = equivalentPaths(interaction?.detailPath, path);
        const active = hovering || detail;

        const backgroundColor = rgbColor
          ? `rgba(${rgbColor}, ${active ? (dark ? 0.42 : 0.34) : dark ? 0.28 : 0.22})`
          : rawColor
            ? rawColor
            : active
              ? "var(--mw-accent-muted, var(--mw-fb-accent-muted))"
              : "var(--mw-accent-subtle, var(--mw-fb-accent-subtle))";

        const borderColor = active
          ? "var(--mw-text-primary, var(--mw-fb-text-primary))"
          : rgbColor
            ? `rgb(${rgbColor})`
            : rawColor
              ? rawColor
              : "var(--mw-accent-border, var(--mw-fb-accent-border))";

        built.push({
          id: path.join(","),
          start: eventy.dateRangeIso.fromDateTimeIso,
          end: eventy.dateRangeIso.toDateTimeIso,
          title: `${eventy.firstLine.restTrimmed}`,
          backgroundColor,
          borderColor,
          textColor:
            "var(--mw-calendar-event-text, var(--mw-text-primary, var(--mw-fb-calendar-event-text)))",
          allDay: isAllDay(
            eventy.dateRangeIso.fromDateTimeIso,
            eventy.dateRangeIso.toDateTimeIso
          ),
          dateText: eventy.firstLine.datePart,
        });
      }
    }
    return built;
  };

  const client = connectViewClient(
    {
      theme(newTheme) {
        const nextDark = Boolean(newTheme.isDark);
        if (!initialized) {
          themeState = newTheme;
          isDarkState = nextDark;
          if (documentState) {
            events = buildEvents(documentState, interactionState, nextDark);
          }
          return;
        }
        set((oldState) => ({
          theme: newTheme,
          isDark: nextDark,
          ...(oldState.document
            ? {
                events: buildEvents(
                  oldState.document,
                  oldState.interaction,
                  nextDark
                ),
              }
            : {}),
        }));
      },
      document(newDoc) {
        if (!initialized) {
          documentState = newDoc;
          events = buildEvents(newDoc, interactionState, isDarkState);
          return;
        }
        set((oldState) => ({
          document: newDoc,
          events: buildEvents(newDoc, oldState.interaction, oldState.isDark),
        }));
      },
      interaction(newInteraction) {
        if (!initialized) {
          interactionState = newInteraction;
          if (documentState) {
            events = buildEvents(documentState, newInteraction, isDarkState);
          }
          return;
        }
        set((oldState) => ({
          interaction: newInteraction,
          ...(oldState.document
            ? {
                events: buildEvents(
                  oldState.document,
                  newInteraction,
                  oldState.isDark
                ),
              }
            : {}),
        }));
      },
      jumpToRange({ dateRangeIso }) {
        if (initialized) {
          get().jumpToRangeCallback?.(dateRangeIso);
        }
      },
    },
    {
      autoApplyTheme: true,
      initialDocumentFromStatic: (doc) => ({
        colorMap: colorMapFromMarkwhen(doc.parsed),
      }),
    }
  );

  initialized = true;

  const requestStateUpdate = () => {
    void client
      .request("getTheme")
      .then((t) => {
        if (t) {
          const nextTheme = t as ViewThemePayload;
          const nextDark = Boolean(nextTheme.isDark);
          set((oldState) => ({
            theme: nextTheme,
            isDark: nextDark,
            ...(oldState.document
              ? {
                  events: buildEvents(
                    oldState.document,
                    oldState.interaction,
                    nextDark
                  ),
                }
              : {}),
          }));
        }
      })
      .catch(() => {});
    void client
      .request("getDocument")
      .then((d) => {
        if (d) {
          const nextDoc = d as DocumentState;
          set((oldState) => ({
            document: nextDoc,
            events: buildEvents(nextDoc, oldState.interaction, oldState.isDark),
          }));
        }
      })
      .catch(() => {});
    void client
      .request("getInteraction")
      .then((i) => {
        if (i) {
          const nextInteraction = i as InteractionState;
          set((oldState) => ({
            interaction: nextInteraction,
            ...(oldState.document
              ? {
                  events: buildEvents(
                    oldState.document,
                    nextInteraction,
                    oldState.isDark
                  ),
                }
              : {}),
          }));
        }
      })
      .catch(() => {});
  };

  const setHoveringPath = (path?: EventPath) =>
    client.sendEvent("setHoveringPath", path);
  const setDetailPath = (path?: EventPath) =>
    client.sendEvent("setDetailPath", path);
  const showInEditor = (path?: EventPath) => {
    if (path) {
      void client.request("showInEditor", path).catch(() => {});
    }
  };
  const newEvent = (
    range: DateRangeIso,
    immediate: boolean,
    granularity?: DateTimeGranularity
  ) => {
    void client
      .request("newEvent", {
        dateRangeIso: range,
        granularity,
        immediate,
      })
      .catch(() => {});
  };

  return {
    theme: themeState,
    isDark: isDarkState,
    document: documentState,
    interaction: interactionState,
    events,
    jumpToRangeCallback: undefined,
    setJumpToRangeCallback: (cb) => set({ jumpToRangeCallback: cb }),
    requestStateUpdate,
    setHoveringPath,
    setDetailPath,
    showInEditor,
    newEvent,
  };
});
