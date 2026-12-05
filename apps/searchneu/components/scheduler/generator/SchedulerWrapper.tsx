"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  type ScheduleFilters,
  type SectionWithCourse,
} from "@/lib/scheduler/filters";
import { applyFiltersToParams } from "@/lib/scheduler/filterParams";
import { getCourseColorMap } from "@/lib/scheduler/courseColors";
import { getScheduleKey } from "@/lib/scheduler/scheduleKey";
import { SchedulerView } from "./calendar/SchedulerView";
import {
  ScheduleSidebar,
  type SidebarTab,
} from "./right-sidebar/ScheduleSidebar";
import { FilterPanel } from "./left-sidebar/FilterPanel";
import { GroupedTerms, Campus, Nupath } from "@/lib/catalog/types";
import {
  PlanData,
  PlanCourse,
  PlanSection,
  PlanUpdateData,
} from "@/lib/scheduler/types";
import { authClient } from "@/lib/auth/auth-client";
import {
  useLocalStorage,
  SCHEDULER_GUEST_PLAN_KEY,
} from "@/lib/scheduler/useLocalStorage";
import { toast } from "sonner";

type StoredGuestPlan = PlanData & { migratedPlanId?: number };

interface SchedulerWrapperProps {
  nupathOptions: { label: string; value: string }[];
  terms: GroupedTerms;
  campuses: Campus[];
  nupaths: Nupath[];
}

