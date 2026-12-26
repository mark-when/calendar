import { create } from "zustand";
import { AppState, MarkwhenState, useLpc } from "@markwhen/view-client";
import { equivalentPaths, EventPath } from "@markwhen/view-client/dist/paths";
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
): Record<string, Record<string, string>> => {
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

export const useStore = create<{
  appState: AppState;
  markwhenState: MarkwhenState;
  requestStateUpdate: () => void;
  setHoveringPath: (path?: EventPath) => void;
  setDetailPath: (path?: EventPath) => void;
  showInEditor: (path?: EventPath) => void;
  newEvent: (dateRange: DateRangeIso, immediate: boolean) => void;
  events?: EventInput[];
}>((set) => {
  let appState: AppState = {
    isDark: false,
    colorMap: { default: {} },
  };
  let markwhenState: MarkwhenState = {
    // @ts-ignore
    parsed: {},
    transformed: undefined,
  };
  let events = [] as EventInput[];

  const eventColor = (state: AppState | undefined, eventy: Eventy) => {
    const tags = eventy.tags;
    const source = (eventy as { source?: string })?.source || "default";
    if (!tags?.length) return undefined;
    return state?.colorMap?.[source]?.[tags[0]];
  };

  const isAllDay = (fromIso: string, toIso: string) => {
    const from = DateTime.fromISO(fromIso);
    const to = DateTime.fromISO(toIso);
    if (!from.isValid || !to.isValid) return false;
    // Treat events that end exactly at midnight after the start as all-day
    const durationMs = to.toMillis() - from.toMillis();
    const oneDayMs = 24 * 60 * 60 * 1000;
    const crossesMidnight = to.startOf("day").equals(to);
    return durationMs >= oneDayMs || crossesMidnight;
  };

  let initialized = false;

  const buildEvents = (
    mwState: MarkwhenState | undefined,
    curAppState: AppState | undefined
  ): EventInput[] => {
    const built: EventInput[] = [];
    const transformed = mwState?.transformed ?? mwState?.parsed?.events;
    if (!transformed) {
      return built;
    }
    for (const { eventy, path } of iter(transformed)) {
      if (isEvent(eventy)) {
        const color = eventColor(curAppState, eventy) || "31, 32, 35";
        const hovering = equivalentPaths(curAppState?.hoveringPath, path);
        const detail = equivalentPaths(curAppState?.detailPath, path);
        const dark = curAppState?.isDark;
        built.push({
          id: path.join(","),
          start: eventy.dateRangeIso.fromDateTimeIso,
          end: eventy.dateRangeIso.toDateTimeIso,
          title: `${eventy.firstLine.restTrimmed}`,
          backgroundColor: `rgba(${color}, ${
            hovering || detail ? 0.95 : 0.8
          })`,
          borderColor:
            hovering || detail
              ? dark
                ? "white"
                : "black"
              : `rgb(${color})`,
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

  const { postRequest } = useLpc(
    {
      appState(newState) {
        if (!initialized) {
          appState = newState;
          if (markwhenState?.transformed ?? markwhenState?.parsed?.events) {
            events = buildEvents(markwhenState, newState);
          }
          return;
        }
        set((oldState) => {
          const currentMarkwhen = oldState?.markwhenState;
          const transformed =
            currentMarkwhen?.transformed ?? currentMarkwhen?.parsed?.events;
          return {
            appState: newState,
            ...(transformed
              ? { events: buildEvents(currentMarkwhen, newState) }
              : {}),
          };
        });
      },
      markwhenState: (newState) => {
        if (!initialized) {
          markwhenState = newState;
          events = buildEvents(newState, appState);
          return;
        }
        set((oldState) => ({
          events: buildEvents(newState, oldState?.appState),
          markwhenState: newState,
        }));
      },
    },
    {
      initialAppStateFromMarkwhen: (state) => ({
        colorMap: colorMapFromMarkwhen(state.parsed),
      }),
    }
  );

  initialized = true;

  const requestStateUpdate = () => {
    postRequest("appState");
    postRequest("markwhenState");
  };
  const setHoveringPath = (path?: EventPath) =>
    postRequest("setHoveringPath", path);
  const setDetailPath = (path?: EventPath) =>
    postRequest("setDetailPath", path);
  const showInEditor = (path?: EventPath) => postRequest("showInEditor", path);
  const newEvent = (
    range: DateRangeIso,
    immediate: boolean,
    granularity?: DateTimeGranularity
  ) =>
    postRequest("newEvent", {
      dateRangeIso: range,
      granularity,
      immediate,
    });

  return {
    requestStateUpdate,
    setHoveringPath,
    setDetailPath,
    showInEditor,
    newEvent,
    appState,
    markwhenState,
    events,
  };
});

// const useStore = create<State & Actions & Events>((set) => {
//   const stateAndTransformedEvents = {
//     transformedEvents: []
//   } as State & Events;

//   const { postRequest } = useLpc({
//     state: (newState) => {
//       set(
//         produce(stateAndTransformedEvents, (s) => {
//           const eventColor = (node: SomeNode) => {
//             const ourTags = isEventNode(node)
//               ? eventy.eventDescription.tags
//               : node.tags;
//             return ourTags
//               ? newState.markwhen?.page?.parsed?.tags[ourTags[0]]
//               : undefined;
//           };

//           let events = [] as EventInput[];
//           const transformed = newState.markwhen?.page?.transformed;
//           if (transformed) {
//             for (const { node, path } of iterate(transformed)) {
//               if (isEventNode(node)) {
//                 const color = eventColor(node) || "31, 32, 35";
//                 const hovering = eqPath(
//                   newState.app?.hoveringPath?.pageFiltered?.path,
//                   path
//                 );
//                 const detail = eqPath(newState.app?.detailPath?.path, path);
//                 const dark = newState.app?.isDark;
//                 events.push({
//                   id: path.join(","),
//                   start: eventy.dateRangeIso.fromDateTimeIso,
//                   end: eventy.dateRangeIso.toDateTimeIso,
//                   title: `${eventy.eventDescription.eventDescription}`,
//                   // backgroundColor: `rgba(${color}, ${
//                   //   hovering || detail ? 0.95 : 0.8
//                   // })`,
//                   // borderColor:
//                   //   hovering || detail
//                   //     ? dark
//                   //       ? "white"
//                   //       : "black"
//                   //     : `rgb(${color})`,
//                   dateText: eventy.dateText,
//                 });
//               }
//             }
//           }
//           return { ...newState, transformedEvents: events };
//         })
//       );
//     },
