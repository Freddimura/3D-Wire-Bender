# Wire bender feed monitor: firmware for a Raspberry Pi Pico (RP2040) running MicroPython.
#
# It counts the measuring-wheel encoder (LPD3806-600BM, 2400 counts/rev in x4 decoding) in a PIO
# state machine, so no pulse is lost however busy the USB link is, and it reports the operator
# buttons, the driver alarm outputs and the optional lid switch to the Wire Bender app.
#
# Install: put MicroPython on the Pico, then copy this file to it as main.py (Thonny or mpremote).
# It starts by itself on power-up.
#
# Ctrl-C (byte 0x03) on the USB port is ignored while the monitor runs, so a stray byte cannot stop
# it and leave the driver alarms, the lid and the buttons unwatched. To stop it for an update with
# Thonny or mpremote, hold the feed hold button while you plug the Pico in: Ctrl-C then works as usual.
#
# A watchdog restarts the Pico when the monitor stops running (a hang or an error in this script), so it
# doesn't stay silent until somebody unplugs it. The restart drops the USB port: the app sees the monitor
# disconnect and holds the run. It is off in the service mode above.
#
# Serial protocol (USB, any baud; text lines end with \n)
#   Pico -> app
#     E <counts>            encoder count, 50 times a second and on "?"
#     E <counts> <0|1>      the same with the wire sensor, only when WIRE_PIN is set (v2.7 machines)
#     FEEDMON <ver> ...     hello, at start-up and on "H"
#     B HOLD | B START      a button was pressed
#     A <mask>              driver alarm state changed: bit 0 X, 1 Y, 2 Z, 3 A (0 = all fine)
#     D <0|1>               lid switch changed: 1 = open (only when LID_PIN is set)
#     S <hold> <start> <alarm mask> <lid> <led mode>   full input state, on "I"
#   app -> Pico (single characters, no line end needed)
#     ?   send an E line now          Z   zero the count
#     I   send the S line             H   send the hello line
#     L0 .. L3   status LED: off, on, slow blink, fast blink
# The app reads E and FEEDMON lines today; the other lines are new and older app versions ignore them.

import sys
import time
import select
import rp2
from machine import Pin, WDT, freq

VERSION = "1.2"

# ---------------------------------------------------------------- settings (match the wiring page)
ENC_A = 2                  # encoder channel A (green). Channel B (white) must be on ENC_A + 1.
BTN_HOLD = 6               # feed hold button, to GND
BTN_START = 7              # cycle start button, to GND
ALM_PINS = (10, 11, 12, 13)  # ALM+ of the X, Y, Z, A drivers (ALM- to Pico GND)
ALM_ACTIVE_LOW = True      # True: a driver in alarm pulls its pin low. If "I" shows alarms on
                           # healthy drivers, set this to False.
LID_PIN = None             # 14 when a lid switch is fitted (closed to GND while the lid is shut)
LED_PIN = 16               # gate of the status LED MOSFET (None if not fitted)
WIRE_PIN = None            # v2.7 only: wire sensor on the Pico (high = wire present)
STREAM_HZ = 50             # E lines per second
DEBOUNCE_MS = 20
WATCHDOG_MS = 5000         # restart after this long without a pass of the main loop (the RP2040 allows
                           # 8388 at most). A pass takes about 1 ms, or some seconds at worst when
                           # the PC has the port open but doesn't read it: each write then waits.


