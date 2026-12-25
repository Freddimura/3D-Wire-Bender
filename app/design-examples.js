/* Starter parts shared by Design and the planner tests. */
(() => {
  'use strict';

  const EXAMPLES = [
    {
      n: 'L bracket',
      p: [
        [0, 0, 0],
        [60, 0, 0],
        [60, 40, 0],
      ],
      t: 'One bend: anything over the minimum straight clears.',
    },
    {
      n: 'U clip',
      p: [
        [0, 0, 0],
        [50, 0, 0],
        [50, 45, 0],
        [0, 45, 0],
      ],
      t: 'Two bends in one plane. The middle straight is 45 mm, well over the pin rule (rule 1).',
    },
    {
      n: 'Z bracket',
      p: [
        [0, 0, 0],
        [40, 0, 0],
        [40, 45, 0],
        [80, 45, 0],
      ],
      t: 'Two bends the opposite way round. Same pin rule as the U clip.',
    },
    {
      n: 'Open hook',
      p: [
        [0, 0, 0],
        [90, 0, 0],
        [90, 35, 0],
        [65, 35, 0],
      ],
      t: 'The tip points back towards the head but is short (25 mm) and 35 mm out, so it passes beside the nose (rule 3).',
    },
    {
      n: 'Stirrup',
      p: [
        [0, 0, 0],
        [30, 0, 0],
        [30, 0, 60],
        [90, 0, 60],
        [90, 0, 0],
        [120, 0, 0],
      ],
      t: 'Legs bent up out of the drawing plane: nothing hangs below the wire while the head turns (rule 2).',
    },
    {
      n: 'Handle',
      p: [
        [0, 0, 0],
        [25, 0, 0],
        [25, 0, 40],
        [105, 0, 40],
        [105, 0, 0],
        [130, 0, 0],
      ],
      t: 'A lower, wider stirrup with short feet. Same reason it clears.',
    },
    {
      n: 'Shelf support',
      p: [
        [0, 0, 0],
        [60, 0, 0],
        [60, 0, 50],
        [20, 0, 50],
      ],
      t: 'A hook folded back over the first leg, 50 mm up: it stays clear of the nose.',
    },
    {
      n: 'Crank',
      p: [
        [0, 0, 0],
        [100, 0, 0],
        [100, 0, 35],
        [150, 0, 35],
      ],
      t: 'Two 90° bends with a 35 mm offset: the long legs stay in front of and behind the bend zone.',
    },
    {
      n: '3D corner',
      p: [
        [0, 0, 0],
        [50, 0, 0],
        [50, 40, 0],
        [50, 40, 40],
      ],
      t: 'Three straights in three directions; the head turns 90° between the bends.',
    },
    {
      n: 'Cable hook',
      p: [
        [0, 0, 0],
        [40, 0, 0],
        [40, 0, 40],
        [40, 30, 40],
        [20, 30, 40],
      ],
      t: 'A 3D hook: up, sideways, then back. Each leg points away from the bend head when the next bend is made.',
    },
    {
      n: 'Wire guide',
      p: [
        [0, 0, 0],
        [50, 0, 0],
        [85, 35, 0],
        [85, 35, -45],
        [130, 35, -45],
      ],
      t: 'A 45° jog, then a drop and a run: bent from the first point, the dropped leg is made after the jog.',
    },
    {
      n: 'Long frame with gap',
      p: [
        [0, 0, 0],
        [60, 0, 0],
        [60, 120, 0],
        [0, 120, 0],
        [0, 30, 0],
      ],
      t: 'A frame clears when the side beside the wire at the end is long (120 mm) and the gap is at the end (rule 4). Close: about 0.3 mm with Ø2 wire.',
    },
  ];

  if (typeof module !== 'undefined' && module.exports) module.exports = EXAMPLES;
  else window.WBExamples = EXAMPLES;
})();
