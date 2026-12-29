import { useCallback, useRef, useState } from "react";

/**
 * A reducer whose newest state can be read straight after an event, by code that is waiting on
 * the network and cannot wait for the next render. `now()` is always up to date.
 */
export function useMachine<S, E>(reducer: (state: S, event: E) => S, start: () => S) {
  const [state, setState] = useState(start);
  const newest = useRef(state);
  const send = useCallback(
    (event: E): S => {
      newest.current = reducer(newest.current, event);
      setState(newest.current);
      return newest.current;
    },
    [reducer],
  );
  const now = useCallback(() => newest.current, []);
  return { state, send, now };
}
