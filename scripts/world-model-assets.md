# WebGL playback assets

The viewer requests the versioned files under `assets/world-model/packed-v1/`. The original exports remain unchanged in `data/` and `complete/`.

The mesh encoder stores differences between consecutive unsigned bit patterns within each part. It groups bytes by significance before gzip compression. Decoding restores the exact position bytes and triangle indices before Three.js computes normals. No mesh simplification or precision conversion is applied.

The playback copy includes every simulation frame, the predicted poses at steps 8, 16, 24 and 32, and all five error metrics at step 32. These are the values consumed by the fixed 32-step overlay, trail and chart. If the horizon or ghost sampling changes, regenerate the playback copy and update the reader and verifier together.

From the repository root, run the following to regenerate and verify the files. The generator uses Python 3 and NumPy. Verification uses Node.js 22 or later.

```sh
python3 scripts/pack_world_model.py
node scripts/check_world_model.mjs
```

When changing the motion or mesh content, use a new versioned directory and update the entry point and tests. The browser is allowed to reuse a cached response for these immutable URLs.
