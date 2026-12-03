// Gives each asynchronous request an identity so that only the latest one may
// apply its result. Starting a new request or calling invalidate() makes every
// earlier request stale; stale successes and failures must be discarded.
export function createLatestGate() {
  let current = 0;
  return {
    begin() {
      current += 1;
      return current;
    },
    invalidate() {
      current += 1;
    },
    isCurrent(id) {
      return id === current;
    },
  };
}