# ---------------------------------------------------------------- encoder: PIO quadrature counter
# Based on the quadrature_encoder example in the Raspberry Pi pico-examples (BSD-3-Clause).
# The program jumps through a 16-entry table indexed by (old state << 2 | new state), so it has
# to sit at address 0 of the PIO. It is padded to the full 32 instructions, which leaves offset 0
# as the only place it fits. Y holds the count; it is pushed continuously (dropped when the FIFO
# is full), so the newest value is the one read after draining the FIFO.
@rp2.asm_pio(in_shiftdir=rp2.PIO.SHIFT_LEFT, out_shiftdir=rp2.PIO.SHIFT_RIGHT)
def quadrature():
    # old 00
    jmp("update")       # new 00
    jmp("decrement")    # new 01
    jmp("increment")    # new 10
    jmp("update")       # new 11
    # old 01
    jmp("increment")    # 00
    jmp("update")       # 01
    jmp("update")       # 10
    jmp("decrement")    # 11
    # old 10
    jmp("decrement")    # 00
    jmp("update")       # 01
    jmp("update")       # 10
    jmp("increment")    # 11
    # old 11
    jmp("update")       # 00
    jmp("increment")    # 01
    jmp("decrement")    # 10
    jmp("update")       # 11

    label("decrement")
    jmp(y_dec, "update")
    wrap_target()
    label("update")
    mov(isr, y)
    push(noblock)
    out(isr, 2)         # the previous pin state (kept in OSR) ...
    in_(pins, 2)        # ... followed by the new one: a 4-bit table index
    mov(osr, isr)
    mov(pc, isr)
    label("increment")  # no increment instruction: invert, decrement, invert
    mov(y, invert(y))
    jmp(y_dec, "inc_done")
    label("inc_done")
    mov(y, invert(y))
    wrap()
    nop()               # padding to 32 instructions (see above)
    nop()
    nop()
    nop()
    nop()
    nop()


class Encoder:
    def __init__(self, pin_a):
        Pin(pin_a, Pin.IN, Pin.PULL_UP)
        Pin(pin_a + 1, Pin.IN, Pin.PULL_UP)
        try:
            rp2.PIO(0).remove_program()   # free all 32 instruction slots of PIO 0
        except Exception:
            pass
        self.sm = rp2.StateMachine(0, quadrature, freq=freq(), in_base=Pin(pin_a))
        self.sm.exec("set(y, 0)")
        self.sm.active(1)
        self.offset = self.raw()

    def raw(self):
        n = self.sm.rx_fifo() + 1      # drain the stale values plus one fresh one
        v = 0
        while n:
            v = self.sm.get()
            n -= 1
        return v

    def count(self):
        d = (self.raw() - self.offset) & 0xFFFFFFFF
        return d - 0x100000000 if d & 0x80000000 else d

    def zero(self):
        self.offset = self.raw()


# ---------------------------------------------------------------- debounced inputs
class Input:
    def __init__(self, n, active_low=True):
        self.pin = Pin(n, Pin.IN, Pin.PULL_UP)
        self.active_low = active_low
        self.state = self.read()
        self.cand = self.state
        self.t = time.ticks_ms()

    def read(self):
        v = self.pin.value()
        return (v == 0) if self.active_low else (v == 1)

    def update(self, now):
        """True when the debounced state has just changed."""
        r = self.read()
        if r != self.cand:
            self.cand = r
            self.t = now
            return False
        if r != self.state and time.ticks_diff(now, self.t) >= DEBOUNCE_MS:
            self.state = r
            return True
        return False


