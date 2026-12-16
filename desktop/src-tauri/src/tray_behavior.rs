//! Effective Windows tray preferences, click handling and flyout placement.
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct TrayPolicy {
    pub visible: bool,
    pub quick_view: bool,
    pub start_in_tray: bool,
    pub close_to_tray: bool,
}

impl TrayPolicy {
    pub fn apply(
        &mut self,
        requested: Self,
        set_icon: impl FnOnce(bool) -> Result<(), String>,
    ) -> Result<(), String> {
        // Never hide the main window unless there is a working icon to restore it.
        if self.visible != requested.visible {
            set_icon(requested.visible)?;
        }
        *self = if requested.visible {
            requested
        } else {
            Self::default()
        };
        Ok(())
    }
}

// Windows sends button-up, double-click, then one more button-up.
#[derive(Default)]
pub struct Clicks {
    generation: u64,
    double_at: Option<Instant>,
    blurred_at: Option<Instant>,
}

impl Clicks {
    pub fn cancel(&mut self) {
        self.generation = self.generation.wrapping_add(1);
    }

    pub fn double_click(&mut self, now: Instant) {
        self.cancel();
        self.double_at = Some(now);
    }

    pub fn blurred(&mut self, now: Instant) {
        self.blurred_at = Some(now);
    }

    pub fn schedule(&mut self, now: Instant) -> Option<u64> {
        self.cancel();
        let recent = |at: Instant| now.saturating_duration_since(at);
        // Pressing the icon can blur the flyout before the click is delivered.
        if self
            .double_at
            .take()
            .is_some_and(|at| recent(at) < Duration::from_millis(800))
            || self
                .blurred_at
                .take()
                .is_some_and(|at| recent(at) < Duration::from_millis(250))
        {
            return None;
        }
        Some(self.generation)
    }

    pub fn pending(&self, generation: u64) -> bool {
        self.generation == generation
    }
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

// Both inputs are physical screen coordinates, which may be negative on secondary monitors.
pub fn placement(work: Rect, icon: Rect, scale: f64) -> Rect {
    let px = |value: f64| (value * scale).round() as i32;
    let gap = px(8.);
    let width = px(432.).min(work.right - work.left - gap * 2);
    let height = px(480.).min(work.bottom - work.top - gap * 2);
    let x = (icon.left + icon.right) / 2;
    let y = (icon.top + icon.bottom) / 2;
    let clamp = |value: i32, start: i32, end: i32| value.clamp(start + gap, end - gap);
    let (left, top) = if x < work.left || x >= work.right {
        let side = if x < work.left {
            work.left + gap
        } else {
            work.right - gap - width
        };
        (side, clamp(y - height / 2, work.top, work.bottom - height))
    } else {
        // Also works for icons in the overflow area or on an auto-hidden taskbar.
        let above = icon.top - gap - height;
        let top = if above >= work.top + gap {
            above
        } else {
            icon.bottom + gap
        };
        (
            clamp(x - width / 2, work.left, work.right - width),
            clamp(top, work.top, work.bottom - height),
        )
    };
    Rect {
        left,
        top,
        right: left + width,
        bottom: top + height,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hiding_the_tray_disables_every_path_to_a_hidden_window() {
        let requested = TrayPolicy {
            visible: true,
            quick_view: true,
            start_in_tray: true,
            close_to_tray: true,
        };
        let mut active = TrayPolicy::default();
        let mut changes = vec![];
        let mut set_icon = |visible| {
            changes.push(visible);
            Ok(())
        };
        let hidden = TrayPolicy {
            visible: false,
            ..requested
        };
        active.apply(hidden, &mut set_icon).unwrap();
        assert_eq!(active, TrayPolicy::default());
        active.apply(requested, &mut set_icon).unwrap();
        active.apply(requested, &mut set_icon).unwrap();
        active.apply(hidden, &mut set_icon).unwrap();
        assert!(
            !active.visible && !active.quick_view && !active.start_in_tray && !active.close_to_tray
        );
        active.apply(requested, &mut set_icon).unwrap();
        assert_eq!(active, requested);
        assert_eq!(changes, [true, false, true]);
    }

    #[test]
    fn failed_icon_change_keeps_the_last_working_policy() {
        let mut active = TrayPolicy::default();
        let requested = TrayPolicy {
            visible: true,
            start_in_tray: true,
            close_to_tray: true,
            quick_view: false,
        };
        assert!(active
            .apply(requested, |_| Err("unavailable".into()))
            .is_err());
        assert_eq!(active, TrayPolicy::default());
        active.apply(requested, |_| Ok(())).unwrap();
        assert!(active
            .apply(TrayPolicy::default(), |_| Err("busy".into()))
            .is_err());
        assert_eq!(active, requested);
    }

    fn rect(left: i32, top: i32, right: i32, bottom: i32) -> Rect {
        Rect {
            left,
            top,
            right,
            bottom,
        }
    }

    #[test]
    fn double_click_cancels_pending_and_consumes_final_release() {
        let mut clicks = Clicks::default();
        let now = Instant::now();
        let token = clicks.schedule(now).unwrap();
        assert!(clicks.pending(token));
        clicks.double_click(now);
        assert!(!clicks.pending(token));
        assert_eq!(clicks.schedule(now), None);
        let next = clicks.schedule(now).unwrap();
        clicks.cancel(); // right click or menu action
        assert!(!clicks.pending(next));
    }

    #[test]
    fn clicking_icon_to_dismiss_does_not_reopen_after_blur() {
        let mut clicks = Clicks::default();
        let now = Instant::now();
        clicks.blurred(now);
        assert_eq!(clicks.schedule(now + Duration::from_millis(50)), None);
        clicks.blurred(now);
        assert!(clicks.schedule(now + Duration::from_secs(1)).is_some());
    }

    #[test]
    fn aligns_with_taskbar_on_all_sides() {
        let work = rect(40, 40, 1920, 1040);
        assert_eq!(
            placement(work, rect(1880, 1040, 1900, 1060), 1.),
            rect(1480, 552, 1912, 1032)
        );
        assert_eq!(placement(work, rect(200, 5, 220, 25), 1.).top, 48);
        assert_eq!(placement(work, rect(5, 250, 25, 270), 1.).left, 48);
        assert_eq!(placement(work, rect(1925, 250, 1945, 270), 1.).right, 1912);
    }

    #[test]
    fn fits_scaled_secondary_display_and_overflow_icons() {
        let work = rect(-1920, -180, 0, 900);
        assert_eq!(
            placement(work, rect(-84, 900, -60, 924), 1.5),
            rect(-660, 168, -12, 888)
        );
        assert_eq!(placement(work, rect(-800, 800, -776, 824), 1.).bottom, 792);
        assert_eq!(
            placement(rect(0, 0, 800, 600), rect(700, 610, 730, 640), 2.),
            rect(16, 16, 784, 584)
        );
    }
}
