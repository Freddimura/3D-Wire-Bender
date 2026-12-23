/* Wire Bender: how sharp the 3D views draw (no DOM; also runs in Node for the tests). Design's and Program's
   views share it. The sharpness drops only when the frame rate is low: when most frames come slower than ~25 a
   second while a view moves, the moving frames are drawn at 1× pixels (then 0.75×). When the frame rate recovers
   (nearly every frame on time for a few seconds of movement) it climbs back a step at a time, and a view that holds
   still is always drawn at full sharpness. A step up that makes the frames slow again waits twice as long before
   the next try, so a view on the edge does not flicker between sharp and soft.
   Without a graphics card one frame can take seconds. Such frames, drawn without a break, leave the page no time to
   show anything else, so after each one the view rests as long as the frame took (restAfter). */
(function (root) {
  'use strict';
  const MAX_RATIO = 2,
    LOWEST_RATIO = 0.75,
    SLOW_GAP_MS = 40,
    PAUSE_GAP_MS = 500,
    WINDOW_FRAMES = 30,
    SLOW_FRAMES = 18,
    FAST_FRAMES = 3,
    GOOD_WINDOWS = 3,
    MAX_GOOD_WINDOWS = 48,
    STILL_MS = 250,
    HEAVY_MS = 250,
    HEAVY_FRAMES = 2,
    MAX_REST_MS = 3000;

  /**
   * @typedef {{full: number, motion: number, frames: number, slow: number, last: number | null,
   *   goodWindows: number, goodNeeded: number, justRaised: boolean, heavy: number}} Sharpness
   */

  /**
   * The sharpness record of one view.
   * @param {number} deviceRatio the screen's devicePixelRatio
   * @returns {Sharpness}
   */
  function create(deviceRatio) {
    const full = Math.min(deviceRatio > 0 ? deviceRatio : 1, MAX_RATIO);
    return {
      full,
      motion: full,
      frames: 0,
      slow: 0,
      last: null,
      goodWindows: 0,
      goodNeeded: GOOD_WINDOWS,
      justRaised: false,
      heavy: 0,
    };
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
   * one at the motion ratio, which is lowered when most of the last 30 moving frames came late and raised again
   * when nearly all of them come on time for a few windows in a row.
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
    if (isHeavy(sharp) || (gap > SLOW_GAP_MS && gap < PAUSE_GAP_MS)) sharp.slow++;
    if (sharp.frames >= WINDOW_FRAMES) {
      judgeWindow(sharp);
      sharp.frames = 0;
      sharp.slow = 0;
    }
    return sharp.motion;
  }

  /* one long frame can be a hitch (a shader compiled, a hidden window came back); two in a row are the machine */
  function isHeavy(sharp) {
    return sharp.heavy >= HEAVY_FRAMES;
  }

  /**
   * How long the view draws nothing after a frame, so the rest of the page gets its turn: nothing on a machine that
   * keeps up, and as long as the frame took once frames take over a quarter of a second. Moving frames then go
   * straight to the lowest sharpness, because a window of 30 such frames would take a minute.
   * @param {Sharpness} sharp
   * @param {number} tookMs from drawing the frame until the page was ready for the next one
   * @returns {number} ms
   */
  function restAfter(sharp, tookMs) {
    sharp.heavy = tookMs > HEAVY_MS ? sharp.heavy + 1 : 0;
    if (!isHeavy(sharp)) return 0;
    sharp.motion = LOWEST_RATIO;
    return Math.min(tookMs, MAX_REST_MS);
  }

  /* one window of moving frames: a low frame rate lowers the motion ratio a step, a good one for a few windows in a
     row raises it a step */
  function judgeWindow(sharp) {
    const wasRaised = sharp.justRaised;
    sharp.justRaised = false;
    if (sharp.slow > SLOW_FRAMES) {
      sharp.goodWindows = 0;
      if (wasRaised) sharp.goodNeeded = Math.min(sharp.goodNeeded * 2, MAX_GOOD_WINDOWS);
      if (sharp.motion > LOWEST_RATIO) sharp.motion = sharp.motion > 1 ? 1 : LOWEST_RATIO;
      return;
    }
    if (sharp.slow > FAST_FRAMES || sharp.motion >= sharp.full) {
      sharp.goodWindows = 0;
      return;
    }
    if (++sharp.goodWindows < sharp.goodNeeded) return;
    sharp.goodWindows = 0;
    sharp.motion = sharp.motion < 1 ? Math.min(1, sharp.full) : sharp.full;
    sharp.justRaised = true;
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

  const API = { STILL_MS, create, frameRatio, restAfter, recentlyDrawn, needsSharpFrame };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBViewSharpness = API;
})(typeof window !== 'undefined' ? window : globalThis);