# ---------------------------------------------------------------- the monitor
class Monitor:
    def __init__(self, write):
        self.write = write
        self.enc = Encoder(ENC_A)
        self.hold = Input(BTN_HOLD)
        self.start = Input(BTN_START)
        self.alarms = [Input(p, ALM_ACTIVE_LOW) for p in ALM_PINS]
        self.lid = Input(LID_PIN, active_low=False) if LID_PIN is not None else None  # high = open
        self.wire = Input(WIRE_PIN, active_low=False) if WIRE_PIN is not None else None
        self.led = Pin(LED_PIN, Pin.OUT, value=0) if LED_PIN is not None else None
        try:
            self.board_led = Pin("LED", Pin.OUT)
        except Exception:
            self.board_led = None
        self.led_mode = 2              # slow blink until the app takes over
        self.pending_l = False
        self.period = 1000 // STREAM_HZ
        self.next_e = time.ticks_ms()
        self.hello()

    # -- output
    def line(self, s):
        self.write(s + "\n")

    def hello(self):
        self.line("FEEDMON %s wire-bender pico enc=GP%d,GP%d" % (VERSION, ENC_A, ENC_A + 1))

    def send_e(self):
        if self.wire is not None:
            self.line("E %d %d" % (self.enc.count(), 1 if self.wire.state else 0))
        else:
            self.line("E %d" % self.enc.count())

    def alarm_mask(self):
        m = 0
        for i, a in enumerate(self.alarms):
            if a.state:
                m |= 1 << i
        return m

    def send_s(self):
        lid = (1 if self.lid.state else 0) if self.lid is not None else -1
        self.line("S %d %d %d %d %d" % (1 if self.hold.state else 0, 1 if self.start.state else 0,
                                        self.alarm_mask(), lid, self.led_mode))

    # -- input from the app
    def command(self, ch):
        if self.pending_l:
            self.pending_l = False
            if ch in "0123":
                self.led_mode = ord(ch) - 48
                return
        if ch == "?":
            self.send_e()
        elif ch == "Z":
            self.enc.zero()
        elif ch == "I":
            self.send_s()
        elif ch == "H":
            self.hello()
        elif ch == "L":
            self.pending_l = True
        # anything else (line ends, spaces, stray bytes) is ignored

    # -- one pass of the main loop
    def step(self, now):
        if self.hold.update(now) and self.hold.state:
            self.line("B HOLD")
        if self.start.update(now) and self.start.state:
            self.line("B START")
        changed = False
        for a in self.alarms:
            if a.update(now):
                changed = True
        if changed:
            self.line("A %d" % self.alarm_mask())
        if self.lid is not None and self.lid.update(now):
            self.line("D %d" % (1 if self.lid.state else 0))
        if self.wire is not None:
            self.wire.update(now)
        if time.ticks_diff(now, self.next_e) >= 0:
            self.send_e()
            self.next_e = time.ticks_add(self.next_e, self.period)
            if time.ticks_diff(now, self.next_e) > 0:      # fell behind: don't burst
                self.next_e = time.ticks_add(now, self.period)
        self.lights(now)

    def lights(self, now):
        mode = 3 if self.alarm_mask() else self.led_mode    # a driver alarm always blinks fast
        if mode == 0:
            on = False
        elif mode == 1:
            on = True
        elif mode == 2:
            on = (now // 500) % 2 == 0
        else:
            on = (now // 125) % 2 == 0
        if self.led is not None:
            self.led.value(1 if on else 0)
        if self.board_led is not None:                      # heartbeat: the firmware is running
            self.board_led.value(1 if (now // 1000) % 2 == 0 else 0)


def main():
    out = sys.stdout
    # Hold button held at power-up: service mode, Ctrl-C stays on so the script can be stopped
    service = Pin(BTN_HOLD, Pin.IN, Pin.PULL_UP).value() == 0
    if not service:
        try:
            import micropython
            micropython.kbd_intr(-1)            # a 0x03 byte is data now, not KeyboardInterrupt
        except (ImportError, AttributeError):
            pass
    mon = Monitor(out.write)
    poll = select.poll()
    poll.register(sys.stdin, select.POLLIN)
    # started last, and never in service mode: once started it can't be stopped, and it would restart
    # the Pico in the middle of an update
    watchdog = None if service else WDT(timeout=WATCHDOG_MS)
    while True:
        for _ in range(16):
            if not poll.poll(0):
                break
            ch = sys.stdin.read(1)
            if ch:
                mon.command(ch)
            else:
                break
        mon.step(time.ticks_ms())
        if watchdog is not None:
            watchdog.feed()
        time.sleep_ms(1)


if sys.implementation.name == "micropython":   # MicroPython runs main.py at start-up
    main()
