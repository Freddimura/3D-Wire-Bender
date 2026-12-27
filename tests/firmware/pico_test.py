"""The Pico feed monitor firmware (firmware/pico/main.py) under CPython, with stand-ins for MicroPython's
machine, rp2 and time.ticks_* so its driver alarm, lid and button reporting can be checked without a Pico.
Run by tests/firmware.test.js; also runs on its own: python3 -B tests/firmware/pico_test.py"""

import importlib.util
import io
import os
import sys
import time
import types
import unittest
from unittest import mock

sys.dont_write_bytecode = True
FIRMWARE = os.path.join(os.path.dirname(__file__), "..", "..", "firmware", "pico", "main.py")


class FakePin:
    """A GPIO pin. `levels` holds what each pin reads; a pin with a pull-up reads 1 until a test pulls it low."""

    IN, OUT, PULL_UP = 0, 1, 2
    levels = {}

    def __init__(self, n, mode=None, pull=None, value=None):
        self.n = n
        if value is not None:
            FakePin.levels[n] = value
        elif n not in FakePin.levels:
            FakePin.levels[n] = 1 if pull == FakePin.PULL_UP else 0

    def value(self, v=None):
        if v is None:
            return FakePin.levels[self.n]
        FakePin.levels[self.n] = v
        return None


class FakeStateMachine:
    def __init__(self, *args, **kwargs):
        self.y = 0

    def exec(self, _instr):
        pass

    def active(self, _on):
        pass

    def rx_fifo(self):
        return 0

    def get(self):
        return self.y


class FakePIO:
    SHIFT_LEFT, SHIFT_RIGHT = 0, 1

    def __init__(self, _n):
        pass

    def remove_program(self):
        pass


class FakeWDT:
    """The watchdog: keeps every one that was started, with its timeout and how often it was fed."""

    started = []

    def __init__(self, id=0, timeout=5000):
        self.timeout = timeout
        self.feeds = 0
        FakeWDT.started.append(self)

    def feed(self):
        self.feeds += 1


CLOCK = [0]


def install_stubs():
    machine = types.ModuleType("machine")
    machine.Pin = FakePin
    machine.WDT = FakeWDT
    machine.freq = lambda: 125_000_000
    rp2 = types.ModuleType("rp2")
    rp2.PIO = FakePIO
    rp2.StateMachine = FakeStateMachine
    rp2.asm_pio = lambda **_kw: (lambda fn: fn)  # the PIO program body is never run here
    sys.modules["machine"] = machine
    sys.modules["rp2"] = rp2
    time.ticks_ms = lambda: CLOCK[0]
    time.ticks_diff = lambda a, b: a - b
    time.ticks_add = lambda a, b: a + b
    time.sleep_ms = lambda _ms: None


def load_firmware():
    spec = importlib.util.spec_from_file_location("pico_main", FIRMWARE)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)  # main() only runs under MicroPython
    return mod


install_stubs()
FW = load_firmware()
ALARM_PIN = {"X": FW.ALM_PINS[0], "Y": FW.ALM_PINS[1], "Z": FW.ALM_PINS[2], "A": FW.ALM_PINS[3]}
ALARM_LEVEL = 0 if FW.ALM_ACTIVE_LOW else 1
LID_GPIO = 14  # the wiring page's lid pin


class Rig:
    """A Monitor with its output captured; run(ms) steps the main loop 1 ms at a time like the firmware does."""

    def __init__(self, lid_pin=None):
        FakePin.levels = {}
        CLOCK[0] = 0
        FW.LID_PIN = lid_pin
        if lid_pin is not None:
            FakePin.levels[lid_pin] = 0  # switch closed to GND: lid shut
        self.out = []
        self.mon = FW.Monitor(self.out.append)

    def run(self, ms):
        for _ in range(ms):
            CLOCK[0] += 1
            self.mon.step(CLOCK[0])

    def lines(self, kind=None):
        got = [l.strip() for l in "".join(self.out).splitlines()]
        return [l for l in got if kind is None or l.split(" ")[0] == kind]

    def state(self):
        self.out.clear()
        self.mon.command("I")
        s = self.lines("S")
        assert len(s) == 1, s
        hold, start, alarm, lid, led = (int(v) for v in s[0].split(" ")[1:])
        return {"hold": hold, "start": start, "alarm": alarm, "lid": lid, "led": led}


