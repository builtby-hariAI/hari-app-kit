# Porting `<hari-face>` to SwiftUI

Source of truth: `face.js` (geometry, CSS timings) and `face-core.js` (state, envelope). Draw into a 240 x 180 coordinate space and scale uniformly to fit (`Canvas` or `Shape`s inside a `GeometryReader`). Background is transparent.

## Enums
- state: `idle, listening, thinking, speaking, sleep` (Primus `night` = `sleep`)
- style: `minimal` (default), `metallic`, `pixel`, `hologram`
- brain: `cloud` (coral), `local` (blue), `home` (green)
- level: 0...1, clamp, NaN becomes 0. Invalid enum values are ignored (keep the previous one).

## Colours (brain colour `c`)
| | light | dark |
|---|---|---|
| cloud / Claude (coral) | #D9573A | #FF8A6B |
| local (blue) | #4257B3 | #86B4E8 |
| home (green) | #16915A | #4FD08A |
| plate (metallic top) | #E1E6F7 | #292F5C |
| edge | #C9D1EE | #363D70 |

Glow = `c` shadow, radius 6 (eyes), 5 (ring), 4 (hologram outline). Pixel style has no glow.

## Geometry (240 x 180)
- Eye centres: left (86, 76), right (154, 76). Face centre (120, 76).
- minimal: pill 26 x 34, corner radius 13, fill `c`.
- metallic: plate rounded rect (14, 8, 212 x 164) radius 36, vertical gradient plate to edge, 2 pt edge stroke; four screws r 3 at (30,24) (210,24) (30,156) (210,156) in `edge`. Eye: dark disc #0E1330 r 19 with 3 pt `edge` ring, iris r 12 in `c`, white highlight r 3.5 at (-4, -5) at 75%.
- pixel: crisp rect 24 x 32 (no rounding, no antialias, no glow), white 8 x 8 highlight top-left at 55%. Blink uses 2 steps.
- hologram: pill 26 x 34 radius 13, 2 pt `c` stroke at 90%, plus four 1 pt scan lines (y offsets -9, -3, 3, 9, x +-11) at 35%. Whole face flickers: opacity 1, with 0.82 / 1 / 0.9 dips at 97% / 98% / 99% of a 6 s cycle.
- Ring: circle centre (120, 76), radius 64, stroke 3, `c`.
- Waveform: 21 bars, width 3, height 32, radius 1.5, y 116...148 (centre y 132), x = 120 + (i - 10) * 6.
- Thinking dots: r 3.5 at (108,132) (120,132) (132,132).
- Sleep "z": text bold, 16 pt at (176, 54) and 12 pt at (188, 40).

## Level envelope (the only per-frame work)
`shown += (target - shown) * (1 - exp(-dt / tau))`, tau = 0.06 s when rising, 0.22 s when falling; snap to target when within 0.002. `target = level` in `listening` and `speaking`, otherwise 0. Run a display link only while `shown != target`.
- Ring (speaking only): opacity = 0.18 + 0.62 * shown, scale about its centre = 1 + 0.14 * shown.
- Waveform (listening only): whole group scaleY about its centre = 0.2 + 0.8 * shown.

## Per-state look
| state | eyes | extras |
|---|---|---|
| idle | blink + drift | nothing |
| listening | scale 1.07 about (120,76), 0.3 s ease | waveform visible, 0.25 s fade |
| thinking | no drift, offset (-7, -5), 0.5 s ease | dots visible, each pulses opacity 0.3 to 1 over 1.2 s, delays 0 / 0.2 / 0.4 s |
| speaking | blink + drift | ring visible |
| sleep | scaleY 0.1 (closed), opacity 0.55, no blink/drift | "z" bobs up 5 pt, opacity 0.35 to 0.8, 4 s cycle |

## Timings
- Blink (each eye, scaleY about its own centre): 5.2 s loop; 1.0 until 93%, 0.08 at 96%, 1.0 at 100%.
- Drift (eye pair together): 11 s ease-in-out loop through (0,0) (4,-2) (-3,2.5) (-4,-1.5) (0,0) at 0/25/50/75/100%.
- Waveform bars: each loops scaleY 0.3 to 1 to 0.3 over `0.90 + ((i*7) % 11) * 0.06` s, phase offset `-((i*5) % 9) * 0.11` s, ease-in-out.
- State transitions: opacity fades 0.25 s, eye scale 0.3 s, drift 0.5 s.
- Subtle motion only (owner's answer): do not add amplitude.

## Reduce Motion (`accessibilityReduceMotion`)
No blink, drift, waveform bar animation, dot pulse, "z" bob, flicker or transitions. Bars sit at scaleY 0.6 inside the level-scaled group, thinking offset is dropped. Ring opacity/scale and waveform height still follow `level` (no easing, set directly).

## Power
Pause animations when the window is occluded (`NSWindow.occlusionState`) or the screen is asleep; stop the display link when idle.
