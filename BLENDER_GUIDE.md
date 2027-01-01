# Using Blender 3D Models in APEX LANDING

You can fly **any aircraft you model in Blender** directly inside the game!

## 1. Export from Blender
1. Open your aircraft model in **Blender**.
2. Orient the plane so:
   - **Nose points toward `-Y` in Blender** (which exports as `-Z` forward in glTF/Three.js).
   - **Top of the plane points toward `+Z` in Blender** (`+Y` up in glTF/Three.js).
   - Apply transforms (`Ctrl + A` → *All Transforms*).
3. Go to **File → Export → glTF 2.0 (.glb / .gltf)**.
4. Choose **Format: `glTF Binary (.glb)`** and ensure **+Y Up** is checked under *Transform*.
5. Save as `my-plane.glb`.

## 2. Load into the Game
1. Start/open the game at `http://localhost:5173/`.
2. On the Main Menu, click **LOAD BLENDER MODEL (.GLB / .GLTF)** and select your `.glb` file.
3. The game automatically centers and scales your Blender model to fit the aircraft physics and shadows.
4. Click **LAUNCH APPROACH** to fly!