class LidNotFitted(unittest.TestCase):
    def test_lid_pin_is_off_by_default(self):
        self.assertIsNone(load_firmware().LID_PIN, "no lid switch is fitted yet; change this test when LID_PIN is set")

    def test_state_line_reports_no_lid(self):
        rig = Rig()
        self.assertEqual(rig.state()["lid"], -1)

    def test_gp14_changing_sends_no_lid_line(self):
        rig = Rig()
        rig.run(50)
        for level in (1, 0, 1):
            FakePin.levels[LID_GPIO] = level
            rig.run(50)
        self.assertEqual(rig.lines("D"), [])
        self.assertEqual(rig.state()["lid"], -1)


class LidFitted(unittest.TestCase):
    def test_open_and_close_are_reported_once_each(self):
        rig = Rig(lid_pin=LID_GPIO)
        self.assertEqual(rig.state()["lid"], 0)
        rig.out.clear()
        FakePin.levels[LID_GPIO] = 1  # switch opens: the pull-up reads high
        rig.run(50)
        self.assertEqual(rig.lines("D"), ["D 1"])
        self.assertEqual(rig.state()["lid"], 1)
        rig.out.clear()
        FakePin.levels[LID_GPIO] = 0
        rig.run(50)
        self.assertEqual(rig.lines("D"), ["D 0"])


