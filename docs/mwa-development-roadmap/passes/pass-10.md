# Pass 10: Responsive browser experience

- **Phase:** 2. MWA core application
- **Status:** Blocked — responsive and keyboard improvements implemented; real-device/browser acceptance pending
- **Dependency:** Pass 5 shell, Pass 7 workspace catalogue and Pass 8 device preferences.

## Objective
Complete Chrome-first mobile/desktop behavior, touch, adaptive layouts, browser capability handling and accessibility.

## Implemented
- Desktop/tablet/mobile responsive breakpoints, including narrow-screen and landscape-phone handling.
- Safe-area insets for notched devices and gesture navigation.
- Touch-target sizing for coarse-pointer devices.
- Keyboard Escape handling for the mobile navigation drawer.
- Skip-to-main-content link, visible focus treatment, aria-current and expanded-state semantics.
- System reduced-motion preference in addition to explicit device setting.
- Layout overflow containment and responsive catalogue/forms/dialogs.
- Capability limits documented; no service worker, push or background sync claims.

## Required acceptance
- Chrome Android at 320px, 360px, 390px and tablet widths.
- Desktop Chrome at 1280px and 1440px.
- Portrait and landscape, browser zoom, keyboard-only navigation, screen reader, reduced motion and touch.
- Verify no horizontal overflow, clipped controls, keyboard traps or unreachable actions.
- Confirm focus restoration and drawer behavior with actual assistive technology.

## Exit status
**BLOCKED** until Chrome mobile and desktop device checks, visual contrast and screen-reader acceptance are recorded. CI can verify typecheck/build only; it cannot prove touch ergonomics or viewport behavior.
