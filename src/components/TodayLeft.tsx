import { useEffect } from 'react';
import { useRepertoires } from '../hooks';
import { leftOf } from '../lib/dayParts';
import { setTodayLeft } from '../services/todayLeft';
import { useToday, type TodayStep } from './TodayCard';

/** Hands what's left of Today to the orange numbers (services/todayLeft). */
export function useShareTodayLeft(steps: TodayStep[] | undefined) {
  useEffect(() => {
    if (steps) setTodayLeft(leftOf(steps));
  }, [steps]);
}

const NO_STEPS: TodayStep[] = [];

/** On every page but Home (whose card has the steps already): keeps them worked out for the orange numbers. Shows nothing. */
export function TodayLeft() {
  const steps = useToday({ boards: false });
  const chapters = useRepertoires();
  // Someone new, with no chapters and no games: Home has no Today yet, so nothing's left of it.
  const none = chapters?.length === 0 && steps?.some((s) => s.id === 'games' && s.idle);
  useShareTodayLeft(none ? NO_STEPS : steps);
  return null;
}
