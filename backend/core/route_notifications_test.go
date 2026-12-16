package core

import (
	"testing"
	"time"
)

func TestNullTime(t *testing.T) {
	if got := nullTime(time.Time{}); got != nil {
		t.Fatalf("expected nil for zero time, got %#v", got)
	}

	now := time.Now()
	got := nullTime(now)
	converted, ok := got.(time.Time)
	if !ok {
		t.Fatalf("expected time.Time, got %#v", got)
	}
	if converted.IsZero() {
		t.Fatalf("expected non-zero converted time")
	}
}