export function SchedulerWrapper({
                                   nupathOptions,
                                   terms,
                                   campuses,
                                   nupaths,
                                 }: SchedulerWrapperProps) {
  const { data: session, isPending } = authClient.useSession();
  const signedIn = isPending || session;
  const [, setGuestPlan] = useLocalStorage<PlanData | null>(
      SCHEDULER_GUEST_PLAN_KEY,
      null,
  );
  const router = useRouter();

  const [selectedScheduleKey, setSelectedScheduleKey] = useState<string | null>(
      null,
  );
  // Map of schedule key to favorited-schedule ID from the API
  const [favoritedSchedules, setFavoritedSchedules] = useState<
      Map<string, number>
  >(new Map());
  // Store the plan ID from when we save the plan initially
  const [planId, setPlanId] = useState<number | null>(null);
  const [planName, setPlanName] = useState<string>("Plan");
  const searchParams = useSearchParams();
  const planIdFromUrl = searchParams.get("planId");

  const [filters, setFilters] = useState<ScheduleFilters>({});
  const [planRefreshTrigger, setPlanRefreshTrigger] = useState(0);
  const [schedules, setSchedules] = useState<SectionWithCourse[][]>([]);
  const [isLoadingSchedules, setIsLoadingSchedules] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("filters");
  // True on both server and client when we have a planId but haven't loaded schedules yet
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [courseToSections, setCourseToSections] = useState<
      Map<number, SectionWithCourse[]>
  >(new Map());

  // Track whether we've already synced the plan to avoid duplicate syncs
  const planSyncRef = useRef(false);
  // Track if we just loaded filters from DB to skip initial patch
  const justLoadedFiltersRef = useRef(false);
  // Track previous locked/hidden state to avoid unnecessary course updates
  const prevLockedHiddenRef = useRef<{
    locked: Set<number>;
    hidden: Set<number>;
  } | null>(null);
  // Skip one regeneration after a load that already generated its schedules
  const skipNextRegenerateRef = useRef(false);
  // Debounce timer for favorite/unfavorite requests
  const favoriteDebounceRef = useRef<NodeJS.Timeout | null>(null);
  // Guards the guest-plan migration effect from firing more than once per
  // mount.
  const migrationAttemptedRef = useRef(false);

  // Build campus ID -> campus name mapping from the provided campuses data
  const campusIdToName = useMemo(() => {
    const mapping = new Map<number, string>();
    for (const campus of campuses) {
      mapping.set(campus.id, campus.name);
    }
    return mapping;
  }, [campuses]);

  const campusNameToId = useMemo(() => {
    const mapping = new Map<string, number>();
    for (const campus of campuses) {
      mapping.set(campus.name, campus.id);
    }
    return mapping;
  }, [campuses]);

  // Build nupath ID -> short code mapping from the provided nupaths data
  const nupathIdToShort = useMemo(() => {
    const mapping = new Map<number, string>();
    for (const nupath of nupaths) {
      mapping.set(nupath.id, nupath.short);
    }
    return mapping;
  }, [nupaths]);

  // Build nupath short code -> ID reverse mapping for saving
  const nupathShortToId = useMemo(() => {
    const mapping = new Map<string, number>();
    for (const nupath of nupaths) {
      mapping.set(nupath.short, nupath.id);
    }
    return mapping;
  }, [nupaths]);

  const toggleHiddenSection = useCallback((sectionId: number) => {
    setFilters((prev) => {
      const next = new Set(prev.hiddenSectionIds ?? []);
      if (next.has(sectionId)) next.delete(sectionId);
      else next.add(sectionId);
      return { ...prev, hiddenSectionIds: next };
    });
  }, []);

  // Reset sync ref when URL planId changes or when plan is refreshed
  useEffect(() => {
    planSyncRef.current = false;
  }, [planIdFromUrl, planRefreshTrigger]);

  useEffect(() => {
    if (!signedIn || planIdFromUrl || migrationAttemptedRef.current) return;

    let raw: StoredGuestPlan | null = null;
    try {
      const item = window.localStorage.getItem(SCHEDULER_GUEST_PLAN_KEY);
      raw = item ? (JSON.parse(item) as StoredGuestPlan) : null;
    } catch {
      raw = null;
    }

    if (!raw?.courses || raw.courses.length === 0) return;

    migrationAttemptedRef.current = true;

    // Already migrated, and nothing's changed since — resume that plan
    // instead of creating a duplicate.
    if (raw.migratedPlanId) {
      router.replace(`/scheduler/generator?planId=${raw.migratedPlanId}`);
      return;
    }

    const guestPlanToMigrate = raw;

    const migrateGuestPlan = async () => {
      try {
        const activeTerm = terms.neu[0];

        const response = await fetch("/api/scheduler/saved-plans", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            term: activeTerm.term + activeTerm.part,
            name: guestPlanToMigrate.name ?? "Plan",
            numCourses: guestPlanToMigrate.numCourses,
            startTime: guestPlanToMigrate.startTime,
            endTime: guestPlanToMigrate.endTime,
            freeDays: guestPlanToMigrate.freeDays,
            includeHonorsSections: guestPlanToMigrate.includeHonorsSections,
            includeRemoteSections: guestPlanToMigrate.includeRemoteSections,
            hideFilledSections: guestPlanToMigrate.hideFilledSections,
            campus: guestPlanToMigrate.campus,
            nupaths: guestPlanToMigrate.nupaths,
            courses: guestPlanToMigrate.courses,
          }),
        });

        if (!response.ok) {
          console.error("Failed to migrate guest plan:", response.status);
          toast(
              "Couldn't save your guest plan to your account. It's still saved locally — try refreshing.",
          );
          return;
        }

        const createdPlan = await response.json();
        setGuestPlan({
          ...guestPlanToMigrate,
          migratedPlanId: createdPlan.id,
        } as StoredGuestPlan);
        toast(
            `Your guest plan "${guestPlanToMigrate.name}" was saved to your account!`,
        );
        router.replace(`/scheduler/generator?planId=${createdPlan.id}`);
      } catch (error) {
        console.error("Error migrating guest plan:", error);
        toast(
            "Couldn't save your guest plan to your account. It's still saved locally — try refreshing.",
        );
      }
    };

    migrateGuestPlan();
  }, [signedIn, planIdFromUrl, terms, router, setGuestPlan]);

  // Load existing plan from URL if available
  useEffect(() => {
    const loadPlan = async () => {
      if (!signedIn) {
        let raw: PlanData | null = null;
        try {
          const item = window.localStorage.getItem(SCHEDULER_GUEST_PLAN_KEY);
          raw = item ? (JSON.parse(item) as PlanData) : null;
        } catch {
          raw = null;
        }

        if (!raw) {
          return; // nothing saved yet — stay at empty defaults
        }

        if (planSyncRef.current) {
          return;
        }
        planSyncRef.current = true;
        setIsLoadingSchedules(true);

        try {
          setPlanName(raw.name ?? "Plan");

          const lockedCourseIds: Set<number> = new Set();
          const hiddenSectionIds: Set<number> = new Set();
          const allCourseIds: number[] = [];

          (raw.courses ?? []).forEach((course: PlanCourse) => {
            allCourseIds.push(course.courseId);
            if (course.isLocked) {
              lockedCourseIds.add(course.courseId);
            }
            course.sections.forEach((section: PlanSection) => {
              if (section.isHidden) {
                hiddenSectionIds.add(section.sectionId);
              }
            });
          });

          const newFilters: ScheduleFilters = {
            ...filters,
            startTime: raw.startTime,
            endTime: raw.endTime,
            specificDaysFree: raw.freeDays?.map(Number),
            includeHonors: raw.includeHonorsSections,
            includesRemote: raw.includeRemoteSections,
            minSeatsLeft: raw.hideFilledSections ? 1 : undefined,
            numCourses: raw.numCourses,
            lockedCourseIds,
            hiddenSectionIds,
          };

          if (raw.campus) {
            const campusName = campusIdToName.get(raw.campus);
            if (campusName) newFilters.desiredCampus = campusName;
          }

          if (raw.nupaths && raw.nupaths.length > 0) {
            newFilters.nupaths = raw.nupaths
                .map((id: number) => nupathIdToShort.get(id))
                .filter(
                    (short: string | undefined): short is string =>
                        short !== undefined,
                );
          }

          setFilters(newFilters);
          justLoadedFiltersRef.current = true;
          skipNextRegenerateRef.current = true;

          if (allCourseIds.length > 0) {
            const courseToSectionsMap = new Map<number, SectionWithCourse[]>();
            await Promise.all(
                allCourseIds.map(async (courseId) => {
                  try {
                    const sectionsResponse = await fetch(
                        `/api/scheduler/sections/${courseId}`,
                    );
                    if (!sectionsResponse.ok) {
                      throw new Error(
                          `Failed to fetch sections: ${sectionsResponse.status}`,
                      );
                    }
                    const sections = await sectionsResponse.json();
                    courseToSectionsMap.set(courseId, sections);
                  } catch (error) {
                    console.error(
                        `Failed to fetch sections for course ${courseId}:`,
                        error,
                    );
                  }
                }),
            );

            const lockedCourseIdsArray = Array.from(lockedCourseIds);
            const optionalCourseIdsArray = allCourseIds.filter(
                (id) => !lockedCourseIdsArray.includes(id),
            );

            const params = new URLSearchParams();
            if (optionalCourseIdsArray.length > 0) {
              params.append(
                  "optionalCourseIds",
                  optionalCourseIdsArray.join(","),
              );
            }
            applyFiltersToParams(params, newFilters);

            const schedulesResponse = await fetch(
                `/api/scheduler/generate-schedules?${params.toString()}`,
            );

            if (schedulesResponse.ok) {
              const generatedSchedules = await schedulesResponse.json();
              setSchedules(generatedSchedules);
              setCourseToSections(courseToSectionsMap);
            } else {
              console.error(
                  "Failed to generate schedules:",
                  schedulesResponse.status,
              );
            }
          }
        } catch (error) {
          console.error("Error loading guest plan:", error);
        } finally {
          setIsLoadingSchedules(false);
          setHasLoadedOnce(true);
        }
        return;
      }

      // SIGNED-IN PATH: unchanged from the original implementation.
      if (!planIdFromUrl) {
        return;
      }

      if (planSyncRef.current) {
        return;
      }

      planSyncRef.current = true;
      setIsLoadingSchedules(true);

      try {
        const planIdNum = parseInt(planIdFromUrl);
        const response = await fetch(`/api/scheduler/saved-plans/${planIdNum}`);

        if (!response.ok) {
          console.error("Failed to load plan:", response.status);
          return;
        }

        const planData = (await response.json()) as PlanData;
        setPlanId(planIdNum);
        setPlanName(planData.name);

        const lockedCourseIds: Set<number> = new Set();
        const hiddenSectionIds: Set<number> = new Set();
        const allCourseIds: number[] = [];

        if (planData.courses && Array.isArray(planData.courses)) {
          planData.courses.forEach((course: PlanCourse) => {
            allCourseIds.push(course.courseId);
            if (course.isLocked) {
              lockedCourseIds.add(course.courseId);
            }
            if (course.sections && Array.isArray(course.sections)) {
              course.sections.forEach((section: PlanSection) => {
                if (section.isHidden) {
                  hiddenSectionIds.add(section.sectionId);
                }
              });
            }
          });
        }

        const newFilters: ScheduleFilters = {
          ...filters,
          startTime: planData.startTime,
          endTime: planData.endTime,
          specificDaysFree: planData.freeDays?.map(Number),
          includeHonors: planData.includeHonorsSections,
          includesRemote: planData.includeRemoteSections,
          minSeatsLeft: planData.hideFilledSections ? 1 : undefined,
          numCourses: planData.numCourses,
          lockedCourseIds: lockedCourseIds,
          hiddenSectionIds: hiddenSectionIds,
        };

        if (planData.campus) {
          const campusName = campusIdToName.get(planData.campus);
          if (campusName) {
            newFilters.desiredCampus = campusName;
          }
        }

        if (planData.nupaths && planData.nupaths.length > 0) {
          newFilters.nupaths = planData.nupaths
              .map((id: number) => nupathIdToShort.get(id))
              .filter(
                  (short: string | undefined): short is string =>
                      short !== undefined,
              );
        }

        setFilters(newFilters);
        justLoadedFiltersRef.current = true;
        skipNextRegenerateRef.current = true;

        if (allCourseIds.length > 0) {
          try {
            const courseToSectionsMap = new Map<number, SectionWithCourse[]>();

            await Promise.all(
                allCourseIds.map(async (courseId) => {
                  try {
                    const sectionsResponse = await fetch(
                        `/api/scheduler/sections/${courseId}`,
                    );
                    if (!sectionsResponse.ok) {
                      throw new Error(
                          `Failed to fetch sections: ${sectionsResponse.status}`,
                      );
                    }
                    const sections = await sectionsResponse.json();
                    courseToSectionsMap.set(courseId, sections);
                  } catch (error) {
                    console.error(
                        `Failed to fetch sections for course ${courseId}:`,
                        error,
                    );
                  }
                }),
            );

            const lockedCourseIdsArray = Array.from(lockedCourseIds);
            const optionalCourseIdsArray = allCourseIds.filter(
                (id) => !lockedCourseIdsArray.includes(id),
            );

            const params = new URLSearchParams();
            if (optionalCourseIdsArray.length > 0) {
              params.append(
                  "optionalCourseIds",
                  optionalCourseIdsArray.join(","),
              );
            }
            applyFiltersToParams(params, newFilters);

            const schedulesResponse = await fetch(
                `/api/scheduler/generate-schedules?${params.toString()}`,
            );

            if (!schedulesResponse.ok) {
              throw new Error(
                  `Failed to generate schedules: ${schedulesResponse.status}`,
              );
            }

            const generatedSchedules = await schedulesResponse.json();

            setSchedules(generatedSchedules);
            setCourseToSections(courseToSectionsMap);

            const generatedScheduleKeys = new Set(
                generatedSchedules.map((schedule: SectionWithCourse[]) =>
                    getScheduleKey(schedule),
                ),
            );

            const favMap = new Map<string, number>();
            for (const favSchedule of planData.favoritedSchedules || []) {
              if (favSchedule.sections && Array.isArray(favSchedule.sections)) {
                const favScheduleKey = favSchedule.sections
                    .map((section: { sectionId: number }) => section.sectionId)
                    .sort((a: number, b: number) => a - b)
                    .join("|");
                if (!generatedScheduleKeys.has(favScheduleKey)) {
                  try {
                    await fetch(
                        `/api/scheduler/favorited-schedules/${favSchedule.id}`,
                        { method: "DELETE" },
                    );
                  } catch (error) {
                    console.error(
                        `Failed to unfavorite schedule ${favSchedule.id}:`,
                        error,
                    );
                  }
                } else {
                  favMap.set(favScheduleKey, favSchedule.id);
                }
              }
            }
            setFavoritedSchedules(favMap);
          } catch (error) {
            console.error("Error loading sections and schedules:", error);
          }
        }
      } catch (error) {
        console.error("Error loading plan:", error);
      } finally {
        setIsLoadingSchedules(false);
        setHasLoadedOnce(true);
      }
    };

    loadPlan();
  }, [planIdFromUrl, planRefreshTrigger, signedIn]);

  // Update plan when filters change
  useEffect(() => {
    if (signedIn && !planId) {
      return;
    }

    if (justLoadedFiltersRef.current) {
      justLoadedFiltersRef.current = false;
      return;
    }

    const timer = setTimeout(async () => {
      if (!signedIn) {
        let current: Partial<StoredGuestPlan> = {};
        try {
          const item = window.localStorage.getItem(SCHEDULER_GUEST_PLAN_KEY);
          current = item ? (JSON.parse(item) as StoredGuestPlan) : {};
        } catch {
          current = {};
        }

        const { migratedPlanId: _migratedPlanId, ...currentWithoutTag } = current;

        const courses: PlanCourse[] = Array.from(
            courseToSections.entries(),
        ).map(([courseId, sections]) => ({
          courseId,
          isLocked: filters.lockedCourseIds?.has(courseId) ?? false,
          sections: sections.map((section) => ({
            sectionId: section.id,
            isHidden: filters.hiddenSectionIds?.has(section.id) ?? false,
          })),
        }));

        const campusId = filters.desiredCampus
            ? (campusNameToId.get(filters.desiredCampus) ?? undefined)
            : undefined;

        const nupathIds = filters.nupaths
            ? filters.nupaths
                .map((short) => nupathShortToId.get(short))
                .filter((id): id is number => id !== undefined)
            : undefined;

        setGuestPlan({
          ...currentWithoutTag,
          name: planName,
          startTime: filters.startTime,
          endTime: filters.endTime,
          freeDays: filters.specificDaysFree?.map(String),
          includeHonorsSections: filters.includeHonors ?? false,
          includeRemoteSections: filters.includesRemote ?? true,
          hideFilledSections: (filters.minSeatsLeft ?? 0) > 0,
          numCourses: filters.numCourses,
          campus: campusId,
          nupaths: nupathIds,
          courses,
        } as PlanData);
        return;
      }

      // SIGNED-IN PATH: unchanged from the original implementation.
      try {
        const setsEqual = (a: Set<number>, b: Set<number>) =>
            a.size === b.size && [...a].every((id) => b.has(id));

        const currentLocked = filters.lockedCourseIds ?? new Set();
        const currentHidden = filters.hiddenSectionIds ?? new Set();
        const prevLocked = prevLockedHiddenRef.current?.locked ?? new Set();
        const prevHidden = prevLockedHiddenRef.current?.hidden ?? new Set();

        const lockedChanged = !setsEqual(currentLocked, prevLocked);
        const hiddenChanged = !setsEqual(currentHidden, prevHidden);

        const updateData: PlanUpdateData = {
          startTime: filters.startTime ?? null,
          endTime: filters.endTime ?? null,
          freeDays: filters.specificDaysFree ?? [],
          includeHonorsSections: filters.includeHonors ?? false,
          includeRemoteSections: filters.includesRemote ?? true,
          hideFilledSections: (filters.minSeatsLeft ?? 0) > 0,
          nupaths: [],
          numCourses: filters.numCourses,
        };

        if (filters.desiredCampus) {
          let campusId: number | null = null;
          for (const [id, name] of campusIdToName.entries()) {
            if (name === filters.desiredCampus) {
              campusId = id;
              break;
            }
          }
          updateData.campus = campusId;
        } else {
          updateData.campus = null;
        }

        if (filters.nupaths && filters.nupaths.length > 0) {
          updateData.nupaths = filters.nupaths
              .map((short: string) => nupathShortToId.get(short))
              .filter((id): id is number => id !== undefined);
        } else {
          updateData.nupaths = [];
        }

        if (lockedChanged || hiddenChanged) {
          const courses = Array.from(courseToSections.entries()).map(
              ([courseId, sections]) => ({
                courseId,
                isLocked: filters.lockedCourseIds?.has(courseId) ?? false,
                sections: sections.map((section) => ({
                  sectionId: section.id,
                  isHidden: filters.hiddenSectionIds?.has(section.id) ?? false,
                })),
              }),
          );
          updateData.courses = courses;

          prevLockedHiddenRef.current = {
            locked: new Set(currentLocked),
            hidden: new Set(currentHidden),
          };
        }

        const response = await fetch(`/api/scheduler/saved-plans/${planId}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(updateData),
        });

        if (!response.ok) {
          console.error(
              "Failed to update plan:",
              response.status,
              response.statusText,
          );
        }
      } catch (error) {
        console.error("Error updating plan:", error);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [
    filters,
    courseToSections,
    signedIn,
    planId,
    planName,
    campusNameToId,
    nupathShortToId,
  ]);

  const regenerateSchedules = useCallback(
      async (lockedCourseIds: Set<number>) => {
        if (courseToSections.size === 0) return;

        setIsLoadingSchedules(true);
        try {
          const allCourseIds = Array.from(courseToSections.keys());
          const lockedCourseIdsArray = Array.from(lockedCourseIds);
          const optionalCourseIdsArray = allCourseIds.filter(
              (id) => !lockedCourseIdsArray.includes(id),
          );

          const params = new URLSearchParams();
          if (optionalCourseIdsArray.length > 0) {
            params.append("optionalCourseIds", optionalCourseIdsArray.join(","));
          }
          applyFiltersToParams(params, { ...filters, lockedCourseIds });

          const response = await fetch(
              `/api/scheduler/generate-schedules?${params.toString()}`,
          );

          if (!response.ok) {
            console.error("Failed to regenerate schedules:", response.status);
            return;
          }

          const newSchedules = await response.json();
          setSchedules(newSchedules);
        } catch (error) {
          console.error("Error regenerating schedules:", error);
        } finally {
          setIsLoadingSchedules(false);
        }
      },
      [courseToSections, filters],
  );

  const onSchedulesGenerated = useCallback(() => {
    setPlanRefreshTrigger((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (courseToSections.size === 0) return;

    if (skipNextRegenerateRef.current) {
      skipNextRegenerateRef.current = false;
      return;
    }

    const timer = setTimeout(() => {
      regenerateSchedules(filters.lockedCourseIds ?? new Set());
    }, 300);

    return () => clearTimeout(timer);
  }, [filters, courseToSections, regenerateSchedules]);

  const handleLockedCourseIdsChange = useCallback((ids: Set<number>) => {
    setFilters((prev) => ({
      ...prev,
      lockedCourseIds: ids.size > 0 ? ids : undefined,
    }));
  }, []);

  const colorMap = useMemo(() => getCourseColorMap(schedules), [schedules]);

  const currentScheduleKey =
      selectedScheduleKey ??
      (schedules.length > 0 ? getScheduleKey(schedules[0]) : null);

  const handleToggleFavorite = (key: string) => {
    const isFavorited = favoritedSchedules.has(key);

    if (favoriteDebounceRef.current) {
      clearTimeout(favoriteDebounceRef.current);
    }

    if (!isFavorited) {
      setFavoritedSchedules((prev) => {
        const next = new Map(prev);
        next.set(key, 0);
        return next;
      });
    }

    favoriteDebounceRef.current = setTimeout(() => {
      if (isFavorited) {
        const favoritedId = favoritedSchedules.get(key);
        if (favoritedId) {
          setFavoritedSchedules((prev) => {
            const next = new Map(prev);
            next.delete(key);
            return next;
          });

          fetch(`/api/scheduler/favorited-schedules/${favoritedId}`, {
            method: "DELETE",
          }).catch((error) => {
            console.error("Error unfavoriting schedule:", error);
            setFavoritedSchedules((current) => {
              const updated = new Map(current);
              updated.set(key, favoritedId);
              return updated;
            });
          });
        }
      } else {
        const schedule =
            schedules.find((s) => getScheduleKey(s) === key) ??
            schedules.find((s) => getScheduleKey(s) === key);

        if (!schedule) {
          console.error("Could not find schedule to favorite");
          setFavoritedSchedules((current) => {
            const updated = new Map(current);
            updated.delete(key);
            return updated;
          });
          return;
        }

        const sectionIds = (schedule as SectionWithCourse[]).map(
            (section: SectionWithCourse) => section.id,
        );

        fetch("/api/scheduler/favorited-schedules", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            planId,
            name: "My Favorited Schedule",
            sectionIds,
          }),
        })
            .then((response) => {
              if (!response.ok) {
                return response.json().then((error) => {
                  throw new Error(JSON.stringify(error));
                });
              }
              return response.json();
            })
            .then((data) => {
              setFavoritedSchedules((current) => {
                const updated = new Map(current);
                updated.set(key, data.id);
                return updated;
              });
            })
            .catch((error) => {
              console.error("Error favoriting schedule:", error);
              setFavoritedSchedules((current) => {
                const updated = new Map(current);
                updated.delete(key);
                return updated;
              });
            });
      }
    }, 300);
  };

  const isFavorited = currentScheduleKey
      ? favoritedSchedules.has(currentScheduleKey)
      : false;

  useEffect(() => {
    return () => {
      if (favoriteDebounceRef.current) {
        clearTimeout(favoriteDebounceRef.current);
      }
    };
  }, []);

  return (
      <div className="flex h-[calc(100vh-72px)] w-full overflow-hidden">
        <div className="w-fit shrink-0 overflow-hidden">
          <FilterPanel
              filters={filters}
              onFiltersChange={setFilters}
              nupathOptions={nupathOptions}
              courseToSections={courseToSections}
              hiddenSectionIds={filters.hiddenSectionIds ?? new Set()}
              onToggleHiddenSection={toggleHiddenSection}
              terms={terms}
              lockedCourseIds={filters.lockedCourseIds ?? new Set()}
              onLockedCourseIdsChange={handleLockedCourseIdsChange}
              planId={planIdFromUrl ? parseInt(planIdFromUrl) : undefined}
              onSchedulesGenerated={onSchedulesGenerated}
              isGuest={!signedIn}
          />
        </div>
        <div className="flex min-w-0 flex-1 overflow-hidden pl-6">
          <div className="min-w-0 flex-1">
            <p className="text-neu4 mb-1 text-sm font-bold uppercase">
              {planName}
            </p>
            <SchedulerView
                schedules={schedules}
                allSchedules={schedules}
                selectedScheduleKey={currentScheduleKey}
                colorMap={colorMap}
                isFavorited={isFavorited}
                isLoading={
                    isLoadingSchedules || (!!planIdFromUrl && !hasLoadedOnce)
                }
                sidebarTab={sidebarTab}
                onToggleFavorite={() => {
                  if (currentScheduleKey) {
                    handleToggleFavorite(currentScheduleKey);
                  }
                }}
                isGuest={!signedIn}
            />
          </div>
          <ScheduleSidebar
              allSchedules={schedules}
              filteredSchedules={schedules}
              favoritedKeys={favoritedSchedules}
              selectedScheduleKey={currentScheduleKey}
              colorMap={colorMap}
              isLoading={isLoadingSchedules || (!!planIdFromUrl && !hasLoadedOnce)}
              activeTab={sidebarTab}
              onTabChange={setSidebarTab}
              onSelectSchedule={setSelectedScheduleKey}
              onToggleFavorite={handleToggleFavorite}
              isGuest={!signedIn}
          />
        </div>
      </div>
  );
}