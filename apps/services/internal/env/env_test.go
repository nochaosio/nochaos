package env

import (
	"testing"
	"time"
)

func TestString(t *testing.T) {
	t.Setenv("OOP_T_SET", "x")
	t.Setenv("OOP_T_EMPTY", "")
	if got := String("OOP_T_SET", "d"); got != "x" {
		t.Errorf("set: %q", got)
	}
	// Empty counts as unset: a blank value in a manifest keeps the default.
	if got := String("OOP_T_EMPTY", "d"); got != "d" {
		t.Errorf("empty: %q", got)
	}
	if got := String("OOP_T_MISSING", "d"); got != "d" {
		t.Errorf("missing: %q", got)
	}
}

func TestInt(t *testing.T) {
	t.Setenv("OOP_T_INT", "42")
	t.Setenv("OOP_T_BAD", "4x")
	if got := Int("OOP_T_INT", 1); got != 42 {
		t.Errorf("set: %d", got)
	}
	if got := Int("OOP_T_BAD", 1); got != 1 {
		t.Errorf("invalid: %d", got)
	}
	if got := Int("OOP_T_MISSING", 1); got != 1 {
		t.Errorf("missing: %d", got)
	}
}

func TestDuration(t *testing.T) {
	t.Setenv("OOP_T_DUR", "90s")
	t.Setenv("OOP_T_BAD", "90")
	if got := Duration("OOP_T_DUR", time.Second); got != 90*time.Second {
		t.Errorf("set: %v", got)
	}
	// A bare number has no unit and is rejected, not read as nanoseconds.
	if got := Duration("OOP_T_BAD", time.Second); got != time.Second {
		t.Errorf("no unit: %v", got)
	}
	if got := Duration("OOP_T_MISSING", time.Second); got != time.Second {
		t.Errorf("missing: %v", got)
	}
}

func TestBool(t *testing.T) {
	cases := map[string]bool{"true": true, "1": true, "false": false, "0": false}
	for v, want := range cases {
		t.Setenv("OOP_T_BOOL", v)
		if got := Bool("OOP_T_BOOL", !want); got != want {
			t.Errorf("%q: %v", v, got)
		}
	}
	t.Setenv("OOP_T_BOOL", "yes")
	if got := Bool("OOP_T_BOOL", true); !got {
		t.Error("invalid value must keep the default")
	}
	if got := Bool("OOP_T_MISSING", false); got {
		t.Error("missing must keep the default")
	}
}
