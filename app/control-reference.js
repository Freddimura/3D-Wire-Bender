/* GRBL error, alarm and settings descriptions for Control. */
window.WBControlReference = function (AXK) {
  'use strict';

  const ERR = {
    1: 'Expected a command letter',
    2: 'Bad number format',
    3: '$ command not recognised',
    4: 'Negative value where a positive one is expected',
    5: 'Homing is not enabled in settings',
    6: 'Step pulse must be longer than 3 µs',
    7: 'EEPROM read failed, defaults used',
    8: 'Command needs GRBL to be Idle',
    9: 'G-code is locked out during an alarm or jog',
    10: 'Soft limits need homing enabled',
    11: 'Line too long',
    12: 'Step rate too high',
    13: 'Safety door is open',
    14: 'Build info or startup line too long',
    15: 'Jog target exceeds machine travel',
    16: 'Invalid jog command',
    17: 'Laser mode needs PWM output',
    20: 'Unsupported G-code command',
    21: 'Two commands from the same modal group in one line',
    22: 'Feed rate not set',
    23: 'Command value must be an integer',
    24: 'Two commands in one line both need axis words',
    25: 'Repeated G-code word',
    26: 'Command needs axis words but none were given',
    27: 'Invalid line number',
    28: 'Required value word missing',
    29: 'G59.x work offsets not supported',
    30: 'G53 only works with G0 and G1',
    31: 'Axis words given with no command that uses them',
    32: 'G2/G3 arc needs an in-plane axis word',
    33: 'Motion target is invalid',
    34: 'Arc radius is invalid',
    35: 'G2/G3 arc needs an in-plane offset word',
    36: 'Unused value words in the line',
    37: 'G43.1 offset not on the tool-length axis',
    38: 'Tool number too large',
  };
  const ALM = {
    1: 'Hard limit triggered. Position is likely lost: re-home.',
    2: 'Soft limit: the move would exceed machine travel.',
    3: 'Reset while moving. Position is likely lost: re-home.',
    4: 'Probe was not in the expected state before probing.',
    5: 'Probe did not make contact.',
    6: 'Homing failed: reset during the homing cycle.',
    7: 'Homing failed: safety door opened.',
    8: 'Homing failed: could not pull off the limit switch.',
    9: 'Homing failed: limit switch not found.',
    10: 'Homing failed: second switch not found (dual axis).',
  };
  const SETD = {
    0: ['Step pulse time', 'µs'],
    1: ['Step idle delay (255 = always on)', 'ms'],
    2: ['Step pulse invert', 'mask'],
    3: ['Direction invert', 'mask'],
    4: ['Invert step enable', 'bool'],
    5: ['Invert limit pins', 'bool'],
    6: ['Invert probe pin', 'bool'],
    10: ['Status report options', 'mask'],
    11: ['Junction deviation', 'mm'],
    12: ['Arc tolerance', 'mm'],
    13: ['Report in inches', 'bool'],
    20: ['Soft limits', 'bool'],
    21: ['Hard limits', 'bool'],
    22: ['Homing cycle', 'bool'],
    23: ['Homing direction invert', 'mask'],
    24: ['Homing locate feed', 'mm/min'],
    25: ['Homing seek rate', 'mm/min'],
    26: ['Homing debounce', 'ms'],
    27: ['Homing pull-off', 'mm'],
    30: ['Max spindle speed', 'RPM'],
    31: ['Min spindle speed', 'RPM'],
    32: ['Laser mode', 'bool'],
    50: ['Homing order, step 1', 'mask'],
    51: ['Homing order, step 2', 'mask'],
    52: ['Homing order, step 3', 'mask'],
    53: ['Homing order, step 4', 'mask'],
    54: ['Homing order, step 5', 'mask'],
    55: ['Homing order, step 6', 'mask'],
  };
  AXK.forEach((k, i) => {
    SETD[100 + i] = [k + ' steps per unit', 'steps/unit'];
    SETD[110 + i] = [k + ' max rate', 'unit/min'];
    SETD[120 + i] = [k + ' acceleration', 'unit/s²'];
    SETD[130 + i] = [k + ' max travel', 'unit'];
    SETD[180 + i] = [k + ' backlash', 'unit'];
  });

  return { ERR, ALM, SETD };
};
