import { useCallback, useState } from "react";

const EMPTY_SET: ReadonlySet<string> = new Set();

/**
 * In-memory elimination marks for practice MCQ options (persists across question flips,
 * clears when leaving the practice page, never uploaded to backend).
 */
export function useEliminations() {
  const [map, setMap] = useState<Map<number, Set<string>>>(() => new Map());

  const isEliminated = useCallback(
    (questionId: number, optionKey: string): boolean => {
      return map.get(questionId)?.has(optionKey) ?? false;
    },
    [map],
  );

  const getEliminatedSet = useCallback(
    (questionId: number): ReadonlySet<string> => {
      return map.get(questionId) ?? EMPTY_SET;
    },
    [map],
  );

  const toggleElimination = useCallback((questionId: number, optionKey: string) => {
    setMap((prev) => {
      const next = new Map(prev);
      const current = new Set(next.get(questionId) ?? []);
      if (current.has(optionKey)) {
        current.delete(optionKey);
      } else {
        current.add(optionKey);
      }
      if (current.size === 0) {
        next.delete(questionId);
      } else {
        next.set(questionId, current);
      }
      return next;
    });
  }, []);

  const clearQuestion = useCallback((questionId: number) => {
    setMap((prev) => {
      if (!prev.has(questionId)) return prev;
      const next = new Map(prev);
      next.delete(questionId);
      return next;
    });
  }, []);

  return { isEliminated, getEliminatedSet, toggleElimination, clearQuestion };
}
