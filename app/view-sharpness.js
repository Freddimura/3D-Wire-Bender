/* Wire Bender: how sharp the 3D views draw (no DOM; also runs in Node for the tests). Design's and Program's
   views share it. When frames come slower than ~25 a second while a view moves, the moving frames are drawn at
   1× pixels (then 0.75×); a view that holds still is always drawn at full sharpness again. */
(function (root) {
  'use strict';
  const MAX_RATIO = 2,
    LOWEST_RATIO = 0.75,
    SLOW_GAP_MS = 40,
    PAUSE_GAP_MS = 500,
    WINDOW_FRAMES = 30,
    SLOW_FRAMES = 18,
    STILL_MS = 250;

  /**
   * @typedef {{full: number, motion: number, frames: number, slow: number, last: number | null}} Sharpness
   */

  /**
   * The sharpness record of one view.
   * @param {number} deviceRatio the screen's devicePixelRatio
   * @returns {Sharpness}
   */
  function create(deviceRatio) {
    const full = Math.min(deviceRatio > 0 ? deviceRatio : 1, MAX_RATIO);
    return { full, motion: full, frames: 0, slow: 0, last: null };
  }

  /**
   * Whether the view drew a frame within the last STILL_MS, so the next one continues a movement.
   * @param {Sharpness} sharp
   * @param {number} now
   * @returns {boolean}
   */
  function recentlyDrawn(sharp, now) {
    return sharp.last !== null && now - sharp.last < STILL_MS;
  }

  /**
   * The pixel ratio to draw a frame at, and the frame counted. A still frame is drawn at full sharpness; a moving
   * one at the motion ratio, which is lowered when most of the last 30 moving frames came late.
   * @param {Sharpness} sharp
   * @param {number} now time of this frame (ms)
   * @param {boolean} moving whether the view moves (playback, a gesture, an animation)
   * @returns {number}
   */
  function frameRatio(sharp, now, moving) {
    const gap = sharp.last === null ? Infinity : now - sharp.last;
    sharp.last = now;
    if (!moving) {
      sharp.frames = 0;
      sharp.slow = 0;
      return sharp.full;
    }
    sharp.frames++;
    if (gap > SLOW_GAP_MS && gap < PAUSE_GAP_MS) sharp.slow++;
    if (sharp.frames >= WINDOW_FRAMES) {
      if (sharp.slow > SLOW_FRAMES && sharp.motion > LOWEST_RATIO)
        sharp.motion = sharp.motion > 1 ? 1 : LOWEST_RATIO;
      sharp.frames = 0;
      sharp.slow = 0;
    }
    return sharp.motion;
  }

  /**
   * Whether a view last drawn at `drawnRatio` has held still long enough to be drawn again at full sharpness.
   * @param {Sharpness} sharp
   * @param {number} now
   * @param {number} drawnRatio the ratio the view shows now
   * @returns {boolean}
   */
  function needsSharpFrame(sharp, now, drawnRatio) {
    return drawnRatio < sharp.full && sharp.last !== null && !recentlyDrawn(sharp, now);
  }

  const API = { STILL_MS, create, frameRatio, recentlyDrawn, needsSharpFrame };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBViewSharpness = API;
})(typeof window !== 'undefined' ? window : globalThis);
