# Service Record source art

| Sheet | Size | Contents |
| --- | --- | --- |
| [A](sheet-a.png) | 1280 × 1280 | Awards 01–25, row-major in five rows |
| [B](sheet-b.png) | 1280 × 1280 | Awards 26–50, row-major in five rows |
| [C](sheet-c-devices.png) | 768 × 512 | Bronze, silver and gold stars, then the three matched oak clusters |
| [D](sheet-d.png) | 1040 × 1040 | Awards 51–75, row-major in five rows |
| [E](sheet-e.png) | 1040 × 1040 | Awards 76–100, row-major in five rows |

Sheets A, B, and C use 256 × 256 cells. Sheets D and E use 208 × 208 cells and place medals among the ribbons, as indicated in the manifest. The fifth column of sheets A and B contains hanging medals. The other four columns contain horizontal ribbons. Sheet C places all stars in the first row and all oak clusters in the second.

[frames.json](frames.json) maps stable award IDs and named devices to sheets and source-pixel rectangles. Each `frame` and `cell` is `[x, y, width, height]` with an upper-left origin. Use the tighter frame to repack or render a single award. These source PNGs carry true alpha. Keep the crop gutter when exporting optimized runtime art.

Mount cumulative earned devices left to right, bronze then silver then gold. Put stars just under a ribbon and oak clusters on the medal's suspension bar. Use explicit tier text in the detail panel at every viewport. Keep the game-rendered progress and names outside these sprites.

See the [Service Record implementation notes and catalog](../../../../docs/service-record.md).
