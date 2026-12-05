"use client";

import { useMemo, useState } from "react";
import { type SectionWithCourse } from "@/lib/scheduler/filters";
import {
  type CourseColor,
  getSectionColor,
} from "@/lib/scheduler/courseColors";
import { getScheduleKey } from "@/lib/scheduler/scheduleKey";
import { Searchskie } from "@/components/icons/Searchskie";
import { type SidebarTab } from "../right-sidebar/ScheduleSidebar";
import { CalendarView } from "./CalendarView";
import { CourseInfoPopup } from "./CourseInfoPopup/CourseInfoPopup";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";

interface SchedulerViewProps {
  schedules: SectionWithCourse[][];
  allSchedules: SectionWithCourse[][];
  selectedScheduleKey: string | null;
  colorMap: Map<string, CourseColor>;
  isFavorited: boolean;
  isLoading: boolean;
  sidebarTab: SidebarTab;
  onToggleFavorite: () => void;
  showFavorite?: boolean;
  isGuest?: boolean;
}

export function SchedulerView({
  schedules,
  allSchedules,
  selectedScheduleKey,
  colorMap,
  isFavorited,
  isLoading,
  sidebarTab,
  onToggleFavorite,
  showFavorite = true,
  isGuest = false,
}: SchedulerViewProps) {
  const currentSchedule = useMemo(() => {
    if (!selectedScheduleKey) return schedules[0] ?? allSchedules[0] ?? null;
    // Search filtered first, then all schedules
    return (
      schedules.find((s) => getScheduleKey(s) === selectedScheduleKey) ??
      allSchedules.find((s) => getScheduleKey(s) === selectedScheduleKey) ??
      schedules[0] ??
      null
    );
  }, [selectedScheduleKey, schedules, allSchedules]);

  const currentScheduleIndex = useMemo(() => {
    if (!currentSchedule) return 0;
    const currentKey = getScheduleKey(currentSchedule);
    // Check filtered list first, then all
    const filteredIdx = schedules.findIndex(
      (s) => getScheduleKey(s) === currentKey,
    );
    if (filteredIdx >= 0) return filteredIdx;
    const allIdx = allSchedules.findIndex(
      (s) => getScheduleKey(s) === currentKey,
    );
    return allIdx >= 0 ? allIdx : 0;
  }, [currentSchedule, schedules, allSchedules]);

  const asyncCourses = useMemo(() => {
    if (!currentSchedule) return [];
    return currentSchedule.filter(
      (section) =>
        !section.meetingTimes ||
        section.meetingTimes.length === 0 ||
        section.meetingTimes.every((mt) => !mt.days || mt.days.length === 0),
    );
  }, [currentSchedule]);

  const [asyncPopupState, setAsyncPopupState] = useState<{
    section: SectionWithCourse;
    rect: DOMRect;
    openedAt: number;
  } | null>(null);

  const activeList = sidebarTab === "all" ? allSchedules : schedules;
  const hasSchedules = activeList.length > 0 && currentSchedule;
  const showLoading = isLoading && !hasSchedules;
  const showEmpty = !isLoading && !hasSchedules;

  function handleStarClick() {
    if (isGuest) return;
    onToggleFavorite();
  }

  return (
    <div
      className="flex h-[calc(100vh-72px)] w-full flex-col"
      style={{ backgroundColor: "#F8F9F9" }}
    >
      {/* Schedule Heading */}
      {hasSchedules && (
        <div className="mb-2">
          <div className="flex items-center gap-2">
            <h1 className="text-neu8 text-2xl font-bold">
              Schedule {currentScheduleIndex + 1}
            </h1>
            <Tooltip>
              <TooltipTrigger
                delay={0}
                render={
                  <button
                    onClick={handleStarClick}
                    aria-disabled={isGuest}
                    className={cn(
                      "cursor-pointer",
                      isGuest && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <svg
                      width="19"
                      height="19"
                      viewBox="0 0 24 24"
                      fill={isFavorited ? "#E63946" : "none"}
                      stroke={isFavorited ? "#E63946" : "#858585"}
                      strokeWidth="2"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    >
                      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                    </svg>
                  </button>
                }
              />
              {isGuest && (
                <TooltipContent>
                  <p>Sign in to favourite schedules</p>
                </TooltipContent>
              )}
            </Tooltip>
          </div>
        </div>
      )}

      {/* Days of Week Header + Async Courses */}
      {hasSchedules && (
        <div className="border-neu25 rounded-t-lg border-x border-t bg-white">
          <div className="grid grid-cols-[65px_repeat(7,1fr)]">
            <div className="rounded-tl-lg bg-white">
              <div className="text-neu4 flex h-12 items-center justify-end pr-2 text-sm font-semibold">
                EST
              </div>
            </div>
            {["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"].map((day) => (
              <div
                key={day}
                className={`flex h-12 items-center justify-center bg-white ${day === "SAT" ? "rounded-tr-lg" : ""}`}
              >
                <div className="text-neu6 text-sm font-semibold">{day}</div>
              </div>
            ))}
          </div>
          {asyncCourses.length > 0 && (
            <div className="grid grid-cols-[65px_1fr]">
              <div />
              <div className="space-y-2 px-1 py-2">
                {asyncCourses.map((section, index) => {
                  const sectionColor = getSectionColor(section, colorMap);
                  return (
                    <div
                      key={index}
                      className="flex cursor-pointer items-stretch gap-0 rounded-lg px-2 py-1.5 transition-[filter] hover:brightness-95"
                      style={{ backgroundColor: sectionColor?.fill }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setAsyncPopupState({
                          section,
                          rect: e.currentTarget.getBoundingClientRect(),
                          openedAt: Date.now(),
                        });
                      }}
                    >
                      <div
                        className="w-1 shrink-0 rounded-full"
                        style={{ backgroundColor: sectionColor?.accent }}
                      />
                      <div className="flex items-center gap-3 pl-2">
                        <div className="text-neu8 truncate text-sm font-bold">
                          {section.courseSubject} {section.courseNumber}
                        </div>
                        <div className="text-neu6 truncate text-sm">
                          #{section.crn}
                        </div>
                        <div className="text-neu6 truncate text-sm italic">
                          Asynchronous
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Calendar View */}
      {hasSchedules && (
        <div className="min-h-0 flex-1 [scrollbar-width:none] overflow-auto [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          <CalendarView schedule={currentSchedule} colorMap={colorMap} />
        </div>
      )}
      {showLoading && (
        <div className="flex flex-1 items-center justify-center">
          <div className="flex flex-col items-center gap-1 text-center">
            <Searchskie className="w-72 pb-8" />
            <h1 className="text-xl font-semibold">
              Searching for possible schedules...
            </h1>
            <p className="">Thank you for your patience!</p>
          </div>
        </div>
      )}
      {showEmpty && (
        <div className="flex flex-1 items-center justify-center">
          <div className="flex flex-col items-center gap-1 text-center">
            <Searchskie className="w-72 pb-8" />
            <h1 className="text-xl font-semibold">No Schedules Found.</h1>
            <p className="">Try adjusting your filters or course selection.</p>
          </div>
        </div>
      )}
      {asyncPopupState && (
        <CourseInfoPopup
          key={asyncPopupState.openedAt}
          section={asyncPopupState.section}
          color={getSectionColor(asyncPopupState.section, colorMap)}
          anchorRect={asyncPopupState.rect}
          onClose={() => setAsyncPopupState(null)}
          positionBelow
        />
      )}
    </div>
  );
}