class DriverAlarms(unittest.TestCase):
    def test_each_axis_has_its_own_bit(self):
        for bit, axis in enumerate("XYZA"):
            rig = Rig()
            rig.run(30)
            rig.out.clear()
            FakePin.levels[ALARM_PIN[axis]] = ALARM_LEVEL
            rig.run(30)
            self.assertEqual(rig.lines("A"), ["A %d" % (1 << bit)], axis)

    def test_alarm_then_clear(self):
        rig = Rig()
        rig.run(30)
        rig.out.clear()
        FakePin.levels[ALARM_PIN["Z"]] = ALARM_LEVEL
        rig.run(30)
        FakePin.levels[ALARM_PIN["A"]] = ALARM_LEVEL
        rig.run(30)
        FakePin.levels[ALARM_PIN["Z"]] = 1 - ALARM_LEVEL
        FakePin.levels[ALARM_PIN["A"]] = 1 - ALARM_LEVEL
        rig.run(30)
        self.assertEqual(rig.lines("A"), ["A 4", "A 12", "A 0"])

    def test_alarm_is_reported_within_the_debounce_time(self):
        rig = Rig()
        rig.run(30)
        rig.out.clear()
        FakePin.levels[ALARM_PIN["Y"]] = ALARM_LEVEL
        rig.run(FW.DEBOUNCE_MS + 2)
        self.assertEqual(rig.lines("A"), ["A 2"])

    def test_a_glitch_shorter_than_the_debounce_is_ignored(self):
        rig = Rig()
        rig.run(30)
        rig.out.clear()
        FakePin.levels[ALARM_PIN["X"]] = ALARM_LEVEL
        rig.run(5)
        FakePin.levels[ALARM_PIN["X"]] = 1 - ALARM_LEVEL
        rig.run(50)
        self.assertEqual(rig.lines("A"), [])

    def test_an_alarm_present_at_power_up_shows_in_the_state_line(self):
        """No A line is sent for it (nothing changed), so the app must ask with I when it connects."""
        FakePin.levels = {ALARM_PIN["Z"]: ALARM_LEVEL}
        CLOCK[0] = 0
        FW.LID_PIN = None
        out = []
        mon = FW.Monitor(out.append)
        for t in range(1, 50):
            mon.step(t)
        self.assertNotIn("A ", "".join(out))
        out.clear()
        mon.command("I")
        self.assertEqual("".join(out).split()[3], "4")

    def test_a_driver_alarm_forces_the_fast_blink(self):
        rig = Rig()
        rig.mon.command("L")
        rig.mon.command("1")  # app: steady on
        FakePin.levels[ALARM_PIN["Z"]] = ALARM_LEVEL
        rig.run(30)
        seen = set()
        for _ in range(500):
            rig.run(1)
            seen.add((CLOCK[0] // 125 % 2 == 0, FakePin.levels[FW.LED_PIN]))
        self.assertTrue(all(lit == bool(led) for lit, led in seen), "LED follows the 125 ms fast blink")


class Buttons(unittest.TestCase):
    def test_hold_and_start_are_sent_on_press_only(self):
        rig = Rig()
        rig.run(30)
        rig.out.clear()
        FakePin.levels[FW.BTN_HOLD] = 0
        rig.run(30)
        FakePin.levels[FW.BTN_HOLD] = 1
        rig.run(30)
        FakePin.levels[FW.BTN_START] = 0
        rig.run(30)
        self.assertEqual(rig.lines("B"), ["B HOLD", "B START"])

    def test_stray_bytes_do_not_change_anything(self):
        rig = Rig()
        before = rig.state()
        rig.out.clear()
        for ch in "\x03\r\n xyz":
            rig.mon.command(ch)
        self.assertEqual(rig.out, [])
        self.assertEqual(rig.state(), before)


class PowerOff(Exception):
    pass


class Watchdog(unittest.TestCase):
    PASSES = 40

    def run_main(self, hold_pressed=False, step=None):
        """Run the real main() for some passes of its loop, then stop it; returns the watchdogs it started."""
        FakePin.levels = {FW.BTN_HOLD: 0} if hold_pressed else {}
        FakeWDT.started = []
        CLOCK[0] = 0

        def sleep_ms(ms):
            CLOCK[0] += ms
            if CLOCK[0] >= self.PASSES:
                raise PowerOff

        no_input = types.SimpleNamespace(register=lambda *_a: None, poll=lambda _ms: [])
        stand_ins = [
            mock.patch.object(FW.select, "poll", lambda: no_input, create=True),
            mock.patch.object(FW.select, "POLLIN", 1, create=True),
            mock.patch.object(time, "sleep_ms", sleep_ms),
            mock.patch.object(sys, "stdout", io.StringIO()),
        ]
        if step is not None:
            stand_ins.append(mock.patch.object(FW.Monitor, "step", step))
        for s in stand_ins:
            s.start()
        try:
            FW.main()
        except PowerOff:
            pass
        finally:
            for s in reversed(stand_ins):
                s.stop()
        return FakeWDT.started

    def test_every_pass_feeds_it(self):
        (wdt,) = self.run_main()
        self.assertEqual(wdt.feeds, self.PASSES)
        self.assertLessEqual(wdt.timeout, 8388, "the RP2040 can't count longer")

    def test_a_monitor_that_stops_running_is_not_fed(self):
        def broken(_mon, _now):
            raise PowerOff

        (wdt,) = self.run_main(step=broken)
        self.assertEqual(wdt.feeds, 0)

    def test_service_mode_has_none_so_an_update_is_not_cut_off(self):
        self.assertEqual(self.run_main(hold_pressed=True), [])

    def test_continuous_serial_input_yields_after_16_reads_per_pass(self):
        reads = [0]

        class FloodPoll:
            def register(self, *_a):
                pass

            def poll(self, _ms):
                return [(sys.stdin, 1)]

        class FloodStdin:
            def read(self, _n):
                reads[0] += 1
                return " "

        FakePin.levels = {}
        FakeWDT.started = []
        CLOCK[0] = 0

        def sleep_ms(ms):
            CLOCK[0] += ms
            if CLOCK[0] >= 5:
                raise PowerOff

        stand_ins = [
            mock.patch.object(FW.select, "poll", lambda: FloodPoll(), create=True),
            mock.patch.object(FW.select, "POLLIN", 1, create=True),
            mock.patch.object(time, "sleep_ms", sleep_ms),
            mock.patch.object(sys, "stdin", FloodStdin()),
            mock.patch.object(sys, "stdout", io.StringIO()),
        ]
        for s in stand_ins:
            s.start()
        try:
            FW.main()
        except PowerOff:
            pass
        finally:
            for s in reversed(stand_ins):
                s.stop()
        (wdt,) = FakeWDT.started
        self.assertEqual(wdt.feeds, 5)
        self.assertEqual(reads[0], 5 * 16)


if __name__ == "__main__":
    unittest.main(verbosity=2)
