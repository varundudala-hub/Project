/**
 * True for phones and tablets only. A narrow desktop window or a laptop with a
 * touchscreen is not treated as mobile.
 */
export function isMobileDevice(): boolean {
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) return true;
  // iPadOS reports itself as a Mac, but no Mac has a touchscreen.
  if (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) return true;
  return (
    window.matchMedia('(pointer: coarse)').matches &&
    !window.matchMedia('(any-pointer: fine)').matches
  );
}
