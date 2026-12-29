# R.M.S. Titanic — 3D Ocean Sunset Scene

Real-time interactive Three.js 3D scene featuring a procedural RMS Titanic replica on an open ocean at sunset.

- **Ship**: lofted hull with bow flare, counter stern, raised forecastle and poop, riveted plating, weathered paint, scrubbed teak decks, clinker-built lifeboats on Welin davits, and life-size deck gear (cowl ventilators, capstans, anchor cable, cranes, benches, steamer chairs)
- **People**: passengers and crew in 1912 dress who stand, talk and stroll, and who put on lifebelts, take to the boats and hang on when she sinks
- **Sinking**: a physics calculation of flooding, buoyancy and hull strength decides when she trims, breaks and goes down; funnels, chairs, ice, boats and wreckage follow the same gravity and water
- **Smoke**: ray-marched volumetric funnel smoke carried by the wind and the ship's own way, so it streams aft at speed, bends through a turn, towers when she stops and blows over the bow when she backs; thicker when the fires are pushed, with white steam roaring off when the engines are eased
- **Handling**: engines, hull and rudder with real lag; she leans, skids and loses way in a turn, squats at speed and takes time to stop
- **Wake**: laid along the path she actually steered, with bow and stern waves whose length and spread follow her speed
- **Wildlife**: gulls that follow the stern, and dolphins that ride the bow wave in daylight at a moderate speed
- **Sky**: physically based atmosphere, ray-marched volumetric clouds, starlit nights
- **Ocean**: long swells plus three layers of wind waves, sun glitter, hull reflections, whitecaps, and a breaking bow wave on its own fine mesh
- **Bow spray**: the stem throws up a sheet of water that tears into droplets and mist, bursts higher when it meets a wave, wets the plating and falls back as froth
- **Light**: everything (smoke, spray, foam, ship) is lit by the same sun and sky, with ambient occlusion, sun shafts, bloom and a film finish

## Run Locally

Start any static HTTP server from this directory:

```bash
python -m http.server 8080
```

Then open http://localhost:8080 in your browser.

## Controls

- **W / S** or **Up / Down**: hold to go faster / slower (and astern)
- **A / D** or **Left / Right**: hold to steer to port / starboard
- **F**: Sound the steam whistle
- **I** (or **Iceberg / Sink** button): Start the iceberg collision and sinking, about two minutes from first sighting to the aftermath (press again to reset the ship)
- **M** (or **Audio** button): Mute / unmute the procedural Web Audio maritime soundscape (engines, bow wash, wind and steam follow her speed; sound starts with your first key press or click)
- **C**: Toggle between Cinematic Auto Camera and Free Orbit Camera
- **G** (or **Film FX** button): Toggle film grain, chromatic aberration, split toning, vignette, and sun glare
- **1 – 7**: Jump to a specific cinematic shot
- **Space**: Pause / resume the automatic shot cycle
- **H**: Hide / show UI overlay
- **Sun slider (`-6°` to `20°`)**: Adjust sun elevation from starry midnight to twilight and daylight
- **Sea slider (`0` to `2`)**: Adjust the sea from near calm to rough with breaking crests

## Performance

The render resolution drops automatically if the frame rate stays low, so a dedicated graphics card gives the sharpest picture.

## Credits

The people in `models/` are built from the [MakeHuman](http://www.makehumancommunity.org) body model and community clothing, hair and hat assets (system assets, suits01, skirts01, hats01 and bodyparts05 packs), all released under CC0. They were refitted, recoloured and simplified for this scene.
