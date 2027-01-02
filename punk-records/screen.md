# Screen quirks

- `window.scrollTo` returns a promise in recent versions of Chrome, although its type says `void`.
  Returned by an effect, as in `useEffect(() => window.scrollTo(0, 0))`, it takes the whole screen down.
  Use a block.
- To drag something, call `setPointerCapture` on `pointerdown`. On the first `pointermove` it is too
  late: a fast movement is already outside, the `pointerup` never arrives, and the thing follows the
  pointer later without any button pressed. happy-dom does not show this, only a real mouse does.
