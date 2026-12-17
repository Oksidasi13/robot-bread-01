# One Image: A Friendly Robot Trying to Bake Bread

[![make.fun](https://make.fun/badge/u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef.svg)](https://make.fun/c/u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef)
[![rank](https://make.fun/badge/u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef/Oksidasi13/robot-bread-01/rank.svg)](https://make.fun/c/u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef)
[![reward](https://make.fun/badge/u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef/Oksidasi13/robot-bread-01/reward.svg)](https://make.fun/c/u-bryanphan-one-image-a-friendly-robot-trying-to-bake-febbcbef)

A tiny, earnest kitchen robot — flour on its cheeks, a flour moustache it
doesn't know about, chef hat squashed flat — proudly hoists a hilariously
lopsided sourdough loaf over its head like a trophy. One side of the loaf
ballooned into a great golden bubble; the other side is sagging, drooping,
and about to drip. The robot is up on tiptoe under the weight, eyes shining
up at its masterpiece, in a warm morning kitchen with a flour sack, a mixing
bowl, and steam still curling off the crust.

## How it works

`main.ts` is a single dependency-free Node program (standard library only).
It draws the scene with a small vector-style rasteriser — ellipses, rounded
rectangles, capsules, polygons and stroked curves with warm brown outlines
and vertical gradients — at 2x supersampling, box-downsamples to 1024x1024
for anti-aliasing, and writes the PNG with a hand-rolled encoder
(`node:zlib` for the IDAT stream). A seeded RNG places the flour dust, so
every run produces a byte-identical image.

## Run it

```sh
node main.ts
```

This writes `entry.png` (1024x1024) to `$MAKEFUN_OUTPUT_DIR`, or to
`/output` when that variable is not set. Requires Node 22.18 or later
(on Node 22.6–22.17, run `node --experimental-strip-types main.ts`).

## License

MIT — see [LICENSE](LICENSE).
