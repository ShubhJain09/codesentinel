# Code Detective assets

The application builds directly from six versioned runtime models. The homepage tiers live in `design/artwork/code-detective-3d/production-hero/`. The workspace tiers and animation donor live in `design/engineering/phase-7c1/assets/`. The same source images supply the static fallback across the workspace.

## Repack the workspace models

In a disposable checkout, run the following with Node.js 24. The packer combines the three approved homepage tiers with the versioned workspace donor. The verifier checks the retained texture, material, skin, mesh, and animation data.

```sh
node design/engineering/phase-7c1/scripts/pack.mjs
node design/engineering/phase-7c1/scripts/verify-assets.mjs
```

For authoring changes, `design/engineering/phase-7c1/scripts/author.py` runs in Blender 5.3 against the separately preserved original master. It writes a derived workspace Blender file and donor GLB to the directory passed after `--`. The source master is a separately managed authoring input. Building or repacking the application uses the checked-in binary inputs above.

The homepage’s `design/production-hero/phase-5j/build-tiers.sh` records the original texture and geometry pipeline. A full original-tier rebuild uses separately preserved source geometry and atlas inputs plus Khronos KTX Software 4.4.2. Create the phase’s `evidence/` output directory before running the build script in a disposable authoring checkout. Keep the approved runtime variants for ordinary builds.
