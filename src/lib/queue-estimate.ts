export function estimateWaitMinutes(
  peopleWaiting: number,
  averageServiceMinutes: number,
  activeCounters: number,
): number | null {
  if (
    !Number.isFinite(peopleWaiting) ||
    !Number.isFinite(averageServiceMinutes) ||
    !Number.isFinite(activeCounters) ||
    peopleWaiting < 0 ||
    averageServiceMinutes < 0 ||
    activeCounters <= 0
  ) {
    return null;
  }

  return Number(((peopleWaiting * averageServiceMinutes) / activeCounters).toFixed(2));
}

export function isValidServiceMinutes(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 120;
}